import { parse } from "csv-parse/sync";
import db from "./db";
import { fieldSources, recordChanges, sameValue, type Change } from "./vehicleChanges";
import {
  ensureAuctionFeedTables,
  ensureCfasTables,
  ensureVehicleChangeTables,
  ensureVehicleAuditColumns,
  ensureVehiclePayrollColumns,
  ensureVehicleSoldToColumn,
} from "./schema";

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

const FLEET_ACCOUNTS = new Set(["UNITED RENTALS", "EZ K LIQUIDATORS", "HERC RENTALS", "GOLF CART FARM"]);
const FLEET_NAME_FOLDS: Record<string, string> = {
  "UNTIED RENTALS": "UNITED RENTALS",
  "EZK LIQUIDATOR": "EZ K LIQUIDATORS",
  "EZK LIQUIDATORS": "EZ K LIQUIDATORS",
  HERCRENTALS: "HERC RENTALS",
};

function foldFleetName(name: string | undefined): string {
  const up = (name || "").trim().toUpperCase();
  return FLEET_NAME_FOLDS[up] || up;
}

function classifyChannel(row: Record<string, string>): string {
  const from = (row["FROM"] || "").trim().toUpperCase();
  const fleetBc = foldFleetName(row["FLEET BC"]);
  if (fleetBc === "DRIVEWAY") return "BC driveway";
  if (FLEET_ACCOUNTS.has(fleetBc)) return "BC fleet";
  if (from.includes("BUY CENTER")) return "BC regular";
  if (from === "TRADE") return "Trade";
  return "Wholesale";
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
}

export async function ingestStockDataCsv(csvText: string): Promise<IngestResult> {
  await ensureVehicleSoldToColumn();
  await ensureVehiclePayrollColumns();
  await ensureVehicleAuditColumns();
  await ensureCfasTables();

  const rows: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });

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

  const csvChanges = await keepSaleFieldsFromApps(values);

  const chunkSize = 200;
  for (let i = 0; i < values.length; i += chunkSize) {
    const chunk = values.slice(i, i + chunkSize).map((v) => ({ ...v, updated_at: db.fn.now() }));
    await db("vehicle").insert(chunk).onConflict("vin").merge(mergeColumns);
  }
  await recordChanges(db, csvChanges);

  return { rawRows: rows.length, uniqueVehicles: byVin.size, processed: values.length };
}

// The fields the apps' feeds write: the sale from the Auction (lib/auctionFeed.ts), the purchase
// from the CRM (lib/crmFeed.ts) and the delivered date from Fleet Command (lib/fleetCommandFeed.ts).
// The sheet is still uploaded while the feeds take over, so for these the upload follows the
// feeds' rule instead of overwriting everything:
//   - a blank cell in the sheet never wipes a value already in the book (one a feed filled in
//     before anyone keyed it in the sheet);
//   - a field edited by hand in Stock Data stays as it is;
//   - a value the sheet does change is logged, and is the sheet's from then on, so the feed lists
//     a later difference instead of overwriting the sheet's correction.
const APP_FIELDS = ["sale_price", "sale_date", "sold_to", "buy_fee", "purchase_price", "purchase_date", "stock_number", "delivered_at"] as const;

async function keepSaleFieldsFromApps(values: Array<Record<string, unknown> & { vin: string }>): Promise<Change[]> {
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

  const changes: Change[] = [];
  for (const value of values) {
    const row = byVin.get(value.vin);
    if (!row) continue;
    for (const field of APP_FIELDS) {
      const owner = sources.get(row.id)?.get(field);
      if (owner === "hand" || value[field] === null) {
        value[field] = row[field] ?? null;
        continue;
      }
      if (!sameValue(row[field], value[field])) {
        changes.push({ vehicleId: row.id, field, oldValue: row[field], newValue: value[field], source: "csv", by: "sheet upload" });
      }
    }
  }
  return changes;
}
