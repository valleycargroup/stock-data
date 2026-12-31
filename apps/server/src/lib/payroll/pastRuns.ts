import db from "../db";
import { foldName } from "../nameFold";
import { ensurePayrollRunTables, round2, type Lane } from "./schema";
import { laneOf, loadBookLines, roleOf } from "./bookLines";

// ---------------------------------------------------------------------------------------------
// runs already paid (his lookback): every commission paid date in the book, plus every run closed here

export interface PastRunSummary {
  date: string;
  lines: number;
  total: number;
  closed_runs: { id: string; lane: Lane; total: number; closed_by: string | null; closed_at: string }[];
}

export async function listPastRuns(limit: number): Promise<PastRunSummary[]> {
  await ensurePayrollRunTables();
  const lines = await loadBookLines();
  const runs = await db("pay_run").select("id", "lane", "total", "closed_by", "closed_at", db.raw("to_char(pay_date, 'YYYY-MM-DD') as pay_date"));
  const adjByRun = await db("pay_run_line").whereNot("kind", "commission").groupBy("pay_run_id").select("pay_run_id", db.raw("count(*)::int as n"), db.raw("sum(amount) as amt"));
  const byDate = new Map<string, PastRunSummary>();
  const get = (d: string) => {
    let e = byDate.get(d);
    if (!e) {
      e = { date: d, lines: 0, total: 0, closed_runs: [] };
      byDate.set(d, e);
    }
    return e;
  };
  for (const l of lines) {
    const d = l.paid_at ?? l.paid_here;
    if (!d || !l.amount || !l.staff) continue;
    const e = get(d);
    e.lines++;
    e.total += l.amount;
  }
  for (const r of runs) {
    const e = get(r.pay_date);
    e.closed_runs.push({ id: r.id, lane: r.lane, total: Number(r.total), closed_by: r.closed_by, closed_at: new Date(r.closed_at).toISOString() });
    const a = adjByRun.find((x: { pay_run_id: string }) => x.pay_run_id === r.id);
    if (a) {
      e.lines += Number(a.n);
      e.total += Number(a.amt);
    }
  }
  return Array.from(byDate.values())
    .filter((e) => e.lines)
    .map((e) => ({ ...e, total: round2(e.total) }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, limit);
}

export interface PastSheet {
  staff_id: string;
  lines: { kind: string; vehicle_id: string | null; vin: string | null; stock_number: string | null; role: string; sold_to: string | null; delivered_at: string | null; dealer_paid_at: string | null; amount: number; reason: string | null }[];
  total: number;
  payment: { method: string; reference: string | null; paid_date: string | null; account: string | null; email: string | null; lane: Lane } | null;
}

// One paid date, in the shape it went out in. Car lines come from the book's paid dates (the only
// record a run happened before Stock Data could close one); bonuses, chargebacks and payment
// details exist only for runs closed here.
export async function pastRun(date: string): Promise<{ date: string; sheets: PastSheet[]; total: number; lines: number; closed_here: boolean }> {
  await ensurePayrollRunTables();
  const lines = await loadBookLines();
  const people = new Map<string, PastSheet>();
  const slot = (n: string) => {
    let p = people.get(n);
    if (!p) {
      p = { staff_id: n, lines: [], total: 0, payment: null };
      people.set(n, p);
    }
    return p;
  };
  for (const l of lines) {
    if ((l.paid_at ?? l.paid_here) !== date || !l.amount || !l.staff) continue;
    const p = slot(l.staff);
    p.lines.push({ kind: "commission", vehicle_id: l.vehicle_id, vin: l.vin, stock_number: l.stock_number, role: roleOf(l.commission_type), sold_to: laneOf(l) === "bc" ? l.from_raw : l.sold_to, delivered_at: l.delivered_at, dealer_paid_at: l.dealer_paid_at, amount: l.amount, reason: null });
    p.total += l.amount;
  }
  const runs = await db("pay_run").whereRaw("pay_date = ?::date", [date]).select("id", "lane");
  if (runs.length) {
    const runIds = runs.map((r: { id: string }) => r.id);
    const adj = await db("pay_run_line").whereIn("pay_run_id", runIds).whereNot("kind", "commission").select("*");
    for (const a of adj) {
      const p = slot(foldName(a.staff_id));
      p.lines.push({ kind: a.kind, vehicle_id: a.vehicle_id, vin: a.vin, stock_number: a.stock_number, role: a.kind, sold_to: null, delivered_at: null, dealer_paid_at: null, amount: Number(a.amount), reason: a.reason });
      p.total += Number(a.amount);
    }
    const sheets = await db("pay_run_sheet").whereIn("pay_run_id", runIds).select("*", db.raw("to_char(paid_date, 'YYYY-MM-DD') as paid_date_s"));
    for (const s of sheets) {
      const p = people.get(foldName(s.staff_id));
      const lane = runs.find((r: { id: string; lane: Lane }) => r.id === s.pay_run_id)?.lane ?? "wholesale";
      if (p) p.payment = { method: s.method, reference: s.reference, paid_date: s.paid_date_s, account: s.account_label, email: s.email, lane };
    }
  }
  const list = Array.from(people.values())
    .map((p) => ({ ...p, total: round2(p.total), lines: p.lines.sort((a, b) => b.amount - a.amount) }))
    .sort((a, b) => b.total - a.total);
  return { date, sheets: list, total: round2(list.reduce((s, p) => s + p.total, 0)), lines: list.reduce((s, p) => s + p.lines.length, 0), closed_here: runs.length > 0 };
}
