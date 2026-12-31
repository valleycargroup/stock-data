import { parseSheet } from "./csvSheet";
import db from "./db";
import { baseVin } from "./vin";
import { loadBook, type BookCar } from "./rulesBook";
import { placeRegister, registerForCar, type RegisterRow } from "./d2dExtras";
import type { ReportLine } from "./importReport";

// Standing adjustments (Darren's ADJ_RULES tab), built 2026-12-04 (dashboard-d2d package), the way his 17 Sept
// code applies them (source/part2_engine.js, the "Adjustments" band in part4_faces.js, the checks in part5_checks.js).
//
// A rule is a standing arrangement with one dealer: "$200 of the $350 buy fee is transportation assistance".
//   DEALER        the dealer we SOLD the car to (the SOLD TO column, compared in capitals)
//   TYPE          what it is: goodwill, transportation assistance, promo assistance, outside commission …
//   AMOUNT        dollars per car
//   AGAINST       "gross" or "fees": what it comes out of. Blank: outside commission comes out of gross, anything
//                 else out of the fees (Darren's default)
//   WHEN BUY FEE  only on cars whose buy fee is this amount (blank = any buy fee)
//   FROM / TO     the days it runs, by the car's sale date (its enter date while unsold). A blank TO = still
//                 running. When an arrangement ends, put its last day in TO and add a new row: older cars keep
//                 the old rule, so history stays right.
//   NOTE          words only
//
// What it changes, exactly as Darren's code: nothing in the headline gross. On the car's page an "Adjustments"
// band lists each one, then "After the adjustments":
//   adjusted gross  = gross − what comes out of gross (outside commission)
//   the split       = adjusted gross − the seller's flat; the buyer's 50% by the rule is half of that
//   fee kept        = buy fee − what is given back out of the fee (goodwill, transportation / promo assistance)
// "Outside commission is the only one of these that moves a rep's cheque." Rules & Data Check lists each rule
// with the cars it hits.

