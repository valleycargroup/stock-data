import type { Knex } from "knex";
import db from "./db";
import { ensureBookExtras } from "./bookExtras";
import { ensureRepColumns } from "./reps";
import { ensureAuctionFeedTables } from "./schema";
import { recordChanges, sameValue, type Change } from "./vehicleChanges";
import { baseVin } from "./vin";

// A CAR SOLD AGAIN (2026-12-31). A car a dealer sent back keeps its first sale in the book until a new PO replaces it
// (Settings > Book Rules "The Auction's PO"). The PO sets the price, date, fee and dealer, but the car's delivered date and
// dealer paid date were the FIRST sale's: left there, the new sale's commission counted as delivered and paid at once.
//
//   - A KICK (the first dealer had not paid, or Fleet Command says kick): the new sale is written on the same row, and the
//     delivered / dealer paid dates that belong to the first sale are cleared (History has them, with the reason). The
//     spreadsheet, the DELIVERED sheet, Fleet Command and QuickBooks can't put those old dates back; new ones go in normally.
//   - A BUYBACK (the first dealer had paid and the car was delivered, or Fleet Command says buyback): the first sale really
//     happened and stays as it is. The new sale waits ("held") for the car's BB record, and goes on that.
//   - NO KICK ON RECORD, another dealer: written, dates left alone, listed for a person. If the kick arrives later (Fleet
//     Command is pulled after the Auction, or the sheet's KICKED is filled in) the rules above apply then.
//   A PO done again for the same sale (a corrected price) has no kick between the two dates, so nothing is cleared.
//
// The seller can't be known from the PO alone, so each car sold again is listed on the Auction page until someone checks
// it. An override is never touched, nor a date a person typed after the car was sold again.

const EARLY_DAYS = 3; // a delivery can be marked a few days before the PO's date (lib/fleetCommandFeed.ts)
const DATES = ["delivered_at", "dealer_paid_at"] as const;
export type SaleDateField = (typeof DATES)[number];
export const isSaleDateField = (f: string): f is SaleDateField => (DATES as readonly string[]).includes(f);

