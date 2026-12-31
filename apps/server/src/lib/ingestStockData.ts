import { parseSheet } from "./csvSheet";
import db from "./db";
import { classifyStockDataRow, loadBookConfig } from "./bookConfig";
import { earlierSales, isSaleDateField, settleResales } from "./carResale";
import { fieldSources, lastWrittenBy, PO_FIELDS, PO_FIRST, recordChanges, sameValue, sheetMayWrite, type Change } from "./vehicleChanges";
import { getSetting, poWinsSince, whoWinsOrder } from "./appSettings";
import { applyRetailColumns, type RetailSheetResult } from "./payroll/retailSheet";
import {
  ensureAuctionFeedTables,
  ensureCfasTables,
  ensureVehicleChangeTables,
  ensureVehicleAuditColumns,
  ensureVehiclePayrollColumns,
  ensureVehicleSheetColumns,
  ensureVehicleSoldToColumn,
} from "./schema";
import { ensureRepColumns } from "./reps";
import { RETAIL_SHEET_COLUMNS, ensureVehicleRetailColumns } from "./retailLeg";
import type { ReportLine } from "./importReport";

// The real ingestion path for the main STOCK_DATA feed, callable from an
// API route (see routes/vehicle-import.route.ts) instead of only the
// scripts/import-stock-data.js one-off. Same logic as that script -
// VIN-keyed, most-current-row-wins, DUMMY rows excluded, upsert with
// pack_override left untouched on update since it's a manually-set field.
//
// This is the primary book upload, not a secondary side feed, so it has
// full overwrite authority on every column it carries (the "fills a blank,
// never overwrites a keyed value" rule from the handoff doc is about side
// feeds disagreeing with the book - this IS the book) - EXCEPT title_status,
// which is deliberately excluded below (see that note), and the four sale
// fields the app feeds also write (see keepSaleFieldsFromApps).
//
// Also folds in sold_to, the three payroll-gate dates (delivered_at/
// dealer_paid_at/paid_for_at), and the fleet-audit/source-of-truth columns
// (fleet_bc_raw/from_raw/source_total_cost/source_gross/source_net) -
// scripts/import-sold-to.js, import-payroll-dates.js, and
// import-audit-columns.js all read these same columns out of this exact
// same file, so one real upload now covers all of it instead of needing
// three more separate upload buttons for a file already being uploaded.
// None of these have any hand-edit UI elsewhere (unlike title_status), so
// full overwrite authority is safe for all of them.

// The car's channel comes from Settings > Book setup > "Channel rules for the STOCK_DATA upload" (an ordered
// list, first match wins, then "anything else") and its fleet accounts (lib/bookConfig.ts). Set up as the code
// was: FLEET BC = DRIVEWAY -> BC driveway; FLEET BC a fleet account (or one of its spellings) -> BC fleet;
// FROM contains BUY CENTER -> BC regular; FROM = TRADE -> Trade; anything else -> Wholesale.
export async function classifyChannelFn(): Promise<(row: Record<string, string>) => string> {
  const cfg = await loadBookConfig();
  return (row) => classifyStockDataRow(cfg, row);
}

