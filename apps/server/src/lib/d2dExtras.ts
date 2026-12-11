import db from "./db";
import { baseVin, carMatcher, cleanStock } from "./vin";
import type { ReportLine } from "./importReport";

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
  // what the upload did not take, and why (lib/importReport.ts)
  const report: ReportLine[] = [];
  rows.forEach((r, i) => {
    const vin = pick(r, "VIN").toUpperCase() || null;
    const stockNo = pick(r, "STOCK", "STOCK #") || null;
    const amountCell = pick(r, "GOODWILL", "AMOUNT");
    const amount = money(amountCell);
    const base = { rowNumber: i + 2, vin, stock: stockNo, bookValue: null };
    if (!vin && !stockNo && amount === null) return; // an empty row
    if (!vin && !stockNo) {
      report.push({ ...base, kind: "skipped", column: "STOCK", sheetValue: null, reason: "No STOCK and no VIN: a goodwill line is matched to its deal or car by one of them, so it was not loaded." });
      return void skipped.push(`Row ${i + 2}: no STOCK or VIN`);
    }
    if (amount === null) {
      report.push(
        amountCell
          ? { ...base, kind: "unreadable", column: "GOODWILL", sheetValue: amountCell, reason: "Not an amount the upload can read, so the line was not loaded." }
          : { ...base, kind: "skipped", column: "GOODWILL", sheetValue: null, reason: "No amount, so the line was not loaded." },
      );
      return void skipped.push(`Row ${i + 2}: no amount`);
    }
    for (const col of ["DATE", "PAID"]) {
      if (pick(r, col) && !sheetDate(pick(r, col))) report.push({ ...base, kind: "unreadable", column: col, sheetValue: pick(r, col), reason: "Not a date the upload can read, so it was taken as blank." });
    }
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
  for (const p of placed) {
    if (p.deal || p.car) continue;
    report.push({
      kind: "unmatched",
      rowNumber: null,
      vin: p.row.vin,
      stock: p.row.stock,
      column: p.row.vin ? "VIN" : "STOCK",
      sheetValue: p.row.vin ?? p.row.stock,
      bookValue: null,
      reason:
        p.why === "ambiguous"
          ? `This stock number could be more than one deal or car, so the ${p.row.amount} line is loaded but counted nowhere. Add the VIN.`
          : `No D2D deal or car in Stock Data has this stock number or VIN, so the ${p.row.amount} line is loaded but counted nowhere.`,
    });
  }
  return {
    report,
    rows: rows.length,
    loaded: list.length,
    skipped,
    onDeals: placed.filter((p) => p.deal).length,
    onCars: placed.filter((p) => p.car).length,
    unmatched: placed.filter((p) => !p.deal && !p.car).length,
  };
}

// ---------------------------------------------------------------- the D2D deals' own transport and PDI (the AUCTION_ tabs)
//
// Darren's code never reads AUCTION_IN_TRANS, AUCTION_OUT_TRANS, AUCTION_KICK_TRANS or AUCTION_PDI (they sit in an
// auction/ folder of his export). Decided 2026-12-04, to be confirmed with him: they are the D2D deals' own transport
// and PDI bills, one line each (STOCK, TRANSPORT or RECON, AMOUNT, VENDOR, CHECK #, DATE, INVOICE #). They are
// matched to the deal when read (VIN when the line has one, else the stock number). On the sample, NW175962's IN line
// ($200) and OUT line ($850) are the same money as the deal's own IN TRANS and OUT TRANS (its TRANS PROFIT $186 =
// CHARGED $1,236 - 200 - 850), so they are never counted twice:
//   IN / OUT lines   stand in for the deal's IN TRANS / OUT TRANS only when that is blank; then a blank TRANS PROFIT
//                    is worked as CHARGED - IN - OUT (setting d2dFillBlanks, lib/d2dBook.ts)
//   PDI / KICK lines are a cost the AUCTION sheet has no column for, so they come off the deal's gross
// all behind the setting "Count the D2D deals' own transport and PDI" (d2dAuctionCostsAgainstGross, on). Off: the lines
// are shown on the deal and counted nowhere.

export type D2dCostKind = "in_trans" | "out_trans" | "kick_trans" | "pdi";
export const D2D_COST_SHEETS: { kind: D2dCostKind; tab: string; descCol: "TRANSPORT" | "RECON"; headers: string[] }[] = [
  { kind: "in_trans", tab: "AUCTION_IN_TRANS", descCol: "TRANSPORT", headers: ["STOCK", "TRANSPORT", "AMOUNT", "VENDOR", "CHECK #", "DATE", "INVOICE #", "VIN"] },
  { kind: "out_trans", tab: "AUCTION_OUT_TRANS", descCol: "TRANSPORT", headers: ["STOCK", "TRANSPORT", "AMOUNT", "VENDOR", "CHECK #", "DATE", "INVOICE #", "VIN"] },
  { kind: "kick_trans", tab: "AUCTION_KICK_TRANS", descCol: "TRANSPORT", headers: ["STOCK", "TRANSPORT", "AMOUNT", "VENDOR", "CHECK #", "DATE", "INVOICE #", "VIN"] },
  { kind: "pdi", tab: "AUCTION_PDI", descCol: "RECON", headers: ["STOCK", "RECON", "AMOUNT", "VENDOR", "CHECK #", "INVOICE #", "DATE", "VIN"] },
];
export const costSheet = (kind: string) => D2D_COST_SHEETS.find((s) => s.kind === kind);

export const D2D_COST_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS d2d_cost_line (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      kind text NOT NULL,
      stock_number text,
      vin text,
      description text,
      amount numeric(12,2) NOT NULL,
      vendor text,
      check_number text,
      line_date date,
      invoice_number text,
      uploaded_by text,
      uploaded_at timestamptz NOT NULL DEFAULT now()
    )`;
let costEnsured = false;
export async function ensureD2dCostTable() {
  if (costEnsured) return;
  await db.raw(D2D_COST_TABLE_SQL);
  costEnsured = true;
}

export interface D2dCostLine {
  id: string;
  kind: D2dCostKind;
  stock: string | null;
  vin: string | null;
  description: string | null;
  amount: number;
  vendor: string | null;
  check: string | null;
  date: string | null;
  invoice: string | null;
}
export async function costLineRows(kind?: D2dCostKind): Promise<D2dCostLine[]> {
  await ensureD2dCostTable();
  const q = db("d2d_cost_line").orderBy([{ column: "line_date" }, { column: "stock_number" }]);
  if (kind) q.where({ kind });
  return (await q).map((r) => ({
    id: r.id,
    kind: r.kind,
    stock: r.stock_number,
    vin: r.vin,
    description: r.description,
    amount: Number(r.amount),
    vendor: r.vendor,
    check: r.check_number,
    date: iso(r.line_date),
    invoice: r.invoice_number,
  }));
}

/** Each line with the D2D deal it belongs to (worked out on every read). */
export async function placeCostLines(): Promise<{ line: D2dCostLine; deal: string | null; why: string | null }[]> {
  const lines = await costLineRows();
  if (!lines.length) return [];
  const toDeal = dealMatcher(await db("d2d_deal").select("id", "vin", "stock_number"));
  return lines.map((line) => {
    const m = toDeal({ vin: line.vin, stock: line.stock });
    return { line, deal: m.id, why: "why" in m ? m.why : null };
  });
}
export async function costLinesByDeal(): Promise<Map<string, D2dCostLine[]>> {
  const out = new Map<string, D2dCostLine[]>();
  for (const p of await placeCostLines()) if (p.deal) out.set(p.deal, [...(out.get(p.deal) || []), p.line]);
  return out;
}

/** One AUCTION_ sheet: replaces that sheet's lines. */
export async function ingestD2dCostCsv(kind: D2dCostKind, rows: Record<string, string>[], by: string | null) {
  await ensureD2dCostTable();
  const sheet = costSheet(kind)!;
  if (rows.length) {
    const h = Object.keys(rows[0]);
    if (!h.includes("AMOUNT")) throw new Error(`This doesn't look like the ${sheet.tab} sheet (no AMOUNT column)`);
    if (!h.includes("STOCK") && !h.includes("STOCK #") && !h.includes("VIN")) throw new Error(`This doesn't look like the ${sheet.tab} sheet (no STOCK column)`);
  }
  const skipped: string[] = [];
  const list: Record<string, unknown>[] = [];
  // what the upload did not take, and why (lib/importReport.ts)
  const report: ReportLine[] = [];
  rows.forEach((r, i) => {
    const stockNo = pick(r, "STOCK", "STOCK #") || null;
    const vin = pick(r, "VIN").toUpperCase() || null;
    const amountCell = pick(r, "AMOUNT");
    const amount = money(amountCell);
    const base = { rowNumber: i + 2, vin, stock: stockNo, bookValue: null };
    if (!stockNo && !vin && amount === null && !pick(r, sheet.descCol, "VENDOR")) return; // an empty row (the samples end with one)
    if (!stockNo && !vin) {
      report.push({ ...base, kind: "skipped", column: "STOCK", sheetValue: null, reason: "No STOCK and no VIN: a line is matched to its D2D deal by one of them, so it was not loaded." });
      return void skipped.push(`Row ${i + 2}: no STOCK`);
    }
    if (amount === null) {
      report.push(
        amountCell
          ? { ...base, kind: "unreadable", column: "AMOUNT", sheetValue: amountCell, reason: "Not an amount the upload can read, so the line was not loaded." }
          : { ...base, kind: "skipped", column: "AMOUNT", sheetValue: null, reason: "No AMOUNT, so the line was not loaded." },
      );
      return void skipped.push(`Row ${i + 2}: no AMOUNT`);
    }
    if (pick(r, "DATE") && !sheetDate(pick(r, "DATE"))) report.push({ ...base, kind: "unreadable", column: "DATE", sheetValue: pick(r, "DATE"), reason: "Not a date the upload can read, so it was taken as blank." });
    list.push({
      kind,
      stock_number: stockNo,
      vin,
      description: pick(r, sheet.descCol, "DESCRIPTION") || null,
      amount,
      vendor: pick(r, "VENDOR") || null,
      check_number: pick(r, "CHECK #", "CHECK") || null,
      line_date: sheetDate(pick(r, "DATE")),
      invoice_number: pick(r, "INVOICE #", "INVOICE") || null,
      uploaded_by: by,
    });
  });
  await db.transaction(async (trx) => {
    await trx("d2d_cost_line").where({ kind }).del();
    if (list.length) await trx("d2d_cost_line").insert(list);
  });
  const placed = (await placeCostLines()).filter((p) => p.line.kind === kind);
  for (const p of placed) {
    if (p.deal) continue;
    report.push({
      kind: "unmatched",
      rowNumber: null,
      vin: p.line.vin,
      stock: p.line.stock,
      column: p.line.vin ? "VIN" : "STOCK",
      sheetValue: p.line.vin ?? p.line.stock,
      bookValue: null,
      reason:
        p.why === "ambiguous"
          ? `This stock number could be more than one D2D deal, so the ${p.line.amount} line is loaded but counted on none. Add the VIN.`
          : `No D2D deal has this stock number or VIN, so the ${p.line.amount} line is loaded but counted on none.`,
    });
  }
  return {
    report,
    tab: sheet.tab,
    rows: rows.length,
    loaded: list.length,
    skipped,
    matched: placed.filter((p) => p.deal).length,
    unmatched: placed.filter((p) => !p.deal).map((p) => p.line.stock || p.line.vin || "?"),
    total: r2(list.reduce((s, l) => s + Number(l.amount), 0)),
  };
}

/** The D2D page's "Transport and PDI on D2D deals" card. */
export async function costLinesView() {
  const placed = await placeCostLines();
  const ids = Array.from(new Set(placed.map((p) => p.deal).filter(Boolean) as string[]));
  const deals = ids.length ? await db("d2d_deal").whereIn("id", ids).select("id", "stock_number", "vin") : [];
  const label = new Map(deals.map((d: { id: string; stock_number: string | null; vin: string }) => [d.id, d.stock_number || d.vin]));
  const meta = await db("d2d_cost_line").select("kind").max("uploaded_at as at").count("* as n").groupBy("kind");
  return {
    sheets: D2D_COST_SHEETS.map((s) => {
      const these = placed.filter((p) => p.line.kind === s.kind);
      const m = meta.find((x) => x.kind === s.kind);
      return { kind: s.kind, tab: s.tab, lines: these.length, total: r2(these.reduce((t, p) => t + p.line.amount, 0)), unmatched: these.filter((p) => !p.deal).length, uploadedAt: m?.at ?? null };
    }),
    lines: placed.map((p) => ({ ...p.line, deal: p.deal, landsOn: p.deal ? label.get(p.deal) ?? null : null, why: p.why })),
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
