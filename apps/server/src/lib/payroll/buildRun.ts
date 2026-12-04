import db from "../db";
import { baseVin } from "../vin";
import { ensurePayrollRunTables, round2, type Lane, type PayMethod, type Sweep } from "./schema";
import { nextPayDate, scheduledFor, scheduledOnOrBefore, shiftOffWeekend, upcomingPaydays, windowOf } from "./calendar";
import { gateMet, gateMissing, GATE_RULES, isPaid, laneOf, loadBookLines, NOT_A_PERSON, roleOf } from "./bookLines";
import { buildBuybacks, type BuybackSuggestion } from "./buybacks";

// Building a pay run (his buildRun): every side of every car that has cleared its gate and has NOT
// been paid, one pay sheet per person, plus the bonuses / chargebacks keyed for the next run.

// ---------------------------------------------------------------------------------------------
// the summary tiles (earned / paid / due / waiting per person), same lanes and gates as the run

export async function buildSummary() {
  await ensurePayrollRunTables();
  const lines = await loadBookLines();
  const byStaff = new Map<string, { staff_id: string; earned: number; paid: number; due: number; waiting: number }>();
  for (const l of lines) {
    const e = byStaff.get(l.staff) || { staff_id: l.staff, earned: 0, paid: 0, due: 0, waiting: 0 };
    e.earned += l.amount;
    const lane = laneOf(l);
    if (isPaid(l)) e.paid += l.amount;
    else if (lane && gateMet(l, lane)) e.due += l.amount;
    else e.waiting += l.amount;
    byStaff.set(l.staff, e);
  }
  return Array.from(byStaff.values()).sort((a, b) => b.earned - a.earned);
}

// ---------------------------------------------------------------------------------------------
// building a run

export interface RunCarLine {
  commission_id: string;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  commission_type: string;
  role: string;
  other_party: string | null; // sold to (wholesale) or bought from (Buy Center)
  gate_date_1: string | null; // delivered (wholesale) or we paid (Buy Center)
  gate_date_2: string | null; // dealer paid (wholesale)
  delivered_at: string | null;
  dealer_paid_at: string | null;
  paid_for_at: string | null;
  amount: number;
}

export interface RunAdjustment {
  id: string;
  kind: "bonus" | "chargeback" | "buyback";
  amount: number;
  reason: string;
  vehicle_id: string | null;
  vin: string | null;
  stock_number: string | null;
  created_by: string | null;
  created_at: string;
}

export interface SheetDetail {
  method: PayMethod | null;
  reference: string | null;
  paid_date: string | null;
  account_id: string | null;
  email: string | null;
}

export interface PaySheet {
  staff_id: string;
  lines: RunCarLine[];
  adjustments: RunAdjustment[];
  cars_total: number;
  bonus_total: number;
  chargeback_total: number;
  total: number;
  detail: SheetDetail;
  missing: string[];
}

export interface WaitingLine {
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  staff_id: string;
  role: string;
  amount: number;
  why: string;
}

export interface PayRun {
  lane: Lane;
  pay_date: string;
  scheduled_date: string;
  moved_off_weekend: boolean;
  on_schedule: boolean;
  sweep: Sweep;
  window: { start: string; end: string };
  gate_rule: string;
  sheets: PaySheet[];
  waiting: WaitingLine[];
  waiting_total: number;
  buybacks: BuybackSuggestion[];
  total: number;
  car_count: number;
  line_count: number;
  missing_count: number;
  upcoming: { scheduled: string; pay_date: string }[];
  note: string | null;
}

export function sheetMissing(detail: SheetDetail): string[] {
  const m: string[] = [];
  if (!detail.method) return ["how they're paid"];
  if (!detail.paid_date) m.push(detail.method === "check" ? "date written" : "date sent");
  if (detail.method === "check" && !detail.reference) m.push("check number");
  if (detail.method === "ach" && !detail.reference) m.push("reference");
  if ((detail.method === "check" || detail.method === "ach") && !detail.account_id) m.push("account");
  return m;
}

