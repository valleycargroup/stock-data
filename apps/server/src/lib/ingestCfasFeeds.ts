import { parseSheet } from "./csvSheet";
import db from "./db";
import { ensureCfasTables } from "./schema";
import type { ReportLine } from "./importReport";

// Upload paths for the three CFAS registers added in Darren's 30 Sept face:
// CFAS_FUNDED, CFAS_SETTLED and CFAS_CAPITAL. Each is a short list somebody
// keeps by hand (two, three and no rows in the 30 Sept export), so each
// upload is the whole register and replaces the last one - the same choice
// as bank_account, and for the same reason: there is no row key to upsert
// on, and a line corrected or removed in the file has to be corrected or
// removed here too.
//
// Nothing here touches a vehicle. The registers are read by
// lib/cfasInterest.ts, where each one fills a blank and never overwrites a
// value keyed in the book. A funded / settled line whose car is not in the book is still kept (it may be added
// later) and is reported as "Car not in the book" so it can be checked.
//
// Each returns `report`: the rows and values it did not take, and why (lib/importReport.ts).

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

function rowsOf(csvText: string): Record<string, string>[] {
  const raw: Record<string, string>[] = parseSheet(csvText, { columns: true });
  return raw.map((row) => {
    const out: Record<string, string> = {};
    for (const key of Object.keys(row)) out[key.trim().toUpperCase()] = row[key];
    return out;
  });
}

const cell = (row: Record<string, string>, col: string): string | null => (row[col] ?? "").trim() || null;
const hasAnything = (row: Record<string, string>) => Object.values(row).some((v) => (v ?? "").trim());

export interface CfasFeedResult {
  rawRows: number;
  // Rows with a date and something to match or count; the rest are skipped.
  loaded: number;
  replaced: number;
  report: ReportLine[];
}

async function replaceAll(table: string, values: Record<string, unknown>[], rawRows: number, report: ReportLine[]): Promise<CfasFeedResult> {
  let replaced = 0;
  await db.transaction(async (trx) => {
    replaced = await trx(table).del();
    if (values.length) await trx(table).insert(values);
  });
  return { rawRows, loaded: values.length, replaced, report };
}

// A car register line (funded / settled): skipped without a readable date or without a stock number / VIN; an
// unreadable amount is kept blank; a line whose car is not in the book is reported (still kept).
async function carRegisterReport(rows: Record<string, string>[], dateColumn: string, what: string): Promise<ReportLine[]> {
  const report: ReportLine[] = [];
  const kept: { rowNumber: number; stock: string | null; vin: string | null }[] = [];
  rows.forEach((r, i) => {
    const rowNumber = i + 2;
    if (!hasAnything(r)) return;
    const stock = cell(r, "STOCK")?.toUpperCase() ?? null;
    const vin = cell(r, "VIN")?.toUpperCase() ?? null;
    const base = { rowNumber, vin, stock, bookValue: null };
    const date = cell(r, dateColumn);
    if (!date) {
      report.push({ ...base, kind: "skipped", column: dateColumn, sheetValue: null, reason: `No ${dateColumn}: a ${what} line needs its date.` });
      return;
    }
    if (!dateOf(r[dateColumn])) {
      report.push({ ...base, kind: "skipped", column: dateColumn, sheetValue: date, reason: `Not a date the upload can read, so the ${what} line was not taken.` });
      return;
    }
    if (!stock && !vin) {
      report.push({ ...base, kind: "skipped", column: "STOCK / VIN", sheetValue: null, reason: `No STOCK or VIN: a ${what} line is matched to its car by one of them.` });
      return;
    }
    if (cell(r, "AMOUNT") && money(r["AMOUNT"]) === null) {
      report.push({ ...base, kind: "unreadable", column: "AMOUNT", sheetValue: cell(r, "AMOUNT"), reason: "Not an amount the upload can read, so it was taken as blank." });
    }
    kept.push({ rowNumber, stock, vin });
  });
  if (kept.length) {
    // the book's cars by VIN (a buyback's BB taken off) and stock number
    const stocks = kept.map((k) => k.stock).filter((s): s is string => !!s);
    const vins = kept.map((k) => k.vin).filter((v): v is string => !!v);
    const baseVins = vins.map((v) => v.replace(/(BB[2-9]{0,1})+$/, ""));
    const found: { vin: string; stock_number: string | null }[] = await db("vehicle")
      .whereRaw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') = any(?)", [baseVins])
      .orWhereRaw("upper(trim(stock_number)) = any(?)", [stocks])
      .select("vin", "stock_number");
    const bookVins = new Set(found.map((f) => String(f.vin).trim().toUpperCase().replace(/(BB[2-9]{0,1})+$/, "")));
    const bookStocks = new Set(found.map((f) => String(f.stock_number ?? "").trim().toUpperCase()).filter(Boolean));
    for (const k of kept) {
      const inBook = (k.vin && bookVins.has(k.vin.replace(/(BB[2-9]{0,1})+$/, ""))) || (k.stock && bookStocks.has(k.stock));
      if (!inBook) {
        report.push({
          kind: "unmatched",
          rowNumber: k.rowNumber,
          vin: k.vin,
          stock: k.stock,
          column: k.vin ? "VIN" : "STOCK",
          sheetValue: k.vin ?? k.stock,
          bookValue: null,
          reason: `No car in the book has this ${k.vin ? "VIN" : "stock number"}; the ${what} line was kept but counts for no car until it is added or corrected.`,
        });
      }
    }
  }
  return report;
}