let ensured: Promise<void> | null = null;
export function ensureCarResaleTable(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await ensureAuctionFeedTables(); // vehicle, the sale copies and vehicle_change
      await ensureRepColumns(); // kicked_at, seller_rep
      await ensureBookExtras(); // delivered_no_date
      await db.raw(`
        CREATE TABLE IF NOT EXISTS car_resale (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          vehicle_id uuid NOT NULL REFERENCES vehicle(id) ON DELETE CASCADE,
          state text NOT NULL,                 -- held | written | closed
          kind text,                           -- kick | buyback | null: no kick on record
          old_sale jsonb NOT NULL,             -- the first sale as the book had it
          new_sale_date date NOT NULL,
          new_sold_to text,
          kick_date date,
          dealer_differs boolean NOT NULL DEFAULT false,
          cleared jsonb,                       -- the dates taken off
          cleared_at timestamptz,
          kick_decided_by text,                -- a person said a held car was a kick
          checked_by text,
          checked_at timestamptz,
          detected_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_car_resale_vehicle ON car_resale(vehicle_id);
      `);
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

interface OldSale {
  sale_price: string | null;
  sale_date: string | null;
  buy_fee: string | null;
  sold_to: string | null;
  delivered_at: string | null;
  dealer_paid_at: string | null;
  seller_rep: string | null;
}
interface Kick {
  type?: string | null;
  kickedDate?: string | null;
  wasDelivered?: boolean | null;
}
interface ResaleRow {
  id: string;
  vehicle_id: string;
  state: string;
  kind: string | null;
  old_sale: OldSale;
  new_sale_date: string;
  new_sold_to: string | null;
  kick_date: string | null;
  dealer_differs: boolean;
  cleared_at: unknown;
  kick_decided_by: string | null;
  detected_at: Date;
}

const daysBefore = (iso: string, days: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};
/** Does this date belong to the sale before the kick, not to the new one? */
const beforeResale = (date: string, kickDate: string | null, newSaleDate: string): boolean =>
  (!!kickDate && date <= kickDate) || date < daysBefore(newSaleDate, EARLY_DAYS);

const words = (name: string | null): string => String(name ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
// The sheet's short names and the Auction's full ones are often the same dealer, so only names that don't start alike differ.
const namesDiffer = (a: string | null, b: string | null): boolean => {
  const x = words(a);
  const y = words(b);
  if (!x || !y || x.includes(y) || y.includes(x)) return false;
  return x.split(" ")[0] !== y.split(" ")[0];
};

const SELECT_DATES = ["sale_date", "delivered_at", "dealer_paid_at", "kicked_at"] as const;
async function carNow(q: Knex | Knex.Transaction, id: string) {
  return q("vehicle")
    .where({ id })
    .first("id", "vin", "sale_price", "buy_fee", "sold_to", "seller_rep", "delivered_no_date", ...SELECT_DATES.map((f) => q.raw(`to_char(${f}, 'YYYY-MM-DD') as ${f}`)));
}

// The kick between the two sales: Fleet Command's (it says kick or buyback), else the sheet's KICKED date.
async function kickBetween(q: Knex | Knex.Transaction, vin: string, sheetKicked: string | null, from: string | null, to: string): Promise<Kick | null> {
  const inside = (d: string | null | undefined): d is string => !!d && d <= to && (!from || d >= from);
  const fc: { kicks: Kick[] | null }[] = await q("fleet_command_vehicle").where({ base_vin: baseVin(vin) }).select("kicks");
  const kicks = fc.flatMap((r) => (Array.isArray(r.kicks) ? r.kicks : [])).filter((k) => inside(k.kickedDate));
  kicks.sort((a, b) => String(a.kickedDate).localeCompare(String(b.kickedDate)));
  if (kicks.length) return kicks[kicks.length - 1];
  return inside(sheetKicked) ? { kickedDate: sheetKicked } : null;
}

// The same rule as the Fleet Command page (lib/fleetCommandFeed.ts): what Fleet Command says, else paid AND delivered = buyback.
function kindOf(kick: Kick, old: OldSale, newSaleDate: string): "kick" | "buyback" {
  if (kick.type === "kick" || kick.type === "buyback") return kick.type;
  const firsts = (d: string | null) => !!d && beforeResale(d, kick.kickedDate ?? null, newSaleDate);
  const delivered = typeof kick.wasDelivered === "boolean" ? kick.wasDelivered : firsts(old.delivered_at);
  return delivered && firsts(old.dealer_paid_at) ? "buyback" : "kick";
}

const parse = (r: ResaleRow): ResaleRow => ({ ...r, old_sale: typeof r.old_sale === "string" ? JSON.parse(r.old_sale) : r.old_sale });
const rowsOf = async (q: Knex | Knex.Transaction, where: (b: Knex.QueryBuilder) => void): Promise<ResaleRow[]> =>
  (await q("car_resale").where(where).orderBy("detected_at").select("*", q.raw("to_char(new_sale_date, 'YYYY-MM-DD') as new_sale_date"), q.raw("to_char(kick_date, 'YYYY-MM-DD') as kick_date"))).map(parse);

/**
 * Called by the Auction feed when a PO is about to replace a car's sale date with a later one. "hold": the car was bought
 * back, so the sale waits for its BB record and nothing is written. Otherwise the sale is written, and settleResales
 * clears the first sale's dates.
 */
export async function noteResale(trx: Knex.Transaction, vehicleId: string, next: { sale_date: string; sold_to: string | null }): Promise<"write" | "hold"> {
  const car = await carNow(trx, vehicleId);
  // nothing of an earlier sale on the car: a first sale
  if (!car || (!car.sale_date && !car.delivered_at && !car.dealer_paid_at && !car.delivered_no_date)) return "write";
  const old: OldSale = { sale_price: car.sale_price, sale_date: car.sale_date, buy_fee: car.buy_fee, sold_to: car.sold_to, delivered_at: car.delivered_at, dealer_paid_at: car.dealer_paid_at, seller_rep: car.seller_rep };
  const kick = await kickBetween(trx, car.vin, car.kicked_at, car.sale_date, next.sale_date);
  // the same new sale with its date corrected (a PO done again): the record follows it, so a kick heard of later still counts
  if (car.sale_date && !kick && !namesDiffer(car.sold_to, next.sold_to)) {
    const same = (await rowsOf(trx, (b) => void b.where({ vehicle_id: vehicleId, state: "written", new_sale_date: car.sale_date }))).pop();
    if (same) {
      await trx("car_resale").where({ id: same.id }).update({ new_sale_date: next.sale_date, new_sold_to: next.sold_to });
      return "write";
    }
  }
  if (car.sale_date && next.sale_date <= car.sale_date) return "write";
  if (!car.sale_date && !kick) return "write"; // no sale to replace and no kick: dates typed ahead of the sale
  const [held] = await rowsOf(trx, (b) => void b.where({ vehicle_id: vehicleId, state: "held" }));
  const kind = !kick ? null : held?.kick_decided_by ? "kick" : kindOf(kick, old, next.sale_date);
  const state = kind === "buyback" ? "held" : "written";
  const record = {
    state,
    kind,
    old_sale: JSON.stringify(old),
    new_sale_date: next.sale_date,
    new_sold_to: next.sold_to,
    kick_date: kick?.kickedDate ?? null,
    dealer_differs: namesDiffer(old.sold_to, next.sold_to),
  };
  if (held) await trx("car_resale").where({ id: held.id }).update(record);
  else await trx("car_resale").insert({ ...record, vehicle_id: vehicleId });
  return state === "held" ? "hold" : "write";
}

/** Held sales the Auction feed no longer has to hold (the BB record now exists, or the new sale was undone). */
export async function closeHeldExcept(trx: Knex.Transaction, stillHeld: string[]): Promise<void> {
  await trx("car_resale").where({ state: "held" }).whereNotIn("vehicle_id", stillHeld).update({ state: "closed" });
}

/** Clears the first sale's dates off cars sold again after a kick. Safe to run after every pull and upload: each car once. */
export async function settleResales(trx: Knex.Transaction, by: string, runId: string | null = null): Promise<number> {
  const open = await rowsOf(trx, (b) => void b.where({ state: "written" }).whereNull("cleared_at"));
  let cars = 0;
  for (const r of open) {
    const car = await carNow(trx, r.vehicle_id);
    // sold again since (a later record has it), or the date was changed by a person: no longer this resale
    if (!car || car.sale_date !== r.new_sale_date) continue;
    let kind = r.kind;
    let kickDate = r.kick_date;
    if (!kind) {
      const kick = await kickBetween(trx, car.vin, car.kicked_at, r.old_sale.sale_date, r.new_sale_date);
      if (!kick) continue;
      kind = kindOf(kick, r.old_sale, r.new_sale_date);
      kickDate = kick.kickedDate ?? null;
    }
    const owners = new Map<string, { source: string; set_at: Date }>(
      (await trx("vehicle_field_source").where({ vehicle_id: r.vehicle_id }).select("field", "source", "set_at")).map((o) => [o.field, o]),
    );
    const changes: Change[] = [];
    const update: Record<string, unknown> = {};
    const set = (field: string, to: unknown, reason: string) => {
      update[field] = to;
      changes.push({ vehicleId: r.vehicle_id, field, oldValue: (car as Record<string, unknown>)[field], newValue: to, source: "auction", by, runId, reason });
    };

    if (kind === "buyback") {
      // learned after the new sale was written: the first sale goes back, and the new one waits for the BB record
      for (const f of ["sale_price", "sale_date", "buy_fee", "sold_to"] as const) {
        if (r.old_sale[f] !== null && owners.get(f)?.source === "auction" && !sameValue(car[f], r.old_sale[f])) set(f, r.old_sale[f], "Bought back: the first sale stays on this record and the new one goes on the car's BB record");
      }
      await trx("car_resale").where({ id: r.id }).update({ state: "held", kind, kick_date: kickDate });
    } else {
      const reason = `Belonged to the sale of ${r.old_sale.sale_date ?? "before"}${r.old_sale.sold_to ? ` to ${r.old_sale.sold_to}` : ""}; the car came back and was sold again ${r.new_sale_date}`;
      const cleared: Record<string, string> = {};
      for (const f of DATES) {
        const value: string | null = car[f];
        const o = owners.get(f);
        if (!value || !beforeResale(value, kickDate, r.new_sale_date) || o?.source === "override") continue;
        if (o?.source === "hand" && new Date(o.set_at) > new Date(r.detected_at)) continue;
        set(f, null, reason);
        cleared[f] = value;
      }
      if (car.delivered_no_date) {
        set("delivered_no_date", false, reason);
        update.delivered_no_date_note = null;
      }
      await trx("car_resale").where({ id: r.id }).update({ kind, kick_date: kickDate, cleared: JSON.stringify(cleared), cleared_at: trx.fn.now() });
    }
    if (changes.length) {
      await trx("vehicle").where({ id: r.vehicle_id }).update({ ...update, updated_at: trx.fn.now() });
      await recordChanges(trx, changes);
      cars += 1;
    }
  }
  return cars;
}

export interface EarlierSales {
  /** true: this date is from before the car came back, so it must not go on the new sale. null = "delivered, no date". */
  isEarlier(vehicleId: string, date: string | null): boolean;
  /** the car's new sale is waiting for its BB record */
  isHeld(vehicleId: string): boolean;
}
/** For everything that writes a delivered or paid date (the sheets, Fleet Command, QuickBooks). */
export async function earlierSales(q: Knex | Knex.Transaction = db): Promise<EarlierSales> {
  await ensureCarResaleTable();
  const rows = await rowsOf(q, (b) => void b.where({ state: "held" }).orWhere((c) => void c.where({ state: "written" }).whereNotNull("cleared_at")));
  const held = new Set(rows.filter((r) => r.state === "held").map((r) => r.vehicle_id));
  const last = new Map(rows.filter((r) => r.state === "written").map((r) => [r.vehicle_id, r]));
  return {
    isEarlier: (id, date) => {
      const r = last.get(id);
      return !!r && (date === null || beforeResale(date.slice(0, 10), r.kick_date, r.new_sale_date));
    },
    isHeld: (id) => held.has(id),
  };
}

export interface ResaleToCheck {
  id: string;
  vehicleId: string;
  vin: string;
  stock: string | null;
  why: "kick" | "buyback" | "no_kick";
  oldSaleDate: string | null;
  oldSoldTo: string | null;
  newSaleDate: string;
  newSoldTo: string | null;
  kickDate: string | null;
  cleared: Partial<Record<SaleDateField, string>>;
  seller: string | null;
  auctionRep: string | null;
  commission: { name: string | null; amount: number; paid: boolean }[];
}

/** Cars sold again that nobody has checked. One whose SELLER has been changed since (and its unpaid commission too) counts as checked. */
export async function resalesToCheck(): Promise<ResaleToCheck[]> {
  await ensureCarResaleTable();
  const rows = (await rowsOf(db, (b) => void b.whereNull("checked_at").whereIn("state", ["held", "written"]))).reverse();
  const out: ResaleToCheck[] = [];
  for (const r of rows) {
    const why = r.state === "held" ? "buyback" : r.cleared_at ? "kick" : r.dealer_differs ? "no_kick" : null;
    if (!why) continue;
    const car = await db("vehicle").where({ id: r.vehicle_id }).first("vin", "stock_number", "seller_rep");
    if (!car) continue;
    const [sale, lines] = await Promise.all([
      db("auction_sale").where({ base_vin: baseVin(car.vin) }).orderBy("po_date", "desc").first("representative"),
      db("vehicle_commission").where({ vehicle_id: r.vehicle_id, commission_type: "wholesale_seller" }).select("staff_id", "amount", "paid_at"),
    ]);
    // the seller was changed: done, unless a commission not paid yet still names somebody else
    const stillToPay = lines.some((l) => !l.paid_at && !sameValue(l.staff_id, car.seller_rep));
    if (why !== "buyback" && !sameValue(car.seller_rep, r.old_sale.seller_rep) && !stillToPay) continue;
    out.push({
      id: r.id,
      vehicleId: r.vehicle_id,
      vin: car.vin,
      stock: car.stock_number,
      why,
      oldSaleDate: r.old_sale.sale_date,
      oldSoldTo: r.old_sale.sold_to,
      newSaleDate: r.new_sale_date,
      newSoldTo: r.new_sold_to,
      kickDate: r.kick_date,
      cleared: ((r as unknown as { cleared: ResaleToCheck["cleared"] | null }).cleared ?? {}) as ResaleToCheck["cleared"],
      seller: car.seller_rep,
      auctionRep: sale?.representative?.trim() || null,
      commission: lines.map((l) => ({ name: l.staff_id, amount: Number(l.amount), paid: !!l.paid_at })),
    });
  }
  return out;
}

/** The car has been looked at: it leaves the list. A held one can't be checked off (its sale still has to go somewhere). */
export async function markResaleChecked(id: string, by: string): Promise<{ vehicleId: string } | null> {
  await ensureCarResaleTable();
  const [row] = await db("car_resale").where({ id, state: "written" }).whereNull("checked_at").update({ checked_by: by, checked_at: db.fn.now() }).returning("vehicle_id");
  return row ? { vehicleId: row.vehicle_id } : null;
}

/** A person says a held car was a kick, not a buyback: the Auction feed then writes the new sale on this record. */
export async function decideKick(id: string, by: string): Promise<{ vehicleId: string } | null> {
  await ensureCarResaleTable();
  const [row] = await db("car_resale").where({ id, state: "held" }).update({ kick_decided_by: by }).returning("vehicle_id");
  return row ? { vehicleId: row.vehicle_id } : null;
}
