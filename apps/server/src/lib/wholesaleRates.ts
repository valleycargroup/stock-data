import db from "./db";
import { getSetting, logSettingChange } from "./appSettings";
import { countsAs, loadBookConfig } from "./bookConfig";
import { loadBook } from "./rulesBook";
import { foldName } from "./nameFold";

// Wholesale (sales) commission from the apps (Michael 2026-12-15: "yes build it with the fleet command feed for now").
// The spreadsheet's BUYER / SELLER / BUYER COMM / SELLER COMM columns were the only source of these lines. Checked
// against production on 2026-12-15:
// - the SELLER is the buying dealership's rep in the Auction (the purchase order's representative, already in the
//   Auction copy): the same person on 1,977 of 2,036 sales;
// - the BUYER (who bought the car for us) is the Buyer on the car in Fleet Command (sent since 2026-12-15): the same
//   person on 579 of 585 cars; neither the CRM nor the Auction records it;
// - the amounts follow one rule on every line: the seller $100 flat (none when the buyer sold it himself or the owner
//   is the seller), the buyer 50% of (the car's gross - the seller's commission), negative on a loss.
//
// Settings > Book Rules (Payroll) "Wholesale commission lines from the apps" (off at first): when on, each car sold from
// the day it was turned on gets those lines, at the amounts in Settings > Book setup > Wholesale commission. Lines made
// here are marked (ws_rate_line) and worked out again on every pull while unpaid, since the gross moves as costs come
// in; a line typed or uploaded is never touched, and a car the spreadsheet has a row for is left to the spreadsheet.

export interface WsRates {
  sellerFlat: number;
  buyerPercent: number;
  changedBy: string | null;
  changedAt: string | null;
}
const STARTING = { sellerFlat: 100, buyerPercent: 50 };

