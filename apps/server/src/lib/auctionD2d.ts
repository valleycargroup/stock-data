import type { Knex } from "knex";
import db from "./db";
import { ensureD2dDealTable } from "./schema";
import { getSetting } from "./appSettings";

// D2D (dealer to dealer) sales from the Auction into the D2D book (VB-811). Another dealer's car sold
// through our Auction is not our stock, so it never goes into `vehicle`; it is a d2d_deal.
//
// Which sales: not our own stock, the sale still stands, the purchase order is completed.
// What is written: VIN, stock #, sale date (PO date), seller, sold to, vehicle price (final price) and
// buy fee. The SALE FEE, GOODWILL, GROSS and NET are not: the seller's fee is not on the Auction's
// purchase order, and the D2D gross / net rules have not been checked against the Auction yet. Those
// stay for the D2D admin to enter, as before.
//
// Same rule as the other feeds: a blank is filled, a value the Auction set before is kept up to date,
// a value from the sheet or typed by hand is never overwritten (d2d_deal.auction_fields lists the
// fields the Auction owns on each deal; the sheet upload and a hand edit take fields out of it).
// A sale undone in the Auction is counted, never deleted. Settings > "D2D sales from the Auction".

const FIELDS = ["stock_number", "sale_date", "seller", "sold_to", "vehicle_price", "buy_fee"] as const;
type Field = (typeof FIELDS)[number];

export interface D2dWriteResult {
  skipped: string | null;
  sales: number;
  added: number;
  fieldsWritten: number;
  keptFromSheetOrHand: number;
  undone: number;
}

let columnsEnsured = false;
export async function ensureD2dAuctionColumns() {
  if (columnsEnsured) return;
  await ensureD2dDealTable();
  await db.raw(`
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS auction_po_id text;
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS auction_fields text[] NOT NULL DEFAULT '{}';
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS created_by text;
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS updated_at timestamptz;
  `);
  columnsEnsured = true;
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === null || a === undefined || a === "") return b === null || b === undefined || b === "";
  if (a instanceof Date) a = a.toISOString().slice(0, 10);
  if (b instanceof Date) b = b.toISOString().slice(0, 10);
  const na = Number(a), nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== "" && String(b).trim() !== "") return na === nb;
  return String(a).slice(0, 10) === String(b).slice(0, 10) || String(a).trim().toUpperCase() === String(b ?? "").trim().toUpperCase();
};
const blank = (v: unknown) => v === null || v === undefined || v === "";

export async function writeD2dSales(trx: Knex.Transaction): Promise<Omit<D2dWriteResult, "skipped">> {
  const sales = await trx("auction_sale")
    .where({ own_stock: false })
    .select("purchase_order_id", "vin", "stock_number", "po_status", "sale_stands", "seller_dealership", "buyer_dealership", "final_price", "buy_fee", trx.raw("to_char(po_date, 'YYYY-MM-DD') as po_date"));
  const out = { sales: 0, added: 0, fieldsWritten: 0, keptFromSheetOrHand: 0, undone: 0 };

  for (const sale of sales) {
    const existing = await trx("d2d_deal").whereRaw("upper(trim(vin)) = ?", [sale.vin]).orderBy("created_at", "desc").first();
    if (!sale.sale_stands || sale.po_status !== "completed") {
      if (existing && existing.auction_po_id === sale.purchase_order_id && !sale.sale_stands) out.undone += 1;
      continue;
    }
    out.sales += 1;
    const want: Record<Field, unknown> = {
      stock_number: sale.stock_number || null,
      sale_date: sale.po_date || null,
      seller: sale.seller_dealership || null,
      sold_to: sale.buyer_dealership || null,
      vehicle_price: sale.final_price,
      buy_fee: sale.buy_fee,
    };
    if (!existing) {
      const set = FIELDS.filter((f) => !blank(want[f]));
      await trx("d2d_deal").insert({ vin: sale.vin, ...want, auction_po_id: sale.purchase_order_id, auction_fields: set, created_by: "auction feed", updated_at: trx.fn.now() });
      out.added += 1;
      out.fieldsWritten += set.length;
      continue;
    }
    const owned = new Set<string>(existing.auction_fields || []);
    const update: Record<string, unknown> = {};
    for (const f of FIELDS) {
      if (blank(want[f]) || same(existing[f], want[f])) continue;
      if (blank(existing[f]) || owned.has(f)) {
        update[f] = want[f];
        owned.add(f);
      } else {
        out.keptFromSheetOrHand += 1;
      }
    }
    if (Object.keys(update).length || existing.auction_po_id !== sale.purchase_order_id) {
      await trx("d2d_deal").where({ id: existing.id }).update({ ...update, auction_po_id: sale.purchase_order_id, auction_fields: Array.from(owned), updated_at: trx.fn.now() });
      out.fieldsWritten += Object.keys(update).length;
    }
  }
  return out;
}

export async function pullD2dFromAuctionCopy(): Promise<D2dWriteResult> {
  const empty = { sales: 0, added: 0, fieldsWritten: 0, keptFromSheetOrHand: 0, undone: 0 };
  if (!(await getSetting("auctionD2d"))) return { skipped: "turned off in Settings", ...empty };
  await ensureD2dAuctionColumns();
  const written = await db.transaction((trx) => writeD2dSales(trx));
  return { skipped: null, ...written };
}
