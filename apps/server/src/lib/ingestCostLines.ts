import { parseSheet } from "./csvSheet";
import db from "./db";
import { claimCsvImportKey, hashRow } from "./idempotency";
import { getSetting, whoWinsOrder } from "./appSettings";
import { appsBeatSheet } from "./vehicleChanges";
import { ensureCostSetAsideTable, setAsideReason, sheetGroup } from "./fleetCommandCosts";
import { carMatcher } from "./vin";
import { ensureBookExtras } from "./bookExtras";
import { typedPayments } from "./costPayments";
import { fromAppRow } from "./sheetExports";
import type { ReportLine } from "./importReport";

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
// Matched to `vehicle` by VIN when the sheet has a VIN column, otherwise by its stock number with the
// fallbacks in lib/vin.ts carMatcher (today's sheets carry no VIN column; Darren is being asked to add one).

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
  // Lines for cars whose costs of this kind come from Fleet Command: kept, set aside, not counted.
  setAsideForFleetCommand: number;
  // of the unmatched: a stock number that could be more than one car, left unmatched rather than guessed
  ambiguousStock: number;
  // how each kept row found its car: the sheet's VIN, its stock number, or the stock number read from a VIN's last 8
  matchedBy: { vin: number; stock: number; stockFromVin: number };
  // what the upload did not take, and why (lib/importReport.ts)
  report: ReportLine[];
}

