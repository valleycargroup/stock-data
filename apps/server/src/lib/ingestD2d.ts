import { parseSheet } from "./csvSheet";
import db from "./db";
import { ensureD2dBookColumns } from "./d2dBook";
import { fromAppRow } from "./sheetExports";
import type { ReportLine } from "./importReport";

// Real ingestion path for the AUCTION feed (D2D's own book - "the
// dealer-to-dealer book" per the 17 Sept handoff's feed table), replacing
// scripts/import-d2d.js's manual, insert-only run.
//
// scripts/import-d2d.js always INSERTs - fine for a true one-off against an
// empty table, but re-running a real upload endpoint against the same file
// (or a refreshed export) would create duplicate deals. This upserts by VIN
// instead, matching the same "most-current-row-wins" rule already used for
// the main book (lib/ingestStockData.ts) - if a deal for that VIN already
// exists, this only replaces it when the new row's ENTER DATE is at least
// as recent, so an older/incomplete re-upload can't clobber a newer one.
//
// The real file (4,997 raw AUCTION rows as of the 17 Sept export) is almost
// entirely blank VINs - only 20 rows actually name a vehicle, matching the
// 20 deals already in d2d_deal. Confirmed by inspection before writing
// this, not assumed.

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

export interface D2dIngestResult {
  rawRows: number;
  withVin: number;
  inserted: number;
  updated: number;
  // what the upload did not take, and why (lib/importReport.ts)
  report: ReportLine[];
}

const D2D_DATE_COLUMNS = ["ENTER DATE", "SALE DATE", "BUYER COMM PD", "SELLER COMM PD", "SALE PAID DATE", "KICKED"];
const D2D_MONEY_COLUMNS = ["VEHICLE PRICE", "SALE FEE", "BUY FEE", "GROSS", "NET", "GOODWILL", "CHARGED TRANS", "IN TRANS", "OUT TRANS", "TRANS PROFIT", "BUYER COMM", "SELLER COMM"];
// a blank-VIN row is reported only when it names a deal (the sheet carries thousands of empty formula rows)
const D2D_DEAL_COLUMNS = ["STOCK #", "YEAR", "MAKE", "MODEL", "SOLD TO", "VEHICLE PRICE", "SALE DATE"];

export async function ingestD2dCsv(csvText: string): Promise<D2dIngestResult> {
  const rows: Record<string, string>[] = parseSheet(csvText, { columns: true });
  // a deal exported from Stock Data that came from the Auction (SOURCE column) stays the Auction's: skipped
  const withVin = rows.filter((r) => (r["VIN"] || "").trim() && !fromAppRow(r));
  const report: ReportLine[] = [];
  const cell = (row: Record<string, string>, col: string) => (row[col] ?? "").trim() || null;
  const rowNumberOf = new Map<Record<string, string>, number>();
  rows.forEach((r, i) => {
    const rowNumber = i + 2; // the header is row 1
    rowNumberOf.set(r, rowNumber);
    if (!cell(r, "VIN")) {
      const named = D2D_DEAL_COLUMNS.find((c) => cell(r, c));
      if (named) report.push({ kind: "skipped", rowNumber, vin: null, stock: cell(r, "STOCK #"), column: "VIN", sheetValue: null, bookValue: null, reason: "No VIN: a deal is matched by VIN, so this row was not loaded." });
    } else if (fromAppRow(r)) {
      report.push({ kind: "kept", rowNumber, vin: cell(r, "VIN"), stock: cell(r, "STOCK #"), column: "SOURCE", sheetValue: cell(r, "SOURCE"), bookValue: null, reason: "A deal that came from the Auction (exported back in the sheet): it stays the Auction's, so the sheet's copy was not loaded." });
    }
  });
  await ensureD2dBookColumns();

  let inserted = 0;
  let updated = 0;

  for (const row of withVin) {
    const vin = row["VIN"].trim();
    const enterDate = dateOf(row["ENTER DATE"]);
    const existing = await db("d2d_deal").where({ vin }).first();
    const line = { rowNumber: rowNumberOf.get(row) ?? null, vin, stock: cell(row, "STOCK #") };
    for (const col of D2D_DATE_COLUMNS) {
      if (cell(row, col) && !dateOf(row[col])) report.push({ ...line, kind: "unreadable", column: col, sheetValue: cell(row, col), bookValue: null, reason: "Not a date the upload can read, so it was taken as blank." });
    }
    for (const col of D2D_MONEY_COLUMNS) {
      if (cell(row, col) && money(row[col]) === null) report.push({ ...line, kind: "unreadable", column: col, sheetValue: cell(row, col), bookValue: null, reason: "Not an amount the upload can read, so it was taken as blank." });
    }

    if (existing && existing.enter_date && enterDate && enterDate < existing.enter_date.toISOString().slice(0, 10)) {
      const have = existing.enter_date.toISOString().slice(0, 10);
      report.push({ ...line, kind: "kept", column: "ENTER DATE", sheetValue: enterDate, bookValue: have, reason: `Stock Data already has a newer deal for this VIN (ENTER DATE ${have}), so this older row did not replace it.` });
      continue;
    }

    const values = {
      vin,
      stock_number: row["STOCK #"]?.trim() || null,
      enter_date: enterDate,
      sale_date: dateOf(row["SALE DATE"]),
      seller: row["SELLER"]?.trim() || null,
      sold_to: row["SOLD TO"]?.trim() || null,
      vehicle_price: money(row["VEHICLE PRICE"]),
      sale_fee: money(row["SALE FEE"]),
      buy_fee: money(row["BUY FEE"]),
      gross: money(row["GROSS"]),
      net: money(row["NET"]),
      goodwill: money(row["GOODWILL"]),
      // the rest of Darren's AUCTION columns his D2D tab works from (lib/d2dBook.ts, rebuilt 2026-11-10)
      from_dealer: row["FROM"]?.trim() || null,
      buyer_rep: row["BUYER"]?.trim() || null,
      seller_rep: row["SELLER"]?.trim() || null,
      year: row["YEAR"]?.trim() || null,
      make: row["MAKE"]?.trim() || null,
      model: row["MODEL"]?.trim() || null,
      charged_trans: money(row["CHARGED TRANS"]),
      in_trans: money(row["IN TRANS"]),
      out_trans: money(row["OUT TRANS"]),
      trans_profit: money(row["TRANS PROFIT"]),
      buyer_comm: money(row["BUYER COMM"]),
      seller_comm: money(row["SELLER COMM"]),
      buyer_comm_paid_at: dateOf(row["BUYER COMM PD"]),
      seller_comm_paid_at: dateOf(row["SELLER COMM PD"]),
      sale_paid_at: dateOf(row["SALE PAID DATE"]),
      kicked_at: dateOf(row["KICKED"]),
    };

    if (existing) {
      // the sheet wins: the Auction feed no longer owns any field of this deal (lib/auctionD2d.ts)
      await db("d2d_deal").where({ id: existing.id }).update({ ...values, auction_fields: [] });
      updated += 1;
    } else {
      await db("d2d_deal").insert(values);
      inserted += 1;
    }
  }

  return { rawRows: rows.length, withVin: withVin.length, inserted, updated, report };
}
