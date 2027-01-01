import db from "../db";
import { foldName } from "../nameFold";
import { baseVin } from "../vin";
import { ensurePayrollRunTables, round2, type Lane, type PayMethod, type Sweep } from "./schema";
import { nextPayDate, notAPayday, scheduledFor, scheduledOnOrBefore, shiftOffWeekend, upcomingPaydays, windowOf } from "./calendar";
import { gateMet, gateMissing, gateOf, GATE_RULES, isPaid, laneOf, loadBookLines, NOT_A_PERSON, roleOf, type BookLine } from "./bookLines";
import { buildBuybacks, type BuybackSuggestion } from "./buybacks";
import { paydayRuleText, payrollRules, type PayrollRules } from "./settings";

// Building a pay run (his buildRun): every side of every car that has cleared its gate and has NOT
// been paid, one pay sheet per person, plus the bonuses / chargebacks keyed for the next run.

// payroll package (2026-12-04): a negative buyer commission (a car that lost money) that Settings > Book Rules (Payroll) says
// is not taken off pay. Shown as zero: off the sheets and the totals, listed on the run so nobody wonders.
export const notTaken = (l: BookLine, rules: PayrollRules) => !rules.negativeBuyerCounts && l.commission_type === "wholesale_buyer" && l.amount < 0 && !isPaid(l);

// ---------------------------------------------------------------------------------------------
// the summary tiles (earned / paid / due / waiting per person), same lanes and gates as the run. A rep's own page
// ("His commission", lib/reps.ts repPage) reads its figures from here too, so the two always put a side on the same
// side of the gate (2026-12-11: the rep page used to apply the wholesale gate to every line and skip closed runs).

export interface PersonPaySummary {
  staff_id: string;
  earned: number;
  paid: number;
  due: number;
  waiting: number;
  // sides (commission lines with an amount) behind each figure
  paidSides: number;
  dueSides: number;
  waitingSides: number;
}

