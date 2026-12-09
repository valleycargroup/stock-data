import db from "./db";
import { baseVin, carMatcher, cleanStock } from "./vin";

// What the D2D book takes in besides the AUCTION sheet itself, built 2026-12-04 (dashboard-d2d package):
//
// THE GOODWILL AND ASSISTANCE REGISTER (Darren's GOODWILL_TP_ASSISTANCE tab)
//   His code never reads this tab and the sample of it is empty, so its columns are INFERRED from the two places his
//   17 Sept code does handle goodwill and assistance by hand:
//     - the D2D page, where goodwill is keyed per deal by stock number and exported as STOCK, VIN, VEHICLE, GOODWILL,
//       REASON; that hand goodwill is ADDED to the deal's own GOODWILL column (his gwAmt);
//     - the per-car ADJUSTMENTS file (build.py): VIN, TYPE, AMOUNT, AGAINST, WHO, COMPANY, PAID, NOTE, where goodwill,
//       transportation assistance and promo assistance come out of the fee and leave the gross alone.
//   So a row is: STOCK and / or VIN, VEHICLE (words only), TYPE (blank = goodwill), GOODWILL or AMOUNT, AGAINST,
//   WHO, COMPANY, DATE, PAID, REASON or NOTE. A row is matched when it is read (never stored against a deal): a D2D
//   deal first (VIN, then stock number), else a car in the book (lib/vin.ts carMatcher). On a D2D deal it adds to the
//   deal's goodwill, so it comes off the deal's gross; on a car it shows in the car's Adjustments band, out of the fee
//   or the gross as AGAINST / TYPE say (lib/adjustments.ts). A row that matches nothing, or more than one deal, is
//   listed and counted nowhere.

export const CAR_ADJ_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS car_adjustment (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      vin text,
      stock_number text,
      vehicle text,
      type text NOT NULL DEFAULT 'goodwill',
      amount numeric(12,2) NOT NULL,
      against text,
      who text,
      company text,
      adj_date date,
      paid_date date,
      note text,
      uploaded_by text,
      uploaded_at timestamptz NOT NULL DEFAULT now()
    )`;
let regEnsured = false;
export async function ensureCarAdjustmentTable() {
  if (regEnsured) return;
  await db.raw(CAR_ADJ_TABLE_SQL);
  regEnsured = true;
}

const money = (v: unknown): number | null => {
  const t = String(v ?? "").replace(/[$,\s]/g, "");
  if (!t) return null;
  const n = Number(t.replace(/^\((.*)\)$/, "-$1"));
  return Number.isFinite(n) ? n : null;
};
export const sheetDate = (v: unknown): string | null => {
  const t = String(v ?? "").trim();
  if (!t) return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(t);
  if (m) return `${m[3].length === 2 ? 2000 + Number(m[3]) : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};
export const sheetMoney = money;
const iso = (v: unknown): string | null => {
  if (!v) return null;
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  return String(v).slice(0, 10);
};
const r2 = (n: number) => Math.round(n * 100) / 100;
/** a heading: case and runs of spaces don't matter */
export const pick = (r: Record<string, string>, ...names: string[]) => {
  for (const n of names) if (r[n] !== undefined && String(r[n]).trim() !== "") return String(r[n]).trim();
  return "";
};

// ---------------------------------------------------------------- matching a sheet row to a D2D deal

