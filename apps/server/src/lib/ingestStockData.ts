import { parse } from "csv-parse/sync";
import db from "./db";
import { classifyStockDataRow, loadBookConfig } from "./bookConfig";
import { fieldSources, recordChanges, sameValue, sheetMayWrite, type Change } from "./vehicleChanges";
import { getSetting } from "./appSettings";
import { applyRetailColumns, type RetailSheetResult } from "./payroll/retailSheet";
import {
  ensureAuctionFeedTables,
  ensureCfasTables,
  ensureVehicleChangeTables,
  ensureVehicleAuditColumns,
  ensureVehiclePayrollColumns,
  ensureVehicleSoldToColumn,
} from "./schema";
import { RETAIL_SHEET_COLUMNS, ensureVehicleRetailColumns } from "./retailLeg";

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
}

export async function ingestStockDataCsv(csvText: string): Promise<IngestResult> {
  await ensureVehicleSoldToColumn();
  await ensureVehiclePayrollColumns();
  await ensureVehicleAuditColumns();
  await ensureCfasTables();

  const rows: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });
  const classifyChannel = await classifyChannelFn();

  const byVin = new Map<string, { row: Record<string, string>; enterDate: string }>();
  rows.forEach((row) => {
    const vin = (row["VIN"] || "").trim();
    if (!vin) return;
    if ((row["MAKE"] || "").trim().toUpperCase() === "DUMMY") return;
    const enterDate = dateOf(row["ENTER DATE"]) || "";
    const existing = byVin.get(vin);
    if (!existing || enterDate >= existing.enterDate) {
      byVin.set(vin, { row, enterDate });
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

  const csvChanges = await keepSaleFieldsFromApps(values);

  const chunkSize = 200;
  for (let i = 0; i < values.length; i += chunkSize) {
    const chunk = values.slice(i, i + chunkSize).map((v) => ({ ...v, updated_at: db.fn.now() }));
    await db("vehicle").insert(chunk).onConflict("vin").merge(mergeColumns);
  }
  await recordChanges(db, csvChanges);
  const retail = await applyRetailColumns(Array.from(byVin.values()).map((x) => x.row));

  // keptFromApps: values in the sheet that differ from what an app (or a person) set, left as the book has them
  return { rawRows: rows.length, uniqueVehicles: byVin.size, processed: values.length, keptFromApps: csvChanges.keptFromApps, retail };
}

// The fields the apps' feeds write: the sale from the Auction (lib/auctionFeed.ts), the purchase
// from the CRM (lib/crmFeed.ts) and the delivered date from Fleet Command (lib/fleetCommandFeed.ts).
// The sheet is still uploaded while the feeds take over, so for these the upload follows the
// order in lib/vehicleChanges.ts (a person, then the app that owns the field, then the sheet):
//   - a blank cell in the sheet never wipes a value already in the book;
//   - a field edited by hand in Stock Data stays as it is;
//   - a value an app set stays (counted as keptFromApps), unless Settings has the sheet winning;
//   - any other value the sheet changes is logged, and is the sheet's until an app sends its own.
const APP_FIELDS = ["sale_price", "sale_date", "sold_to", "buy_fee", "purchase_price", "purchase_date", "stock_number", "delivered_at"] as const;

async function keepSaleFieldsFromApps(values: Array<Record<string, unknown> & { vin: string }>): Promise<Change[] & { keptFromApps: number }> {
  await ensureVehicleChangeTables();
  await ensureAuctionFeedTables();
  const existing: Array<Record<string, unknown> & { id: string; vin: string }> = await db("vehicle").select(
    "id",
    "vin",
    "sale_price",
    "sold_to",
    "buy_fee",
    "purchase_price",
    "stock_number",
    db.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"),
    db.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
    db.raw("to_char(delivered_at, 'YYYY-MM-DD') as delivered_at"),
  );
  const byVin = new Map(existing.map((row) => [row.vin, row]));
  const sources = await fieldSources(db, [...APP_FIELDS]);
  const appsWin = await getSetting("appsBeatSheet");

  const changes: Change[] = [];
  let keptFromApps = 0;
  for (const value of values) {
    const row = byVin.get(value.vin);
    if (!row) continue;
    for (const field of APP_FIELDS) {
      const owner = sources.get(row.id)?.get(field);
      if (!sheetMayWrite(row[field], value[field], owner, field, appsWin)) {
        // what the book has stays: a hand edit, an app's value (lib/vehicleChanges.ts), or a blank cell
        if (value[field] !== null && !sameValue(row[field], value[field]) && owner && owner !== "hand") keptFromApps += 1;
        value[field] = row[field] ?? null;
        continue;
      }
      changes.push({ vehicleId: row.id, field, oldValue: row[field], newValue: value[field], source: "csv", by: "sheet upload" });
    }
  }
  return Object.assign(changes, { keptFromApps });
}