export async function buildSummary(): Promise<PersonPaySummary[]> {
  await ensurePayrollRunTables();
  const lines = await loadBookLines();
  const rules = await payrollRules();
  const byStaff = new Map<string, PersonPaySummary>();
  for (const l of lines) {
    if (notTaken(l, rules)) continue; // shown as zero (Settings > Book Rules (Payroll))
    const e = byStaff.get(l.staff) || { staff_id: l.staff, earned: 0, paid: 0, due: 0, waiting: 0, paidSides: 0, dueSides: 0, waitingSides: 0 };
    e.earned += l.amount;
    const lane = laneOf(l);
    const side = l.amount ? 1 : 0;
    if (isPaid(l)) { e.paid += l.amount; e.paidSides += side; }
    else if (lane && gateMet(l, lane)) { e.due += l.amount; e.dueSides += side; }
    else { e.waiting += l.amount; e.waitingSides += side; }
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
  other_party: string | null; // sold to (wholesale, retail) or bought from (Buy Center)
  gate_date_1: string | null; // delivered (wholesale), we paid (Buy Center) or funded (retail)
  gate_date_2: string | null; // dealer paid (wholesale)
  delivered_at: string | null;
  dealer_paid_at: string | null;
  paid_for_at: string | null;
  funded: string | null; // retail: the funded date typed on the car, or its sale paid date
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

// a negative buyer commission not taken off pay (Settings > Book Rules (Payroll))
export interface NotTakenLine {
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  staff_id: string;
  amount: number;
  sold_to: string | null;
}

export interface PayRun {
  lane: Lane;
  pay_date: string;
  scheduled_date: string;
  moved_off_weekend: boolean;
  moved_reason: string | null; // why the scheduled payday moved: "Sunday", "Thanksgiving Day", ...
  calendar_note: string; // the weekend / holiday rule in plain words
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
  upcoming: { scheduled: string; pay_date: string; moved: string | null }[];
  note: string | null;
  not_taken: NotTakenLine[];
  not_taken_total: number;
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
    // a name kept on a bonus is who it is now in People (lib/nameDirectory.ts)
    const who = foldName(r.staff_id);
    const list = out.get(who);
    if (list) list.push(a);
    else out.set(who, [a]);
  }
  return out;
}

async function loadDetails(lane: Lane): Promise<Map<string, SheetDetail>> {
  const rows = await db("pay_sheet_detail")
    .where({ lane })
    .select("staff_id", "method", "reference", db.raw("to_char(paid_date, 'YYYY-MM-DD') as paid_date"), "account_id", "email");
  return new Map(
    rows.map((r: Record<string, unknown>) => [
      foldName(r.staff_id as string),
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
  const rules = await payrollRules();
  const rule = rules.payday;
  // A scheduled payday typed as is (e.g. Sunday the 15th) is paid on the day the weekend rule moves it to.
  const payDate = payDateIn
    ? scheduledOnOrBefore(payDateIn, lane) === payDateIn
      ? shiftOffWeekend(payDateIn, rule)
      : payDateIn
    : nextPayDate(lane, today, rule);
  const scheduled = scheduledFor(payDate, lane, rule);
  const window = windowOf(scheduled, lane);
  const moved = scheduled !== payDate && shiftOffWeekend(scheduled, rule) === payDate;
  const base = {
    lane,
    pay_date: payDate,
    scheduled_date: scheduled,
    moved_off_weekend: moved,
    moved_reason: moved ? notAPayday(scheduled, rule) : null,
    calendar_note: paydayRuleText(rule),
    on_schedule: shiftOffWeekend(scheduled, rule) === payDate,
    sweep,
    window,
    gate_rule: GATE_RULES[lane],
    upcoming: upcomingPaydays(lane, today, 6, rule),
  };

  const lines = await loadBookLines();
  const people = new Map<string, PaySheet>();
  const cars = new Set<string>();
  const waiting: WaitingLine[] = [];
  const notTakenLines: NotTakenLine[] = [];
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
    if (notTaken(l, rules)) {
      notTakenLines.push({ vehicle_id: l.vehicle_id, vin: l.vin, stock_number: l.stock_number, staff_id: l.staff, amount: l.amount, sold_to: l.sold_to });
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
      gate_date_1: gateOf(l, lane) === "bc" ? l.paid_for_at : gateOf(l, lane) === "retail" ? l.funded : l.delivered_at,
      gate_date_2: gateOf(l, lane) === "wholesale" ? l.dealer_paid_at : null,
      delivered_at: l.delivered_at,
      dealer_paid_at: l.dealer_paid_at,
      paid_for_at: l.paid_for_at,
      funded: l.funded,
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

  // Retail: say plainly when the book has no retail cars at all, or when the lane is switched off.
  let note: string | null = null;
  if (lane === "retail") {
    if (!rules.retailLane) note = "The Retail lane is switched off in Settings > Book Rules (Payroll), so cars with a retail gross pay in the wholesale lane.";
    else if (!lines.some((l) => l.retail)) note = "The book has no retail data yet: no car has a RETAIL GROSS from the Stock Data upload, so there is nothing to pay in this lane.";
  }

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
    note,
    not_taken: notTakenLines.sort((a, b) => a.amount - b.amount),
    not_taken_total: round2(notTakenLines.reduce((s, n) => s + n.amount, 0)),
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
    .orWhereRaw("regexp_replace(upper(vin), '(BB[2-9]{0,1})+$', '') = ?", [baseVin(q)])
    .orWhereRaw("right(regexp_replace(upper(vin), '(BB[2-9]{0,1})+$', ''), 8) = ?", [q.replace(/(BB[2-9]{0,1})+$/, "")])
    .select("id", "vin", "stock_number");
  if (!rows.length) return { error: `No car in the book matches ${stockOrVin}.` };
  const bases = new Set(rows.map((r) => baseVin(r.vin)));
  if (bases.size > 1) return { error: `${stockOrVin} matches more than one car; enter the full VIN.` };
  // every row of that car (original and buybacks): was this person paid on any of them?
  const base = Array.from(bases)[0];
  const allRows: { id: string; vin: string; stock_number: string | null }[] = await db("vehicle")
    .whereRaw("regexp_replace(upper(vin), '(BB[2-9]{0,1})+$', '') = ?", [base])
    .select("id", "vin", "stock_number");
  const ids = new Set(allRows.map((r) => r.id));
  const lines = (await loadBookLines()).filter((l) => ids.has(l.vehicle_id) && l.staff === staff && isPaid(l));
  if (!lines.length) {
    return { error: `${staff} has never been paid on that car, so it can't be charged back. If the commission hasn't gone out, pull it instead.` };
  }
  const paidRow = allRows.find((r) => r.id === lines[0].vehicle_id) ?? allRows[0];
  return { vehicle_id: paidRow.id, vin: paidRow.vin, stock_number: paidRow.stock_number };
}