export interface DealKey {
  id: string;
  vin: string;
  stock_number: string | null;
}
export type DealMatch = { id: string; by: "vin" | "stock" | "vin_last8" } | { id: null; why: "no_vin_or_stock" | "not_found" | "ambiguous" };
export function dealMatcher(deals: DealKey[]) {
  const byVin = new Map<string, string>();
  const byBase = new Map<string, Set<string>>();
  const byStock = new Map<string, Set<string>>();
  const byLast8 = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, id: string) => {
    if (!k) return;
    const s = m.get(k) || new Set<string>();
    s.add(id);
    m.set(k, s);
  };
  for (const d of deals) {
    const v = String(d.vin || "").trim().toUpperCase();
    if (v) byVin.set(v, d.id);
    // the base VIN only for the live (non-BB) deal, so an unwind's own lines need its BB VIN or stock number
    if (v && v === baseVin(v)) add(byBase, v, d.id);
    add(byStock, cleanStock(d.stock_number), d.id);
    if (v.length >= 8 && v === baseVin(v)) add(byLast8, v.slice(-8), d.id);
  }
  const one = (s: Set<string> | undefined) => (s && s.size === 1 ? Array.from(s)[0] : s && s.size > 1 ? "many" : null);
  return (row: { vin?: string | null; stock?: string | null }): DealMatch => {
    const vin = String(row.vin || "").trim().toUpperCase();
    const stock = cleanStock(row.stock);
    if (!vin && !stock) return { id: null, why: "no_vin_or_stock" };
    if (vin) {
      if (byVin.has(vin)) return { id: byVin.get(vin)!, by: "vin" };
      const b = one(byBase.get(baseVin(vin)));
      if (b === "many") return { id: null, why: "ambiguous" };
      if (b) return { id: b, by: "vin" };
    }
    if (stock) {
      const s = one(byStock.get(stock));
      if (s === "many") return { id: null, why: "ambiguous" };
      if (s) return { id: s, by: "stock" };
      const l = one(byLast8.get(stock.replace(/D$/, "")));
      if (l === "many") return { id: null, why: "ambiguous" };
      if (l) return { id: l, by: "vin_last8" };
    }
    return { id: null, why: "not_found" };
  };
}

// ---------------------------------------------------------------- the register: upload, rows, where each row lands

export const GOODWILL_HEADERS = ["STOCK", "VIN", "VEHICLE", "TYPE", "GOODWILL", "AGAINST", "WHO", "COMPANY", "DATE", "PAID", "REASON"];

export interface RegisterRow {
  id: string;
  vin: string | null;
  stock: string | null;
  vehicle: string | null;
  type: string;
  amount: number;
  against: string | null;
  who: string | null;
  company: string | null;
  date: string | null;
  paid: string | null;
  note: string | null;
}
export async function registerRows(): Promise<RegisterRow[]> {
  await ensureCarAdjustmentTable();
  const rows = await db("car_adjustment").orderBy([{ column: "stock_number" }, { column: "vin" }, { column: "adj_date" }]);
  return rows.map((r) => ({
    id: r.id,
    vin: r.vin,
    stock: r.stock_number,
    vehicle: r.vehicle,
    type: r.type,
    amount: Number(r.amount),
    against: r.against,
    who: r.who,
    company: r.company,
    date: iso(r.adj_date),
    paid: iso(r.paid_date),
    note: r.note,
  }));
}

export interface Placed {
  row: RegisterRow;
  deal: string | null; // d2d_deal id
  car: string | null; // vehicle id
  why: string | null; // when neither: "not_found" / "ambiguous" / "no_vin_or_stock"
}
/** Each register row with the D2D deal or the car it lands on (worked out on every read). */
export async function placeRegister(rows?: RegisterRow[]): Promise<Placed[]> {
  const list = rows ?? (await registerRows());
  if (!list.length) return [];
  const [deals, cars] = await Promise.all([db("d2d_deal").select("id", "vin", "stock_number"), carMatcher(db)]);
  const toDeal = dealMatcher(deals);
  return list.map((row) => {
    const d = toDeal({ vin: row.vin, stock: row.stock });
    if (d.id) return { row, deal: d.id, car: null, why: null };
    const c = cars.match({ vin: row.vin, stock: row.stock });
    if (c.id) return { row, deal: null, car: c.id, why: null };
    const dw = "why" in d ? d.why : null;
    const cw = "why" in c ? c.why : null;
    return { row, deal: null, car: null, why: dw === "ambiguous" ? "ambiguous" : cw };
  });
}

/** The register's goodwill per D2D deal (Darren's hand goodwill, added to the deal's own). */
export async function registerByDeal(): Promise<Map<string, RegisterRow[]>> {
  const out = new Map<string, RegisterRow[]>();
  for (const p of await placeRegister()) if (p.deal) out.set(p.deal, [...(out.get(p.deal) || []), p.row]);
  return out;
}
/** The register's rows on one car of the book. */
export async function registerForCar(id: string): Promise<RegisterRow[]> {
  return (await placeRegister()).filter((p) => p.car === id).map((p) => p.row);
}