async function loadAdjustments(lane: Lane): Promise<Map<string, RunAdjustment[]>> {
  const rows = await db("pay_adjustment")
    .where({ lane })
    .whereNull("pay_run_id")
    .whereNull("removed_at")
    .orderBy("created_at")
    .select("*");
  const out = new Map<string, RunAdjustment[]>();
  for (const r of rows) {
    const a: RunAdjustment = {
      id: r.id,
      kind: r.kind,
      amount: Number(r.amount),
      reason: r.reason,
      vehicle_id: r.vehicle_id,
      vin: r.vin,
      stock_number: r.stock_number,
      created_by: r.created_by,
      created_at: new Date(r.created_at).toISOString(),
    };
    const list = out.get(r.staff_id);
    if (list) list.push(a);
    else out.set(r.staff_id, [a]);
  }
  return out;
}

async function loadDetails(lane: Lane): Promise<Map<string, SheetDetail>> {
  const rows = await db("pay_sheet_detail")
    .where({ lane })
    .select("staff_id", "method", "reference", db.raw("to_char(paid_date, 'YYYY-MM-DD') as paid_date"), "account_id", "email");
  return new Map(
    rows.map((r: Record<string, unknown>) => [
      r.staff_id as string,
      {
        method: (r.method as PayMethod | null) ?? null,
        reference: (r.reference as string | null) ?? null,
        paid_date: (r.paid_date as string | null) ?? null,
        account_id: (r.account_id as string | null) ?? null,
        email: (r.email as string | null) ?? null,
      },
    ]),
  );
}

export async function buildRun(lane: Lane, payDateIn: string | null, sweep: Sweep, today: string): Promise<PayRun> {
  await ensurePayrollRunTables();
  // A scheduled payday typed as is (e.g. Sunday the 15th) is paid on the weekday the weekend rule moves it to.
  const payDate = payDateIn
    ? scheduledOnOrBefore(payDateIn, lane) === payDateIn
      ? shiftOffWeekend(payDateIn)
      : payDateIn
    : nextPayDate(lane, today);
  const scheduled = scheduledFor(payDate, lane);
  const window = windowOf(scheduled, lane);
  const base = {
    lane,
    pay_date: payDate,
    scheduled_date: scheduled,
    moved_off_weekend: scheduled !== payDate && shiftOffWeekend(scheduled) === payDate,
    on_schedule: shiftOffWeekend(scheduled) === payDate,
    sweep,
    window,
    gate_rule: GATE_RULES[lane],
    upcoming: upcomingPaydays(lane, today),
  };

  if (lane === "retail") {
    return {
      ...base,
      sheets: [],
      waiting: [],
      waiting_total: 0,
      buybacks: [],
      total: 0,
      car_count: 0,
      line_count: 0,
      missing_count: 0,
      note: "The book has no retail sales or retail commission yet (no RETAIL GROSS or funded date has been loaded), so there is nothing to pay in this lane.",
    };
  }

  const lines = await loadBookLines();
  const people = new Map<string, PaySheet>();
  const cars = new Set<string>();
  const waiting: WaitingLine[] = [];
  const slot = (name: string): PaySheet => {
    let p = people.get(name);
    if (!p) {
      p = { staff_id: name, lines: [], adjustments: [], cars_total: 0, bonus_total: 0, chargeback_total: 0, total: 0, detail: { method: null, reference: null, paid_date: null, account_id: null, email: null }, missing: [] };
      people.set(name, p);
    }
    return p;
  };

  for (const l of lines) {
    if (isPaid(l) || !l.amount) continue;
    if (laneOf(l) !== lane) continue;
    if (!l.staff || NOT_A_PERSON.has(l.staff)) continue;
    const met = gateMet(l, lane);
    const wait = (why: string) => waiting.push({ vehicle_id: l.vehicle_id, vin: l.vin, stock_number: l.stock_number, staff_id: l.staff, role: roleOf(l.commission_type), amount: l.amount, why });
    if (!met) {
      wait(gateMissing(l, lane));
      continue;
    }
    if (met > payDate) {
      wait("clears after this pay date");
      continue;
    }
    if (sweep === "period" && met < window.start) {
      wait("earlier than this run window");
      continue;
    }
    const p = slot(l.staff);
    p.lines.push({
      commission_id: l.id,
      vehicle_id: l.vehicle_id,
      vin: l.vin,
      stock_number: l.stock_number,
      commission_type: l.commission_type,
      role: roleOf(l.commission_type),
      other_party: lane === "bc" ? l.from_raw : l.sold_to,
      gate_date_1: lane === "bc" ? l.paid_for_at : l.delivered_at,
      gate_date_2: lane === "bc" ? null : l.dealer_paid_at,
      delivered_at: l.delivered_at,
      dealer_paid_at: l.dealer_paid_at,
      paid_for_at: l.paid_for_at,
      amount: l.amount,
    });
    p.cars_total += l.amount;
    cars.add(l.vehicle_id);
  }

  // Somebody can have a bonus or a chargeback and no cars on this run. He still needs a sheet,
  // or the money is never paid or asked for.
  const adjustments = await loadAdjustments(lane);
  for (const [name, adjs] of adjustments) {
    const p = slot(name);
    p.adjustments = adjs;
    for (const a of adjs) {
      if (a.kind === "bonus") p.bonus_total += a.amount;
      else p.chargeback_total += a.amount;
    }
  }

  const details = await loadDetails(lane);
  const sheets = Array.from(people.values());
  for (const p of sheets) {
    p.lines.sort((a, b) => b.amount - a.amount);
    p.total = round2(p.cars_total + p.bonus_total + p.chargeback_total);
    p.detail = details.get(p.staff_id) ?? p.detail;
    p.missing = sheetMissing(p.detail);
  }
  sheets.sort((a, b) => b.total - a.total);

  const buybacks = await buildBuybacks(lines, lane, sweep, window);
  return {
    ...base,
    sheets,
    waiting: waiting.sort((a, b) => b.amount - a.amount),
    waiting_total: round2(waiting.reduce((s, w) => s + w.amount, 0)),
    buybacks,
    total: round2(sheets.reduce((s, p) => s + p.total, 0)),
    car_count: cars.size,
    line_count: sheets.reduce((s, p) => s + p.lines.length + p.adjustments.length, 0),
    missing_count: sheets.filter((p) => p.missing.length).length,
    note: null,
  };
}