let ensured: Promise<void> | null = null;
export function ensureWsRateTables(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await db.raw(`
        CREATE TABLE IF NOT EXISTS ws_commission_rate (
          id integer PRIMARY KEY CHECK (id = 1),
          seller_flat numeric(12,2) NOT NULL,
          buyer_percent numeric(6,2) NOT NULL,
          changed_by text,
          changed_at timestamptz
        );
        -- a commission line this rule made (worked out again while unpaid)
        CREATE TABLE IF NOT EXISTS ws_rate_line (
          commission_id uuid PRIMARY KEY REFERENCES vehicle_commission(id) ON DELETE CASCADE,
          made_at timestamptz NOT NULL DEFAULT now()
        );
        -- how the rule worked the line out, shown on the car page (2026-12-16)
        ALTER TABLE ws_rate_line ADD COLUMN IF NOT EXISTS why text;
        -- a car the spreadsheet's commission upload has a row for: left to the spreadsheet
        CREATE TABLE IF NOT EXISTS ws_rate_sheet_car (
          vehicle_id uuid PRIMARY KEY REFERENCES vehicle(id) ON DELETE CASCADE,
          seen_at timestamptz NOT NULL DEFAULT now()
        );
      `);
      await db("ws_commission_rate").insert({ id: 1, seller_flat: STARTING.sellerFlat, buyer_percent: STARTING.buyerPercent }).onConflict("id").ignore();
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

async function rates(): Promise<WsRates> {
  await ensureWsRateTables();
  const r = await db("ws_commission_rate").where({ id: 1 }).first();
  return { sellerFlat: Number(r.seller_flat), buyerPercent: Number(r.buyer_percent), changedBy: r.changed_by, changedAt: r.changed_at ? new Date(r.changed_at).toISOString() : null };
}

export async function setWsRates(input: { sellerFlat?: number; buyerPercent?: number }, by: string): Promise<number> {
  const now = await rates();
  let changed = 0;
  for (const [field, col, max] of [["sellerFlat", "seller_flat", 100000], ["buyerPercent", "buyer_percent", 100]] as const) {
    const v = input[field];
    if (v === undefined) continue;
    if (!Number.isFinite(v) || v < 0 || v > max) throw new Error(field === "buyerPercent" ? "The percent must be 0 to 100" : "The amount must be $0 or more");
    const val = Math.round(v * 100) / 100;
    if (val === now[field]) continue;
    await db("ws_commission_rate").where({ id: 1 }).update({ [col]: val, changed_by: by, changed_at: db.fn.now() });
    await logSettingChange(`ws_commission_rate:${col}`, now[field], val, by);
    changed += 1;
  }
  return changed;
}

/** The spreadsheet's commission upload had a row for these cars: the rule leaves them alone from now on. */
export async function markSheetCars(vehicleIds: string[]): Promise<void> {
  if (!vehicleIds.length) return;
  await ensureWsRateTables();
  for (let i = 0; i < vehicleIds.length; i += 500) {
    await db("ws_rate_sheet_car").insert(vehicleIds.slice(i, i + 500).map((vehicle_id) => ({ vehicle_id }))).onConflict("vehicle_id").ignore();
  }
  // a line the rule made on such a car becomes the spreadsheet's (the upload has just written over it)
  await db("ws_rate_line").whereIn("commission_id", db("vehicle_commission").whereIn("vehicle_id", vehicleIds).select("id")).del();
  // and a line typed in by hand (lib/wsEntry.ts) the upload wrote over is the spreadsheet's now too
  const typedTable = (await db.raw("select to_regclass('public.ws_commission_entry') as t")).rows[0]?.t;
  if (typedTable) await db("ws_commission_entry").whereIn("commission_id", db("vehicle_commission").whereIn("vehicle_id", vehicleIds).select("id")).del();
}

async function onSince(): Promise<string | null> {
  if (!(await getSetting("wsAutoCommission"))) return null;
  const row = await db("app_setting").where({ key: "ws_auto_commission" }).first("changed_at").catch(() => null);
  return row?.changed_at ? new Date(row.changed_at).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
}

const isOwner = (name: string) => name.toUpperCase().includes("DARREN");
const cents = (n: number) => Math.round(n * 100) / 100;

export interface WsPlan {
  seller: { person: string; amount: number; why: string } | null;
  buyer: { person: string; amount: number; why: string } | null;
}

/** The two lines one sold car gets (the seller's first: the buyer's half is worked out after it). */
export function planWholesale(p: { sellerRep: string | null; buyerRep: string | null; gross: number | null; wholesale: boolean }, r: { sellerFlat: number; buyerPercent: number }): WsPlan {
  const seller = p.sellerRep ? foldName(p.sellerRep) : null;
  const buyer = p.buyerRep ? foldName(p.buyerRep) : null;
  let sellerLine: WsPlan["seller"] = null;
  if (seller && !isOwner(seller) && seller !== buyer && r.sellerFlat > 0) sellerLine = { person: seller, amount: r.sellerFlat, why: `$${r.sellerFlat} flat to the seller (the rep on the Auction purchase order)` };
  let buyerLine: WsPlan["buyer"] = null;
  if (p.wholesale && buyer && !isOwner(buyer) && p.gross !== null) {
    const amount = cents(((p.gross - (sellerLine?.amount ?? 0)) * r.buyerPercent) / 100);
    if (amount !== 0) buyerLine = { person: buyer, amount, why: `${r.buyerPercent}% of (gross $${p.gross.toFixed(2)} - seller $${(sellerLine?.amount ?? 0).toFixed(2)})` };
  }
  return { seller: sellerLine, buyer: buyerLine };
}

export interface WsMissing {
  vehicleId: string;
  vin: string;
  stock: string;
  saleDate: string | null;
  missing: string[];
}

interface CarPeople {
  sellerRep: string | null;
  buyerRep: string | null;
}

async function peopleByBase(): Promise<Map<string, CarPeople>> {
  const out = new Map<string, CarPeople>();
  const has = async (t: string, c: string) => (await db.raw("select 1 from information_schema.columns where table_name = ? and column_name = ?", [t, c])).rows.length > 0;
  if (await has("auction_sale", "representative")) {
    // the latest purchase order that stands
    const rows: { base_vin: string; representative: string | null }[] = (
      await db.raw(`select distinct on (base_vin) base_vin, representative from auction_sale
        where base_vin is not null and sale_stands order by base_vin, po_created_at desc nulls last`)
    ).rows;
    for (const r of rows) out.set(r.base_vin, { sellerRep: r.representative?.trim() || null, buyerRep: null });
  }
  if (await has("fleet_command_vehicle", "buyer")) {
    const rows: { base_vin: string; buyer: string | null }[] = (
      await db.raw(`select distinct on (base_vin) base_vin, buyer from fleet_command_vehicle where base_vin is not null order by base_vin, fc_updated_at desc nulls last`)
    ).rows;
    for (const r of rows) {
      const e = out.get(r.base_vin) ?? { sellerRep: null, buyerRep: null };
      e.buyerRep = r.buyer?.trim() || null;
      out.set(r.base_vin, e);
    }
  }
  return out;
}

/**
 * After an Auction or Fleet Command pull: the wholesale buyer and seller lines for cars sold since the rule was turned
 * on. Returns how many lines it added or changed, and the cars it could not do (no seller rep, no Fleet Command buyer).
 */
export async function applyWholesaleCommissions(): Promise<{ written: number; missing: WsMissing[] }> {
  await ensureWsRateTables();
  const since = await onSince();
  if (!since) return { written: 0, missing: [] };
  const r = await rates();
  const cfg = await loadBookConfig();
  const people = await peopleByBase();
  const sheetCars = new Set<string>((await db("ws_rate_sheet_car").pluck("vehicle_id")) as string[]);
  const book = (await loadBook()).filter((v) => v.sold && v.saleDate && v.saleDate >= since && !sheetCars.has(v.id));
  if (!book.length) return { written: 0, missing: [] };
  const lines: { id: string; vehicle_id: string; commission_type: string; staff_id: string; amount: string; paid_at: string | null; payment_id: string | null; ours: string | null }[] = await db("vehicle_commission as c")
    .leftJoin("ws_rate_line as w", "w.commission_id", "c.id")
    .whereIn("c.vehicle_id", book.map((v) => v.id))
    .whereIn("c.commission_type", ["wholesale_buyer", "wholesale_seller"])
    .select("c.id", "c.vehicle_id", "c.commission_type", "c.staff_id", "c.amount", "c.paid_at", "c.payment_id", "w.commission_id as ours");
  const byCar = new Map<string, typeof lines>();
  for (const l of lines) byCar.set(l.vehicle_id, [...(byCar.get(l.vehicle_id) ?? []), l]);

  let written = 0;
  const missing: WsMissing[] = [];
  await db.transaction(async (trx) => {
    for (const v of book) {
      const who = people.get(v.base) ?? { sellerRep: null, buyerRep: null };
      const wholesale = countsAs(cfg, v.channel) === "wholesale";
      const have = byCar.get(v.id) ?? [];
      const existing = (type: string) => have.find((l) => l.commission_type === type);
      // a typed or uploaded seller line counts as the seller's commission for the buyer's half
      const sellerTyped = existing("wholesale_seller");
      const plan = planWholesale({ sellerRep: who.sellerRep, buyerRep: who.buyerRep, gross: v.gross, wholesale }, r);
      if (sellerTyped && !sellerTyped.ours && plan.buyer && v.gross !== null) {
        plan.buyer.amount = cents(((v.gross - Number(sellerTyped.amount)) * r.buyerPercent) / 100);
        plan.buyer.why = `${r.buyerPercent}% of (gross $${v.gross.toFixed(2)} - seller $${Number(sellerTyped.amount).toFixed(2)})`;
      }
      const gaps: string[] = [];
      for (const [type, want] of [["wholesale_seller", plan.seller], ["wholesale_buyer", plan.buyer]] as const) {
        const line = existing(type);
        if (line && !line.ours) continue; // typed or uploaded: never touched
        if (line && (line.paid_at || line.payment_id)) continue; // paid: kept as paid
        if (!want) {
          if (line) {
            await trx("vehicle_commission").where({ id: line.id }).del();
            written += 1;
          }
          if (type === "wholesale_seller" && !who.sellerRep) gaps.push("no seller rep from the Auction");
          if (type === "wholesale_buyer" && wholesale && !who.buyerRep) gaps.push("no buyer in Fleet Command");
          continue;
        }
        if (line) {
          // keep the working up to date even when the amount has not moved
          await trx("ws_rate_line").where({ commission_id: line.id }).whereRaw("why is distinct from ?", [want.why]).update({ why: want.why });
          if (line.staff_id === want.person && Number(line.amount) === want.amount) continue;
          await trx("vehicle_commission").where({ id: line.id }).update({ staff_id: want.person, amount: want.amount });
        } else {
          const [made] = await trx("vehicle_commission")
            .insert({ vehicle_id: v.id, payment_id: null, commission_type: type, staff_id: want.person, amount: want.amount, eligible_at: null, paid_at: null })
            .returning(["id"]);
          await trx("ws_rate_line").insert({ commission_id: made.id, why: want.why });
        }
        written += 1;
      }
      if (gaps.length) missing.push({ vehicleId: v.id, vin: v.vin, stock: v.stock, saleDate: v.saleDate, missing: gaps });
    }
  });
  return { written, missing };
}

/** Settings > Book setup > Wholesale commission */
export async function wsRatesView() {
  const r = await rates();
  const on = await onSince();
  // the cars it cannot do yet (worked out without writing anything)
  let missing: WsMissing[] = [];
  if (on) {
    const cfg = await loadBookConfig();
    const people = await peopleByBase();
    const sheetCars = new Set<string>((await db("ws_rate_sheet_car").pluck("vehicle_id")) as string[]);
    const book = (await loadBook()).filter((v) => v.sold && v.saleDate && v.saleDate >= on && !sheetCars.has(v.id));
    for (const v of book) {
      const who = people.get(v.base);
      const gaps: string[] = [];
      if (!v.seller && !who?.sellerRep) gaps.push("no seller rep from the Auction");
      if (countsAs(cfg, v.channel) === "wholesale" && !v.buyer && !who?.buyerRep) gaps.push("no buyer in Fleet Command");
      if (gaps.length) missing.push({ vehicleId: v.id, vin: v.vin, stock: v.stock, saleDate: v.saleDate, missing: gaps });
    }
    missing = missing.sort((a, b) => (b.saleDate ?? "").localeCompare(a.saleDate ?? ""));
  }
  return { ...r, starting: STARTING, on: !!on, since: on, missing: missing.slice(0, 100), missingCount: missing.length };
}