export async function ingestGoodwillCsv(rows: Record<string, string>[], by: string | null) {
  await ensureCarAdjustmentTable();
  if (rows.length) {
    const h = Object.keys(rows[0]);
    if (!h.includes("GOODWILL") && !h.includes("AMOUNT")) throw new Error("This doesn't look like the GOODWILL_TP_ASSISTANCE sheet (no GOODWILL or AMOUNT column)");
    if (!h.includes("STOCK") && !h.includes("STOCK #") && !h.includes("VIN")) throw new Error("This doesn't look like the GOODWILL_TP_ASSISTANCE sheet (no STOCK or VIN column)");
  }
  const skipped: string[] = [];
  const list: Record<string, unknown>[] = [];
  rows.forEach((r, i) => {
    const vin = pick(r, "VIN").toUpperCase() || null;
    const stockNo = pick(r, "STOCK", "STOCK #") || null;
    const amount = money(pick(r, "GOODWILL", "AMOUNT"));
    if (!vin && !stockNo && amount === null) return; // an empty row
    if (!vin && !stockNo) return void skipped.push(`Row ${i + 2}: no STOCK or VIN`);
    if (amount === null) return void skipped.push(`Row ${i + 2}: no amount`);
    list.push({
      vin,
      stock_number: stockNo,
      vehicle: pick(r, "VEHICLE") || null,
      type: pick(r, "TYPE") || "goodwill",
      amount,
      against: pick(r, "AGAINST") || null,
      who: pick(r, "WHO") || null,
      company: pick(r, "COMPANY") || null,
      adj_date: sheetDate(pick(r, "DATE")),
      paid_date: sheetDate(pick(r, "PAID")),
      note: pick(r, "REASON", "NOTE") || null,
      uploaded_by: by,
    });
  });
  await db.transaction(async (trx) => {
    await trx("car_adjustment").del();
    for (let i = 0; i < list.length; i += 500) await trx("car_adjustment").insert(list.slice(i, i + 500));
  });
  const placed = await placeRegister();
  return {
    rows: rows.length,
    loaded: list.length,
    skipped,
    onDeals: placed.filter((p) => p.deal).length,
    onCars: placed.filter((p) => p.car).length,
    unmatched: placed.filter((p) => !p.deal && !p.car).length,
  };
}

/** The D2D page's Goodwill and assistance card. */
export async function registerView() {
  const placed = await placeRegister();
  const ids = { deals: placed.map((p) => p.deal).filter(Boolean) as string[], cars: placed.map((p) => p.car).filter(Boolean) as string[] };
  const [deals, cars, meta] = await Promise.all([
    ids.deals.length ? db("d2d_deal").whereIn("id", ids.deals).select("id", "stock_number", "vin") : [],
    ids.cars.length ? db("vehicle").whereIn("id", ids.cars).select("id", "stock_number", "vin") : [],
    db("car_adjustment").first(db.raw("max(uploaded_at) as at"), db.raw("max(uploaded_by) as by")),
  ]);
  const label = new Map<string, string>([...deals, ...cars].map((x: { id: string; stock_number: string | null; vin: string }) => [x.id, x.stock_number || x.vin]));
  const sum = (xs: Placed[]) => r2(xs.reduce((s, p) => s + p.row.amount, 0));
  const onDeals = placed.filter((p) => p.deal);
  const onCars = placed.filter((p) => p.car);
  const unmatched = placed.filter((p) => !p.deal && !p.car);
  return {
    rows: placed.map((p) => ({ ...p.row, deal: p.deal, car: p.car, landsOn: p.deal || p.car ? label.get((p.deal || p.car)!) ?? null : null, why: p.why })),
    onDeals: { rows: onDeals.length, total: sum(onDeals) },
    onCars: { rows: onCars.length, total: sum(onCars) },
    unmatched: { rows: unmatched.length, total: sum(unmatched) },
    uploadedAt: meta?.at ?? null,
    uploadedBy: meta?.by ?? null,
  };
}