// ---------------------------------------------------------------------------------------------
// chargeback: only against a car the person was already paid on

export async function findPaidCar(staff: string, stockOrVin: string): Promise<{ vehicle_id: string; vin: string; stock_number: string | null } | { error: string }> {
  const q = stockOrVin.trim().toUpperCase();
  if (!q) return { error: "Enter the stock number (last 8 of the VIN) or the VIN." };
  const rows: { id: string; vin: string; stock_number: string | null }[] = await db("vehicle")
    .whereRaw("upper(stock_number) = ?", [q])
    .orWhereRaw("upper(vin) = ?", [q])
    .orWhereRaw("regexp_replace(upper(vin), '(BB)+$', '') = ?", [baseVin(q)])
    .orWhereRaw("right(regexp_replace(upper(vin), '(BB)+$', ''), 8) = ?", [q.replace(/(BB)+$/, "")])
    .select("id", "vin", "stock_number");
  if (!rows.length) return { error: `No car in the book matches ${stockOrVin}.` };
  const bases = new Set(rows.map((r) => baseVin(r.vin)));
  if (bases.size > 1) return { error: `${stockOrVin} matches more than one car; enter the full VIN.` };
  // every row of that car (original and buybacks): was this person paid on any of them?
  const base = Array.from(bases)[0];
  const allRows: { id: string; vin: string; stock_number: string | null }[] = await db("vehicle")
    .whereRaw("regexp_replace(upper(vin), '(BB)+$', '') = ?", [base])
    .select("id", "vin", "stock_number");
  const ids = new Set(allRows.map((r) => r.id));
  const lines = (await loadBookLines()).filter((l) => ids.has(l.vehicle_id) && l.staff === staff && isPaid(l));
  if (!lines.length) {
    return { error: `${staff} has never been paid on that car, so it can't be charged back. If the commission hasn't gone out, pull it instead.` };
  }
  const paidRow = allRows.find((r) => r.id === lines[0].vehicle_id) ?? allRows[0];
  return { vehicle_id: paidRow.id, vin: paidRow.vin, stock_number: paidRow.stock_number };
}