function money(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(String(v).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function dateOf(v: string | undefined): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export interface IngestResult {
  rawRows: number;
  uniqueVehicles: number;
  processed: number;
  keptFromApps?: number;
  // payroll package (2026-12-04): RETAIL GROSS and FUNDED DATE, when the sheet has them (lib/payroll/retailSheet.ts)
  retail?: RetailSheetResult;
  // what the upload did not take, and why (lib/importReport.ts saves it)
  report: ReportLine[];
}

// The columns read as dates or amounts: a cell with something in it that can't be read is reported (it counts as blank).
const DATE_COLUMNS = ["ENTER DATE", "SALE DATE", "D-DELV", "SALE PAID DATE", "PAID FOR DATE", "CFAS PMT", "D.O.G.", "KICKED", "BACK O.G.", "DATE TITLE SENT"];
const MONEY_COLUMNS = ["PURCHASE PRICE", "PACK", "SALE PRICE", "BUY FEE", "TOTAL COST", "GROSS", "NET"];

// MILES as a whole number ("88,000" or "88000.0"); anything else is blank
function milesOf(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(String(v).replace(/[,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 && n < 10_000_000 ? Math.round(n) : null;
}
// 1/1/2001 is the sheet's placeholder for "not sent", not a date (as the wholesale commission upload reads it)
const realDate = (v: string | undefined): string | null => ((d) => (d && d >= "2005-01-01" ? d : null))(dateOf(v));
// a date in a plausible year (a misplaced formula's number, e.g. "0" or "125", is not a date)
const sheetDate = (v: string | undefined): string | null => ((d) => (d && d >= "1990-01-01" && d < "2100-01-01" ? d : null))(dateOf(v));
const textOf = (v: string | undefined): string | null => (v ?? "").trim() || null;

export async function ingestStockDataCsv(csvText: string): Promise<IngestResult> {
  await ensureVehicleSoldToColumn();
  await ensureVehiclePayrollColumns();
  await ensureVehicleAuditColumns();
  await ensureCfasTables();
  await ensureVehicleSheetColumns();
  await ensureRepColumns();

  const rows: Record<string, string>[] = parseSheet(csvText, { columns: true });
  const classifyChannel = await classifyChannelFn();

  const report: ReportLine[] = [];
  const cell = (row: Record<string, string>, col: string) => (row[col] ?? "").trim() || null;
  const byVin = new Map<string, { row: Record<string, string>; enterDate: string; rowNumber: number }>();
  rows.forEach((row, i) => {
    const rowNumber = i + 2; // the header is row 1
    const vin = (row["VIN"] || "").trim();
    const stock = cell(row, "STOCK #");
    if (!vin) {
      if (Object.values(row).some((v) => (v ?? "").trim())) {
        report.push({ kind: "skipped", rowNumber, vin: null, stock, column: "VIN", sheetValue: null, bookValue: null, reason: "No VIN: a row is matched to its car by VIN." });
      }
      return;
    }
    if ((row["MAKE"] || "").trim().toUpperCase() === "DUMMY") {
      report.push({ kind: "skipped", rowNumber, vin, stock, column: "MAKE", sheetValue: "DUMMY", bookValue: null, reason: "A DUMMY row (MAKE is DUMMY): not a car." });
      return;
    }
    for (const col of DATE_COLUMNS) {
      if (cell(row, col) && !sheetDate(row[col])) report.push({ kind: "unreadable", rowNumber, vin, stock, column: col, sheetValue: cell(row, col), bookValue: null, reason: "Not a date the upload can read, so it was taken as blank." });
    }
    for (const col of MONEY_COLUMNS) {
      if (cell(row, col) && money(row[col]) === null) report.push({ kind: "unreadable", rowNumber, vin, stock, column: col, sheetValue: cell(row, col), bookValue: null, reason: "Not an amount the upload can read, so it was taken as blank." });
    }
    const enterDate = dateOf(row["ENTER DATE"]) || "";
    const existing = byVin.get(vin);
    const older = { kind: "skipped" as const, vin, column: "ENTER DATE", bookValue: null };
    if (!existing || enterDate >= existing.enterDate) {
      if (existing) {
        report.push({ ...older, rowNumber: existing.rowNumber, stock: cell(existing.row, "STOCK #"), sheetValue: existing.enterDate || null, reason: `The VIN is on the sheet more than once; row ${rowNumber} (the newer ENTER DATE) was used.` });
      }
      byVin.set(vin, { row, enterDate, rowNumber });
    } else {
      report.push({ ...older, rowNumber, stock, sheetValue: enterDate || null, reason: `The VIN is on the sheet more than once; row ${existing.rowNumber} (the newer ENTER DATE) was used.` });
    }
  });

  const values = Array.from(byVin.values()).map(({ row }) => ({
    vin: row["VIN"].trim(),
    stock_number: row["STOCK #"]?.trim() || null,
    location: row["LOCATION"]?.trim() || null,
    channel: classifyChannel(row),
    origin: row["ORIGIN"]?.trim() || null,
    purchase_price: money(row["PURCHASE PRICE"]),
    purchase_date: dateOf(row["ENTER DATE"]),
    pack_amount: money(row["PACK"]),
    pack_override: false,
    sale_price: money(row["SALE PRICE"]),
    sale_date: dateOf(row["SALE DATE"]),
    sold_to: row["SOLD TO"]?.trim() || null,
    buy_fee: money(row["BUY FEE"]),
    delivered_at: dateOf(row["D-DELV"]),
    dealer_paid_at: dateOf(row["SALE PAID DATE"]),
    paid_for_at: dateOf(row["PAID FOR DATE"]),
    // The money going out: CFAS funded this car, when, and how. CFAS PMT is
    // a DATE, not an amount (a known trap in the 8 Sept handoff) - the amount
    // lent is the purchase price.
    cfas_flag: (row["CFAS"] || "").trim().toUpperCase() === "YES",
    cfas_funded_at: dateOf(row["CFAS PMT"]),
    cfas_how: row["CHECK/WIRE"]?.trim() || null,
    fleet_bc_raw: row["FLEET BC"]?.trim() || null,
    from_raw: row["FROM"]?.trim() || null,
    source_total_cost: money(row["TOTAL COST"]),
    source_gross: money(row["GROSS"]),
    source_net: money(row["NET"]),
    // the rest of the sheet's columns (2026-12-22), under the same who-wins rules as the columns above
    year: textOf(row["YEAR"]),
    make: textOf(row["MAKE"]),
    model: textOf(row["MODEL"]),
    trim: textOf(row["TRIM"]),
    color: textOf(row["COLOR"]),
    miles: milesOf(row["MILES"]),
    weblead: textOf(row["WEBLEAD"]),
    paid_for_how: textOf(row["CHECK/WIRE2"]),
    buyer_rep: textOf(row["BUYER"]),
    seller_rep: textOf(row["SELLER"]),
    grounded_at: sheetDate(row["D.O.G."]),
    sold_through: textOf(row["SOLD THROUGH"]),
    kicked_at: sheetDate(row["KICKED"]),
    back_on_ground_at: sheetDate(row["BACK O.G."]),
    title_in_house: textOf(row["TITLE IN HOUSE"]),
    title_clear: textOf(row["TITLE CLEAR"]),
    title_sent_at: realDate(row["DATE TITLE SENT"]),
    notes: textOf(row["NOTES"]),
    // every column as the sheet had it, so nothing the sheet held is lost
    sheet_row: JSON.stringify(row),
    sheet_row_at: new Date().toISOString(),
    // Deliberately NOT set from this feed's TITLE CLEAR/TITLE IN HOUSE
    // checkboxes or DATE TITLE SENT - the 8 Sept handoff flags those
    // checkboxes as unreliable ("YES on nearly every row... read from
    // dates, not flags") and a derived "Sent" value isn't even a real
    // status (see title.schema.ts's TITLE_STATUSES, confirmed with Darren).
    // title_status is now a real hand-maintained field via the Titles tab
    // (VB-831) - a book re-upload must not clobber that work, so it's also
    // excluded from mergeColumns below.
  }));

  const mergeColumns = [
    "stock_number",
    "location",
    "channel",
    "origin",
    "purchase_price",
    "purchase_date",
    "pack_amount",
    "sale_price",
    "sale_date",
    "sold_to",
    "buy_fee",
    "delivered_at",
    "dealer_paid_at",
    "paid_for_at",
    "cfas_flag",
    "cfas_funded_at",
    "cfas_how",
    "fleet_bc_raw",
    "from_raw",
    "source_total_cost",
    "source_gross",
    "source_net",
    ...SHEET_ONLY_FIELDS,
    "sheet_row",
    "sheet_row_at",
    "updated_at",
  ];

  // dashboard-d2d package (2026-12-04): the retail second leg (lib/retailLeg.ts). Only the retail columns the file
  // actually has are written, so an older file without them leaves the book's retail figures alone.
  await ensureVehicleRetailColumns();
  const heads = new Set(rows.length ? Object.keys(rows[0]) : []);
  const retailCols = RETAIL_SHEET_COLUMNS.filter((c) => heads.has(c.heading));
  if (retailCols.length) {
    const byVinRow = new Map(Array.from(byVin.values()).map(({ row }) => [row["VIN"].trim(), row]));
    for (const v of values as Array<Record<string, unknown> & { vin: string }>) {
      const row = byVinRow.get(v.vin)!;
      for (const c of retailCols) v[c.column] = money(row[c.heading]);
    }
    mergeColumns.splice(mergeColumns.length - 1, 0, ...retailCols.map((c) => c.column));
  }

  const rowNumberOf = new Map(Array.from(byVin.values()).map((x) => [x.row["VIN"].trim(), x.rowNumber]));
  const csvChanges = await keepSaleFieldsFromApps(values, rowNumberOf, report);

  const chunkSize = 200;
  for (let i = 0; i < values.length; i += chunkSize) {
    const chunk = values.slice(i, i + chunkSize).map((v) => ({ ...v, updated_at: db.fn.now() }));
    await db("vehicle").insert(chunk).onConflict("vin").merge(mergeColumns);
  }
  await recordChanges(db, csvChanges);
  await db.transaction((trx) => settleResales(trx, "sheet upload")); // the sheet's KICKED date may be what a car sold again was missing
  const retail = await applyRetailColumns(Array.from(byVin.values()).map((x) => x.row));

  // keptFromApps: values in the sheet that differ from what an app (or a person) set, left as the book has them
  return { rawRows: rows.length, uniqueVehicles: byVin.size, processed: values.length, keptFromApps: csvChanges.keptFromApps, retail, report };
}

// The fields the apps' feeds write: the sale from the Auction (lib/auctionFeed.ts), the purchase
// from the CRM (lib/crmFeed.ts) and the delivered date from Fleet Command (lib/fleetCommandFeed.ts).
// The sheet is still uploaded while the feeds take over, so for these the upload follows the
// order in lib/vehicleChanges.ts (a person, then the app that owns the field, then the sheet):
//   - a blank cell in the sheet never wipes a value already in the book;
//   - a field edited by hand in Stock Data stays as it is;
//   - a value an app set stays (counted as keptFromApps), unless Settings has the sheet winning;
//   - any other value the sheet changes is logged, and is the sheet's until an app sends its own.
// The two paid dates too (2026-12-11): a date accounts payable sets on Seller Payments or Edit, or the CRM sets from a
// buyer's "Paid the seller now", stays; the sheet still fills a blank.
// 2026-12-15 (Michael: "the hierarchy rule should be consistent across the site"): every other field the sheet writes
// that a person or an app can also set follows the same order: channel, location, origin, pack, FROM, the CFAS columns
// and FLEET BC. Before, the sheet overwrote these whatever had set them, a person's edit included.
// The rest of the sheet's columns (2026-12-22): a person can type these in Stock Data too (and the wholesale commission
// upload writes the people and dates), so the sheet follows the same order for them.
const SHEET_ONLY_FIELDS = [
  "year", "make", "model", "trim", "color", "miles", "weblead", "paid_for_how", "buyer_rep", "seller_rep", "grounded_at", "sold_through",
  "kicked_at", "back_on_ground_at", "title_in_house", "title_clear", "title_sent_at", "notes",
] as const;
const DATE_FIELDS = new Set(["sale_date", "purchase_date", "delivered_at", "paid_for_at", "dealer_paid_at", "cfas_funded_at", "grounded_at", "kicked_at", "back_on_ground_at", "title_sent_at"]);
const APP_FIELDS = [
  "sale_price", "sale_date", "sold_to", "buy_fee", "purchase_price", "purchase_date", "stock_number", "delivered_at", "paid_for_at", "dealer_paid_at",
  "channel", "location", "origin", "pack_amount", "from_raw", "cfas_flag", "cfas_funded_at", "cfas_how", "fleet_bc_raw",
  ...SHEET_ONLY_FIELDS,
] as const;

// each field's column on the sheet, for the import report
const SHEET_COLUMN: Record<(typeof APP_FIELDS)[number], string> = {
  sale_price: "SALE PRICE",
  sale_date: "SALE DATE",
  sold_to: "SOLD TO",
  buy_fee: "BUY FEE",
  purchase_price: "PURCHASE PRICE",
  purchase_date: "ENTER DATE",
  stock_number: "STOCK #",
  delivered_at: "D-DELV",
  paid_for_at: "PAID FOR DATE",
  dealer_paid_at: "SALE PAID DATE",
  channel: "CHANNEL (from the channel rules)",
  location: "LOCATION",
  origin: "ORIGIN",
  pack_amount: "PACK",
  from_raw: "FROM",
  cfas_flag: "CFAS",
  cfas_funded_at: "CFAS PMT",
  cfas_how: "CHECK/WIRE",
  fleet_bc_raw: "FLEET BC",
  year: "YEAR",
  make: "MAKE",
  model: "MODEL",
  trim: "TRIM",
  color: "COLOR",
  miles: "MILES",
  weblead: "WEBLEAD",
  paid_for_how: "CHECK/WIRE2",
  buyer_rep: "BUYER",
  seller_rep: "SELLER",
  grounded_at: "D.O.G.",
  sold_through: "SOLD THROUGH",
  kicked_at: "KICKED",
  back_on_ground_at: "BACK O.G.",
  title_in_house: "TITLE IN HOUSE",
  title_clear: "TITLE CLEAR",
  title_sent_at: "DATE TITLE SENT",
  notes: "NOTES",
};
const WHO_OWNS: Record<string, string> = {
  auction: "the Auction",
  crm: "the CRM",
  fleet_command: "Fleet Command",
  quickbooks: "QuickBooks",
};
const asCell = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));

async function keepSaleFieldsFromApps(
  values: Array<Record<string, unknown> & { vin: string }>,
  rowNumberOf: Map<string, number>,
  report: ReportLine[],
): Promise<Change[] & { keptFromApps: number }> {
  await ensureVehicleChangeTables();
  await ensureAuctionFeedTables();
  // every field the sheet writes, dates as YYYY-MM-DD so they compare with the sheet's
  const existing: Array<Record<string, unknown> & { id: string; vin: string }> = await db("vehicle").select(
    "id",
    "vin",
    ...APP_FIELDS.map((f) => (DATE_FIELDS.has(f) ? db.raw(`to_char(${f}, 'YYYY-MM-DD') as ${f}`) : f)),
  );
  // who set each field by hand, for the report
  const handBy = new Map<string, string | null>();
  for (const r of (await db("vehicle_field_source").whereIn("field", [...APP_FIELDS]).where({ source: "hand" }).select("vehicle_id", "field", "set_by")) as { vehicle_id: string; field: string; set_by: string | null }[]) {
    handBy.set(`${r.vehicle_id}:${r.field}`, r.set_by);
  }
  const byVin = new Map(existing.map((row) => [row.vin, row]));
  const sources = await fieldSources(db, [...APP_FIELDS]);
  const order = await whoWinsOrder(); // Settings > Book Rules "Who wins when they disagree"
  const sheetLast = order.last ? await lastWrittenBy(db, "csv", APP_FIELDS) : new Map<string, string | null>();
  // Book Rules "The Auction's PO": for cars sold since it was turned on, the sheet never writes over what the PO set
  // (lib/vehicleChanges.ts PO_FIRST)
  const poSince = await poWinsSince();
  const orderFor = (field: string, saleDate: unknown) =>
    poSince && (PO_FIELDS as readonly string[]).includes(field) && saleDate && String(saleDate).slice(0, 10) >= poSince ? PO_FIRST : order;

  const earlier = await earlierSales(); // cars sold again after a kick (lib/carResale.ts)

  const changes: Change[] = [];
  let keptFromApps = 0;
  for (const value of values) {
    const row = byVin.get(value.vin);
    if (!row) continue;
    for (const field of APP_FIELDS) {
      const owner = sources.get(row.id)?.get(field);
      const k = `${row.id}:${field}`;
      if (isSaleDateField(field) && value[field] && !sameValue(row[field], value[field]) && earlier.isEarlier(row.id, String(value[field]))) {
        report.push({ kind: "kept", rowNumber: rowNumberOf.get(value.vin) ?? null, vin: value.vin, stock: asCell(value.stock_number) ?? asCell(row.stock_number), column: SHEET_COLUMN[field], sheetValue: asCell(value[field]), bookValue: asCell(row[field]), reason: "From the sale before the car came back. It was sold again since, so this date is not put on the new sale." });
        value[field] = row[field] ?? null;
        continue;
      }
      if (!sheetMayWrite(row[field], value[field], owner, field, orderFor(field, row.sale_date), sheetLast.has(k) ? sheetLast.get(k) : undefined)) {
        // what the book has stays: a hand edit, an app's value (lib/vehicleChanges.ts), or a blank cell
        if (value[field] !== null && !sameValue(row[field], value[field]) && owner && owner !== "hand" && owner !== "override") keptFromApps += 1;
        const sheetValue = asCell(value[field]);
        const bookValue = asCell(row[field]);
        if (bookValue !== null && !sameValue(row[field], value[field])) {
          const base = { rowNumber: rowNumberOf.get(value.vin) ?? null, vin: value.vin, stock: asCell(value.stock_number) ?? asCell(row.stock_number), column: SHEET_COLUMN[field], sheetValue, bookValue };
          if (sheetValue === null) {
            report.push({ ...base, kind: "blank", reason: "Blank in the sheet: a blank cell never wipes a value Stock Data has." });
          } else if (owner === "override") {
            report.push({ ...base, kind: "kept", reason: "Overridden in Stock Data (with a reason); an override is never replaced by the sheet." });
          } else if (owner === "hand") {
            const who = handBy.get(`${row.id}:${field}`);
            report.push({
              ...base,
              kind: "kept",
              reason: order.last
                ? `Changed by hand in Stock Data${who ? ` by ${who}` : ""} after the sheet last changed it; the newer change stays.`
                : `Changed by hand in Stock Data${who ? ` by ${who}` : ""}; a person's change comes before the sheet (Settings > Book Rules, Who wins).`,
            });
          } else if (owner === "auction" && orderFor(field, row.sale_date) === PO_FIRST) {
            report.push({ ...base, kind: "kept", reason: "Comes from the Auction's PO, which comes first (Settings > Book Rules, The Auction's PO). A wrong price or fee is re-PO'd." });
          } else {
            report.push({
              ...base,
              kind: "kept",
              reason: order.last
                ? `Comes from ${WHO_OWNS[owner ?? ""] ?? owner}, changed after the sheet last changed it; the newer change stays.`
                : `Comes from ${WHO_OWNS[owner ?? ""] ?? owner}, which owns this field and comes before the sheet (Settings > Book Rules, Who wins).`,
            });
          }
        }
        value[field] = row[field] ?? null;
        continue;
      }
      changes.push({ vehicleId: row.id, field, oldValue: row[field], newValue: value[field], source: "csv", by: "sheet upload" });
    }
  }
  return Object.assign(changes, { keptFromApps });
}
