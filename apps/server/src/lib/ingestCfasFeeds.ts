import { parse } from "csv-parse/sync";
import db from "./db";
import { ensureCfasTables } from "./schema";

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
// value keyed in the book.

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
  const raw: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });
  return raw.map((row) => {
    const out: Record<string, string> = {};
    for (const key of Object.keys(row)) out[key.trim().toUpperCase()] = row[key];
    return out;
  });
}

export interface CfasFeedResult {
  rawRows: number;
  // Rows with a date and something to match or count; the rest are skipped.
  loaded: number;
  replaced: number;
}

async function replaceAll(table: string, values: Record<string, unknown>[], rawRows: number): Promise<CfasFeedResult> {
  let replaced = 0;
  await db.transaction(async (trx) => {
    replaced = await trx(table).del();
    if (values.length) await trx(table).insert(values);
  });
  return { rawRows, loaded: values.length, replaced };
}

export async function ingestCfasFundedCsv(csvText: string): Promise<CfasFeedResult> {
  await ensureCfasTables();
  const rows = rowsOf(csvText);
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
  return replaceAll("cfas_funded", values, rows.length);
}

export async function ingestCfasSettledCsv(csvText: string): Promise<CfasFeedResult> {
  await ensureCfasTables();
  const rows = rowsOf(csvText);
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
  return replaceAll("cfas_settled", values, rows.length);
}

export async function ingestCfasCapitalCsv(csvText: string): Promise<CfasFeedResult> {
  await ensureCfasTables();
  const rows = rowsOf(csvText);
  const values = rows
    .map((r) => ({
      capital_date: dateOf(r["DATE"]),
      amount: money(r["AMOUNT"]),
      account: r["ACCOUNT"]?.trim() || null,
      who: r["WHO"]?.trim() || null,
      note: r["NOTE"]?.trim() || null,
    }))
    .filter((v) => v.capital_date && v.amount);
  return replaceAll("cfas_capital", values, rows.length);
}