export async function ingestCfasFundedCsv(csvText: string): Promise<CfasFeedResult> {
  await ensureCfasTables();
  const rows = rowsOf(csvText);
  const report = await carRegisterReport(rows, "FUNDED DATE", "funded");
  const values = rows
    .map((r) => ({
      stock_number: r["STOCK"]?.trim().toUpperCase() || null,
      vin: r["VIN"]?.trim().toUpperCase() || null,
      funded_date: dateOf(r["FUNDED DATE"]),
      amount: money(r["AMOUNT"]),
      how: r["HOW"]?.trim() || null,
      from_account: r["FROM ACCOUNT"]?.trim() || null,
      source: r["SOURCE"]?.trim() || null,
    }))
    .filter((v) => v.funded_date && (v.stock_number || v.vin));
  return replaceAll("cfas_funded", values, rows.length, report);
}

export async function ingestCfasSettledCsv(csvText: string): Promise<CfasFeedResult> {
  await ensureCfasTables();
  const rows = rowsOf(csvText);
  const report = await carRegisterReport(rows, "PAID DATE", "settled");
  const values = rows
    .map((r) => ({
      stock_number: r["STOCK"]?.trim().toUpperCase() || null,
      vin: r["VIN"]?.trim().toUpperCase() || null,
      paid_date: dateOf(r["PAID DATE"]),
      amount: money(r["AMOUNT"]),
      how: r["HOW"]?.trim() || null,
      source: r["SOURCE"]?.trim() || null,
    }))
    .filter((v) => v.paid_date && (v.stock_number || v.vin));
  return replaceAll("cfas_settled", values, rows.length, report);
}

export async function ingestCfasCapitalCsv(csvText: string): Promise<CfasFeedResult> {
  await ensureCfasTables();
  const rows = rowsOf(csvText);
  const report: ReportLine[] = [];
  rows.forEach((r, i) => {
    const rowNumber = i + 2;
    if (!hasAnything(r)) return;
    const base = { rowNumber, vin: null, stock: null, bookValue: null };
    const date = cell(r, "DATE");
    const amount = cell(r, "AMOUNT");
    if (!date || !dateOf(r["DATE"])) {
      report.push({ ...base, kind: "skipped", column: "DATE", sheetValue: date, reason: date ? "Not a date the upload can read, so the line was not taken." : "No DATE: a capital line needs its date." });
      return;
    }
    if (!amount || !money(r["AMOUNT"])) {
      report.push({
        ...base,
        kind: "skipped",
        column: "AMOUNT",
        sheetValue: amount,
        reason: !amount ? "No AMOUNT: a capital line needs an amount." : money(r["AMOUNT"]) === 0 ? "The AMOUNT is 0, so there is nothing to count." : "Not an amount the upload can read, so the line was not taken.",
      });
    }
  });
  const values = rows
    .map((r) => ({
      capital_date: dateOf(r["DATE"]),
      amount: money(r["AMOUNT"]),
      account: r["ACCOUNT"]?.trim() || null,
      who: r["WHO"]?.trim() || null,
      note: r["NOTE"]?.trim() || null,
    }))
    .filter((v) => v.capital_date && v.amount);
  return replaceAll("cfas_capital", values, rows.length, report);
}
