import { parse } from "csv-parse/sync";
import db from "./db";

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
// which is deliberately excluded below (see that note).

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
    "updated_at",
  ];

  const chunkSize = 200;
  for (let i = 0; i < values.length; i += chunkSize) {
    const chunk = values.slice(i, i + chunkSize).map((v) => ({ ...v, updated_at: db.fn.now() }));
    await db("vehicle").insert(chunk).onConflict("vin").merge(mergeColumns);
  }

  return { rawRows: rows.length, uniqueVehicles: byVin.size, processed: values.length };
}
