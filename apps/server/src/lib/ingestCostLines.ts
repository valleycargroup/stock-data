import { parse } from "csv-parse/sync";
import db from "./db";
import { claimCsvImportKey, hashRow } from "./idempotency";

// Real ingestion path for the recon/transport line-item feeds (PDI,
// RETAIL_PDI, IN_TRANS, OUT_TRANS, KICKED_TRANS), replacing
// scripts/import-cost-lines.js's manual, insert-only run. Same
// no-natural-key problem as BC commissions (see ingestBuyCenterComm.ts) -
// confirmed INVOICE # covers many lines per invoice (17,999 PDI rows,
// only 4,533 distinct invoice numbers in the 17 Sept export) - so this
// hashes each row's stable fields into an idempotency_key and skips
// anything already seen, per feed type (event_type = 'cost_line_<feed>').
//
// cost_type note: the schema's CHECK constraint on vehicle_cost_line has no
// 'kicked_trans' value - kicked transport lines are stored as cost_type
// 'other' with a "[KICKED]" description prefix (see VB-819).
//
// Matched to `vehicle` by stock_number, same caveat as BC commissions:
// these feeds carry no VIN column.

export type CostLineFeed = "pdi" | "retail_pdi" | "transport_in" | "transport_out" | "kicked_trans";

const FEEDS: Record<CostLineFeed, { costType: string; descCol: string; kicked?: boolean }> = {
  pdi: { costType: "pdi", descCol: "RECON" },
  retail_pdi: { costType: "retail_pdi", descCol: "RECON" },
  transport_in: { costType: "transport_in", descCol: "TRANSPORT" },
  transport_out: { costType: "transport_out", descCol: "TRANSPORT" },
  kicked_trans: { costType: "other", descCol: "TRANSPORT", kicked: true },
};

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

// The vendor payment run: the export carries it in the 14th column, which has no header, as a text
// date on the PDI tabs and an Excel day number on the transport tabs (Darren's dtx(); the same batch
// dates either way, the 1st and the 16th). Letters mean a note, not a date.
function paidDateOf(v: string | undefined): string | null {
  const t = (v || "").trim();
  if (!t) return null;
  // a bare number is an Excel day number or nothing ("0" is the sheet's blank, not 1 Jan 2000)
  if (/^\d+(\.\d+)?$/.test(t)) {
    const n = parseFloat(t);
    if (n < 20000 || n > 60000) return null;
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10);
  }
  if (/[A-Za-z]/.test(t) && !/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(t)) return null;
  return dateOf(t);
}

// Name the headerless columns so they don't overwrite each other; the 14th is the payment run.
function headerNames(header: string[]): string[] {
  return header.map((h, i) => {
    const name = String(h || "").trim();
    if (name) return name;
    return i === 13 ? "PAID DATE" : `_col${i}`;
  });
}

function normalizeKeys(row: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(row)) out[key.trim()] = row[key];
  return out;
}

export interface CostLineResult {
  feed: CostLineFeed;
  rawRows: number;
  validRows: number;
  unmatchedVehicle: number;
  inserted: number;
  // Identical lines within this one file, collapsed to one.
  skippedDuplicate: number;
  // Lines from the previous upload of this feed that this upload replaced.
  replaced: number;
}

export async function ingestCostLinesCsv(feed: CostLineFeed, csvText: string): Promise<CostLineResult> {
  const { costType, descCol, kicked } = FEEDS[feed];
  const rawRows: Record<string, string>[] = parse(csvText, { columns: headerNames, skip_empty_lines: true, relax_column_count: true });
  const rows = rawRows.map(normalizeKeys);
  const validRows = rows.filter((r) => (r["STOCK"] || "").trim() && money(r["AMOUNT"]) !== null);

  const stockNumbers = Array.from(new Set(validRows.map((r) => r["STOCK"].trim())));
  const vehicles = stockNumbers.length
    ? await db("vehicle").whereIn("stock_number", stockNumbers).select("id", "stock_number")
    : [];
  const vehicleByStock = new Map(vehicles.map((v) => [v.stock_number, v.id]));

  // AN UPLOAD IS THE WHOLE FEED, so it replaces what the last upload left.
  // The hash below only recognises a line that is identical to one already
  // seen - a line EDITED in the sheet between exports hashes differently and
  // used to be added alongside its old self. Proved on the 30 Sept export:
  // one vendor renamed ("NORTH VALLEY BUMPER" -> "NORTH VALLEY BUMPERS") put
  // 1,150 PDI lines in twice, $209,199 of recon that was never spent. A line
  // deleted from the sheet stayed forever for the same reason. Only this
  // feed's own CSV-loaded lines are cleared - anything carrying a
  // source_event_id came from another system, not from this file.
  let replaced = 0;
  if (validRows.length) {
    const existing = db("vehicle_cost_line").where({ cost_type: costType }).whereNull("source_event_id");
    if (feed === "kicked_trans") existing.where("description", "like", "[KICKED]%");
    replaced = await existing.del();
    await db("idempotency_key").where({ source_system: "csv_import", event_type: `cost_line_${feed}` }).del();
  }

  let unmatchedVehicle = 0;
  let inserted = 0;
  let skippedDuplicate = 0;
  const sheetCars = new Set<string>();

  for (const row of validRows) {
    const vehicleId = vehicleByStock.get(row["STOCK"].trim());
    if (!vehicleId) {
      unmatchedVehicle += 1;
      continue;
    }

    const amount = money(row["AMOUNT"]);
    const rawDesc = (row[descCol] || "").trim() || null;
    const vendor = row["VENDOR"]?.trim() || null;
    const invoice = row["INVOICE #"]?.trim() || null;
    const lineDate = dateOf(row["DATE"]);

    const key = hashRow([row["STOCK"].trim(), costType, rawDesc, amount, vendor, invoice, lineDate]);
    const claimed = await claimCsvImportKey(`cost_line_${feed}`, key);
    if (!claimed) {
      skippedDuplicate += 1;
      continue;
    }

    await db("vehicle_cost_line").insert({
      vehicle_id: vehicleId,
      payment_id: null,
      cost_type: costType,
      description: kicked && rawDesc ? `[KICKED] ${rawDesc}` : rawDesc,
      amount,
      vendor,
      invoice_number: invoice,
      line_date: lineDate,
      // which check paid it and the vendor payment run (Darren's "Check" and "Vendor paid")
      check_number: row["CHECK #"]?.trim() || null,
      paid_date: paidDateOf(row["PAID DATE"]),
      source_event_id: null,
    });
    inserted += 1;
    sheetCars.add(vehicleId);
  }

  // The sheet wins over Fleet Command's live cost lines (lib/fleetCommandCosts.ts): a car this upload
  // gave lines of this kind loses Fleet Command's lines of the same kind, so nothing is counted twice.
  // The next Fleet Command pull sees the sheet's lines and leaves that kind alone for the car.
  const ids = Array.from(sheetCars);
  const fcTypes = costType === "pdi" || costType === "retail_pdi" ? ["pdi", "retail_pdi"] : [costType];
  for (let i = 0; i < ids.length; i += 500) {
    const q = db("vehicle_cost_line").whereIn("vehicle_id", ids.slice(i, i + 500)).where("source_event_id", "like", "fc:%").whereIn("cost_type", fcTypes);
    if (feed === "kicked_trans") q.where("description", "like", "[KICKED]%");
    else if (costType === "other") q.whereRaw("false");
    await q.del();
  }

  return { feed, rawRows: rows.length, validRows: validRows.length, unmatchedVehicle, inserted, skippedDuplicate, replaced };
}
