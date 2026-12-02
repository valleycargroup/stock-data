import { parse } from "csv-parse/sync";
import db from "./db";
import { ensureD2dBookColumns } from "./d2dBook";
import { fromAppRow } from "./sheetExports";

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
}

export async function ingestD2dCsv(csvText: string): Promise<D2dIngestResult> {
  const rows: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });
  // a deal exported from Stock Data that came from the Auction (SOURCE column) stays the Auction's: skipped
  const withVin = rows.filter((r) => (r["VIN"] || "").trim() && !fromAppRow(r));
  await ensureD2dBookColumns();

  let inserted = 0;
  let updated = 0;

  for (const row of withVin) {
    const vin = row["VIN"].trim();
    const enterDate = dateOf(row["ENTER DATE"]);
    const existing = await db("d2d_deal").where({ vin }).first();

    if (existing && existing.enter_date && enterDate && enterDate < existing.enter_date.toISOString().slice(0, 10)) {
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

  return { rawRows: rows.length, withVin: withVin.length, inserted, updated };
}