// (exported for the test scenario, which runs it in its own transaction)
export const ADJ_RULE_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS adj_rule (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      dealer text NOT NULL,
      type text NOT NULL,
      amount numeric(12,2) NOT NULL,
      against text,
      when_buy_fee numeric(12,2),
      from_date date,
      to_date date,
      note text,
      uploaded_by text,
      uploaded_at timestamptz NOT NULL DEFAULT now()
    )`;
let ensured = false;
export async function ensureAdjRuleTable() {
  if (ensured) return;
  await db.raw(ADJ_RULE_TABLE_SQL);
  ensured = true;
}

const money = (v: unknown): number | null => {
  const t = String(v ?? "").replace(/[$,\s]/g, "");
  if (!t) return null;
  const n = Number(t.replace(/^\((.*)\)$/, "-$1"));
  return Number.isFinite(n) ? n : null;
};
const dateOf = (v: unknown): string | null => {
  const t = String(v ?? "").trim();
  if (!t) return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(t);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};
const iso = (v: unknown): string | null => {
  if (!v) return null;
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  return String(v).slice(0, 10);
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const up = (s: unknown) => String(s ?? "").trim().toUpperCase().replace(/\s+/g, " ");
/** Headings read loosely: case, spaces and a trailing "#" don't matter. */
export const headingKey = (h: string) => String(h || "").replace(/^﻿/, "").trim().toUpperCase().replace(/\s+/g, " ");
export function readSheet(csvText: string): Record<string, string>[] {
  return parseSheet(csvText, { columns: (hs: string[]) => hs.map(headingKey), trim: true, shortRows: "blank" });
}

// Darren's bucket: what the adjustment comes out of
export type AdjHits = "gross" | "fees";
export function adjHits(against: unknown, type: unknown): AdjHits {
  const a = String(against ?? "").toLowerCase();
  if (a.includes("gross")) return "gross";
  if (a.includes("fee")) return "fees";
  return String(type ?? "").toLowerCase().includes("outside commission") ? "gross" : "fees";
}

export interface AdjRule {
  id: string;
  dealer: string;
  type: string;
  amount: number;
  against: string | null;
  hits: AdjHits;
  whenBuyFee: number | null;
  from: string | null;
  to: string | null;
  note: string | null;
}
export async function loadAdjRules(): Promise<AdjRule[]> {
  await ensureAdjRuleTable();
  const rows = await db("adj_rule").orderBy([{ column: "dealer" }, { column: "from_date" }]);
  return rows.map((r) => ({
    id: r.id,
    dealer: up(r.dealer),
    type: r.type,
    amount: Number(r.amount),
    against: r.against,
    hits: adjHits(r.against, r.type),
    whenBuyFee: r.when_buy_fee === null ? null : Number(r.when_buy_fee),
    from: iso(r.from_date),
    to: iso(r.to_date),
    note: r.note,
  }));
}

// Darren's test: the dealer it was sold to, the day it counts by (sale date, else enter date) inside FROM..TO,
// and the buy fee when the rule names one.
export function ruleHitsCar(rule: AdjRule, car: Pick<BookCar, "soldTo" | "saleDate" | "purchaseDate" | "buyFee">): boolean {
  if (!rule.dealer || up(car.soldTo) !== rule.dealer) return false;
  const when = car.saleDate || car.purchaseDate;
  if ((rule.from || rule.to) && !when) return false;
  if (rule.from && when! < rule.from) return false;
  if (rule.to && when! > rule.to) return false;
  if (rule.whenBuyFee !== null && Math.abs((car.buyFee || 0) - rule.whenBuyFee) > 0.005) return false;
  return true;
}

// ---------------------------------------------------------------- the upload (the register is replaced each time)

export const ADJ_RULES_HEADERS = ["DEALER", "TYPE", "AMOUNT", "AGAINST", "WHEN BUY FEE", "FROM", "TO", "NOTE"];

export async function ingestAdjRulesCsv(csvText: string, by: string | null) {
  await ensureAdjRuleTable();
  const rows = readSheet(csvText);
  if (rows.length && !("DEALER" in rows[0])) throw new Error("This doesn't look like the ADJ_RULES sheet (no DEALER column)");
  if (rows.length && !("AMOUNT" in rows[0])) throw new Error("This doesn't look like the ADJ_RULES sheet (no AMOUNT column)");
  const skipped: string[] = [];
  const list: Record<string, unknown>[] = [];
  // what the upload did not take, and why (lib/importReport.ts); a rule has no car, so VIN / stock stay empty
  const report: ReportLine[] = [];
  const cellOf = (r: Record<string, string>, col: string) => String(r[col] ?? "").trim() || null;
  rows.forEach((r, i) => {
    const dealer = up(r["DEALER"]);
    const amount = money(r["AMOUNT"]);
    const base = { rowNumber: i + 2, vin: null, stock: null, bookValue: null };
    if (!dealer && amount === null) return; // an empty row (or no dealer and no readable amount: nothing to keep)
    if (!dealer || amount === null) {
      skipped.push(`Row ${i + 2}: ${!dealer ? "no DEALER" : "no AMOUNT"}`);
      if (!dealer) report.push({ ...base, kind: "skipped", column: "DEALER", sheetValue: null, reason: "No DEALER: a standing adjustment needs the dealer it applies to, so the rule was not loaded." });
      else if (cellOf(r, "AMOUNT")) report.push({ ...base, kind: "unreadable", column: "AMOUNT", sheetValue: cellOf(r, "AMOUNT"), reason: `Not an amount the upload can read, so the rule for ${dealer} was not loaded.` });
      else report.push({ ...base, kind: "skipped", column: "AMOUNT", sheetValue: null, reason: `No AMOUNT, so the rule for ${dealer} was not loaded.` });
      return;
    }
    if (cellOf(r, "WHEN BUY FEE") && money(r["WHEN BUY FEE"]) === null) report.push({ ...base, kind: "unreadable", column: "WHEN BUY FEE", sheetValue: cellOf(r, "WHEN BUY FEE"), reason: `Not an amount the upload can read, so the rule for ${dealer} applies at any buy fee.` });
    for (const col of ["FROM", "TO"]) {
      if (cellOf(r, col) && !dateOf(r[col])) report.push({ ...base, kind: "unreadable", column: col, sheetValue: cellOf(r, col), reason: `Not a date the upload can read, so the rule for ${dealer} has no ${col === "FROM" ? "start" : "end"} date.` });
    }
    list.push({
      dealer,
      type: String(r["TYPE"] || "").trim() || "adjustment",
      amount,
      against: String(r["AGAINST"] || "").trim() || null,
      when_buy_fee: money(r["WHEN BUY FEE"]),
      from_date: dateOf(r["FROM"]),
      to_date: dateOf(r["TO"]),
      note: String(r["NOTE"] || "").trim() || null,
      uploaded_by: by,
    });
  });
  await db.transaction(async (trx) => {
    await trx("adj_rule").del();
    if (list.length) await trx("adj_rule").insert(list);
  });
  const view = await adjRulesView();
  return { rows: rows.length, loaded: list.length, skipped, carsHit: view.cars, total: view.total, report };
}

export async function adjRuleRows() {
  await ensureAdjRuleTable();
  return db("adj_rule").orderBy([{ column: "dealer" }, { column: "from_date" }]);
}

// ---------------------------------------------------------------- Rules & Data Check: each rule and the cars it hits

export async function adjRulesView(book?: BookCar[]) {
  const [rules, cars] = await Promise.all([loadAdjRules(), book ? Promise.resolve(book) : loadBook()]);
  const meta = await db("adj_rule").first(db.raw("max(uploaded_at) as at"), db.raw("max(uploaded_by) as by"));
  const hitIds = new Set<string>();
  let total = 0;
  const list = rules.map((rule) => {
    const hit = cars.filter((c) => ruleHitsCar(rule, c));
    hit.forEach((c) => hitIds.add(c.id));
    const sum = r2(hit.length * rule.amount);
    total += sum;
    return {
      ...rule,
      cars: hit.length,
      total: sum,
      list: hit
        .sort((a, b) => (b.saleDate || b.purchaseDate || "").localeCompare(a.saleDate || a.purchaseDate || ""))
        .slice(0, 100)
        .map((c) => ({ id: c.id, stock: c.stock, vin: c.vin, saleDate: c.saleDate, buyFee: c.buyFee })),
    };
  });
  // Darren's check lines: what comes out of the fee, what comes out of gross
  const onCars = new Map<string, RegisterRow[]>();
  for (const p of await placeRegister()) if (p.car) onCars.set(p.car, [...(onCars.get(p.car) || []), p.row]);
  const perCar = carAdjustmentTotals(rules, cars, onCars);
  return {
    rules: list,
    cars: hitIds.size,
    total: r2(total),
    uploadedAt: meta?.at ?? null,
    uploadedBy: meta?.by ?? null,
    fees: perCar.fees,
    outside: perCar.outside,
  };
}

// the rules plus the register's rows on cars (Darren's "Per-car adjustments applied")
function carAdjustmentTotals(rules: AdjRule[], cars: BookCar[], register: Map<string, RegisterRow[]>) {
  const fee = { cars: 0, given: 0, collected: 0 };
  const out = { cars: 0, amount: 0 };
  for (const c of cars) {
    const hits: { hits: AdjHits; amount: number }[] = rules.filter((r) => ruleHitsCar(r, c));
    for (const g of register.get(c.id) || []) hits.push({ hits: adjHits(g.against, g.type), amount: g.amount });
    if (!hits.length) continue;
    const g = hits.filter((h) => h.hits === "fees").reduce((s, h) => s + h.amount, 0);
    const o = hits.filter((h) => h.hits === "gross").reduce((s, h) => s + h.amount, 0);
    if (g) {
      fee.cars += 1;
      fee.given += g;
      fee.collected += c.buyFee || 0;
    }
    if (o) {
      out.cars += 1;
      out.amount += o;
    }
  }
  return {
    fees: { cars: fee.cars, given: r2(fee.given), collected: r2(fee.collected), kept: r2(fee.collected - fee.given) },
    outside: { cars: out.cars, amount: r2(out.amount) },
  };
}

// ---------------------------------------------------------------- one car: the Adjustments band

export interface CarAdjustmentLine {
  what: string;
  who: string | null;
  company: string | null;
  amount: number;
  hits: AdjHits;
  source: string; // "by rule", or the paid date / "not paid" of a register row
  note: string | null;
  ruleId?: string;
}

export async function carAdjustments(id: string) {
  const row = await db("vehicle").where({ id }).first("vin");
  if (!row) return null;
  const cars = await loadBook({ base: baseVin(String(row.vin || "")) });
  const car = cars.find((c) => c.id === id);
  if (!car) return null;
  const rules = await loadAdjRules();
  const lines: CarAdjustmentLine[] = rules
    .filter((r) => ruleHitsCar(r, car))
    .map((r) => ({ what: r.type, who: null, company: r.dealer, amount: r.amount, hits: r.hits, source: "by rule", note: r.note, ruleId: r.id }));
  // the goodwill and assistance register's rows on this car (lib/d2dExtras.ts)
  for (const g of await registerForCar(car.id)) lines.push(registerLine(g));
  return { id: car.id, lines, after: afterAdjustments(car, lines) };
}

const registerLine = (g: RegisterRow): CarAdjustmentLine => ({
  what: g.type,
  who: g.who,
  company: g.company,
  amount: g.amount,
  hits: adjHits(g.against, g.type),
  source: g.paid ? `paid ${g.paid}` : "not paid",
  note: g.note,
});

// Darren's "After the adjustments" band
export function afterAdjustments(car: Pick<BookCar, "gross" | "sheetGross" | "buyFee" | "seller" | "buyer">, lines: Pick<CarAdjustmentLine, "amount" | "hits">[]) {
  if (!lines.length) return null;
  const gross = car.sheetGross !== null ? car.sheetGross : car.gross;
  const outComm = r2(lines.filter((l) => l.hits === "gross").reduce((s, l) => s + l.amount, 0));
  const feeGive = r2(lines.filter((l) => l.hits === "fees").reduce((s, l) => s + l.amount, 0));
  const sellerFlat = car.seller?.amount || 0;
  const buyerKeyed = car.buyer?.amount || 0;
  const grossAdj = gross === null ? null : r2(gross - outComm);
  const splitBase = grossAdj === null ? null : r2(grossAdj - sellerFlat);
  const buyerRule = car.buyer && splitBase !== null ? r2(splitBase / 2) : null;
  return {
    gross,
    outComm,
    grossAdj,
    sellerFlat,
    splitBase,
    buyerRule,
    buyerKeyed: car.buyer ? buyerKeyed : null,
    gap: buyerRule === null ? null : r2(buyerRule - buyerKeyed),
    buyFee: car.buyFee,
    feeGive,
    feeKept: r2(car.buyFee - feeGive),
  };
}