export async function ingestCostLinesCsv(feed: CostLineFeed, csvText: string): Promise<CostLineResult> {
  const { costType, descCol, kicked } = FEEDS[feed];
  const rawRows: Record<string, string>[] = parseSheet(csvText, { columns: headerNames, shortRows: "blank" });
  const rows = rawRows.map(normalizeKeys);
  // a row needs a VIN or a stock number, and an amount; the VIN is used first when the sheet has one (lib/vin.ts)
  // a line exported from Stock Data that came from Fleet Command (SOURCE column) stays Fleet Command's: skipped
  const report: ReportLine[] = [];
  const cell = (r: Record<string, string>, col: string) => (r[col] ?? "").trim() || null;
  const rowNumberOf = new Map<Record<string, string>, number>();
  const validRows = rows.filter((r, i) => {
    const rowNumber = i + 2; // the header is row 1
    rowNumberOf.set(r, rowNumber);
    const base = { rowNumber, vin: cell(r, "VIN")?.toUpperCase() ?? null, stock: cell(r, "STOCK"), bookValue: null };
    if (!Object.values(r).some((v) => (v ?? "").trim())) return false; // an empty line: nothing to report
    if (fromAppRow(r)) {
      report.push({ ...base, kind: "skipped", column: "SOURCE", sheetValue: cell(r, "SOURCE"), reason: "This line came from Fleet Command (SOURCE column), so it stays Fleet Command's and is not loaded from the sheet." });
      return false;
    }
    if (!base.vin && !base.stock) {
      report.push({ ...base, kind: "skipped", column: "STOCK", sheetValue: null, reason: "No stock number or VIN: a line is matched to its car by one of them." });
      return false;
    }
    if (money(r["AMOUNT"]) === null) {
      const amount = cell(r, "AMOUNT");
      report.push(
        amount
          ? { ...base, kind: "unreadable", column: "AMOUNT", sheetValue: amount, reason: "Not an amount the upload can read, so the line was not loaded." }
          : { ...base, kind: "skipped", column: "AMOUNT", sheetValue: null, reason: "No amount: a line needs one to be loaded." },
      );
      return false;
    }
    if (cell(r, "DATE") && !dateOf(r["DATE"])) {
      report.push({ ...base, kind: "unreadable", column: "DATE", sheetValue: cell(r, "DATE"), reason: "Not a date the upload can read; the line was loaded without a date." });
    }
    return true;
  });
  const matcher = await carMatcher();
  const matchedBy = { vin: 0, stock: 0, stockFromVin: 0 };
  let ambiguousStock = 0;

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
  await ensureCostSetAsideTable();
  const appsWin = appsBeatSheet(await whoWinsOrder()); // Book Rules "Who wins": the apps above the sheet (or last change)
  if (validRows.length) {
    const existing = db("vehicle_cost_line").where({ cost_type: costType }).whereNull("source_event_id");
    if (feed === "kicked_trans") existing.where("description", "like", "[KICKED]%");
    replaced = await existing.del();
    // the last upload's lines that were set aside for Fleet Command go too: this upload replaces them
    const aside = db("vehicle_cost_line_set_aside").where({ cost_type: costType }).whereNull("source_event_id");
    if (feed === "kicked_trans") aside.where("description", "like", "[KICKED]%");
    replaced += await aside.del();
    await db("idempotency_key").where({ source_system: "csv_import", event_type: `cost_line_${feed}` }).del();
  }

  // the cars Fleet Command already has this kind of cost for (lib/fleetCommandCosts.ts: it wins)
  const group = sheetGroup(costType, kicked ? "[KICKED]" : null);
  const fcHas = new Set<string>();
  if (appsWin && group) {
    const fcLines: { vehicle_id: string; cost_type: string; description: string | null }[] = await db("vehicle_cost_line")
      .where("source_event_id", "like", "fc:%")
      .select("vehicle_id", "cost_type", "description");
    for (const l of fcLines) if (sheetGroup(l.cost_type, l.description) === group) fcHas.add(l.vehicle_id);
  }
  let setAsideForFleetCommand = 0;
  // check numbers and paid dates typed in Stock Data on this sheet's lines: laid back on below
  const typed = await typedPayments(costType, !!kicked);

  let unmatchedVehicle = 0;
  let inserted = 0;
  let skippedDuplicate = 0;
  const sheetCars = new Set<string>();

  // titles-dealers-reps package (2026-12-04): the lines that match no car are kept (last upload of each sheet) for
  // the Recon / Transport "Lines that match no car" list, instead of only being counted
  const unmatchedRows: Record<string, unknown>[] = [];
  for (const row of validRows) {
    const m = matcher.match({ vin: row["VIN"], stock: row["STOCK"] });
    if (!m.id) {
      unmatchedVehicle += 1;
      const ambiguous = "why" in m && m.why === "ambiguous";
      if (ambiguous) ambiguousStock += 1;
      report.push({
        kind: "unmatched",
        rowNumber: rowNumberOf.get(row) ?? null,
        vin: row["VIN"]?.trim().toUpperCase() || null,
        stock: row["STOCK"]?.trim() || null,
        column: row["VIN"]?.trim() ? "VIN" : "STOCK",
        sheetValue: row["VIN"]?.trim() || row["STOCK"]?.trim() || null,
        bookValue: null,
        reason: ambiguous
          ? "The stock number fits more than one car in the book, so the line was not attached to any; add the VIN or fix the stock number."
          : "No car in the book with this stock number or VIN; the line is listed under \"Lines that match no car\".",
      });
      unmatchedRows.push({
        feed,
        stock_number: row["STOCK"]?.trim() || null,
        vin: row["VIN"]?.trim().toUpperCase() || null,
        line_date: dateOf(row["DATE"]),
        vendor: row["VENDOR"]?.trim() || null,
        invoice_number: row["INVOICE #"]?.trim() || null,
        description: (row[descCol] || "").trim() || null,
        amount: money(row["AMOUNT"]),
        check_number: row["CHECK #"]?.trim() || null,
        why: ambiguous ? "the stock number fits more than one car" : "no car in the book with this stock number or VIN",
      });
      continue;
    }
    const vehicleId = m.id;
    if (m.by === "vin") matchedBy.vin += 1;
    else if (m.by === "stock") matchedBy.stock += 1;
    else matchedBy.stockFromVin += 1;

    const amount = money(row["AMOUNT"]);
    const rawDesc = (row[descCol] || "").trim() || null;
    const vendor = row["VENDOR"]?.trim() || null;
    const invoice = row["INVOICE #"]?.trim() || null;
    const lineDate = dateOf(row["DATE"]);

    const key = hashRow([(row["STOCK"] || row["VIN"] || "").trim(), costType, rawDesc, amount, vendor, invoice, lineDate]);
    const claimed = await claimCsvImportKey(`cost_line_${feed}`, key);
    if (!claimed) {
      skippedDuplicate += 1;
      report.push({ kind: "skipped", rowNumber: rowNumberOf.get(row) ?? null, vin: row["VIN"]?.trim().toUpperCase() || null, stock: row["STOCK"]?.trim() || null, column: descCol, sheetValue: rawDesc, bookValue: amount === null ? null : String(amount), reason: "The same line (car, description, amount, vendor, invoice, date) is in the file more than once; it was loaded once." });
      continue;
    }

    // Fleet Command has this car's costs of this kind: the sheet's line is kept, set aside, not counted
    const setAside = fcHas.has(vehicleId);
    if (setAside) {
      setAsideForFleetCommand += 1;
      report.push({ kind: "kept", rowNumber: rowNumberOf.get(row) ?? null, vin: row["VIN"]?.trim().toUpperCase() || null, stock: row["STOCK"]?.trim() || null, column: "AMOUNT", sheetValue: amount === null ? null : String(amount), bookValue: null, reason: "Fleet Command already sends this car's costs of this kind, so this line is kept aside and not counted." });
    }
    const line = {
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
    };
    const where = { rowNumber: rowNumberOf.get(row) ?? null, vin: row["VIN"]?.trim().toUpperCase() || null, stock: row["STOCK"]?.trim() || null };
    await db(setAside ? "vehicle_cost_line_set_aside" : "vehicle_cost_line").insert({
      ...(await typed.lay(line, where, report)),
      ...(setAside ? { set_aside_reason: setAsideReason(group!) } : {}),
    });
    if (!setAside) {
      inserted += 1;
      sheetCars.add(vehicleId);
    }
  }

  if (validRows.length) await typed.finish(report, appsWin ? new Set() : sheetCars);

  // Settings "When an app and the sheet disagree" set to the sheet (the old rule): a car this upload gave lines of
  // this kind loses Fleet Command's lines of the same kind, so nothing is counted twice. With the apps winning (the
  // default) nothing of Fleet Command's is touched: the sheet's lines for those cars were set aside above.
  const ids = appsWin ? [] : Array.from(sheetCars);
  const fcTypes = costType === "pdi" || costType === "retail_pdi" ? ["pdi", "retail_pdi"] : [costType];
  for (let i = 0; i < ids.length; i += 500) {
    const q = db("vehicle_cost_line").whereIn("vehicle_id", ids.slice(i, i + 500)).where("source_event_id", "like", "fc:%").whereIn("cost_type", fcTypes);
    if (feed === "kicked_trans") q.where("description", "like", "[KICKED]%");
    else if (costType === "other") q.whereRaw("false");
    await q.del();
  }

  if (validRows.length) {
    await ensureBookExtras();
    await db("cost_line_unmatched").where({ feed }).del();
    for (let i = 0; i < unmatchedRows.length; i += 500) await db("cost_line_unmatched").insert(unmatchedRows.slice(i, i + 500));
  }

  return { feed, rawRows: rows.length, validRows: validRows.length, unmatchedVehicle, ambiguousStock, matchedBy, inserted, skippedDuplicate, replaced, setAsideForFleetCommand, report };
}
