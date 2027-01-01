import { randomUUID } from "crypto";
import type { Knex } from "knex";
import db from "./db";
import { ensureVehicleChangeTables } from "./schema";
import { ensureCostCheckTable, isLeftOut, leftOutLines } from "./costsToCheck";
import { lineKey, setPayments, type Payment, type PaymentChange } from "./costPayments";

// Payment Review: recon jobs Fleet Command has approved for payment and not marked paid, while the car's recon in the
// book comes from the sheet. Each pull keeps those jobs here (saveReconJobs); answers are not sent to Fleet Command (that
// is its own tab, lib/fleetCommandPayments.ts).
//   Clear matches   the car has a paid line of the same amount for every such job: confirmed in bulk.
//                   One line can cover several jobs: the sheet often has one $300 line for two $150 jobs of one vendor.
//   Needs a look    everything else: the line is not paid, the amount or the vendor differs, or more jobs than paid lines.
// An answer is kept with the amount it was given for: if Fleet Command changes the amount, the job comes back.
// A job whose own Fleet Command line is in the book is not listed: it is paid on Recon > Sheet view like any other.

let ensured: Promise<void> | null = null;
export function ensurePaymentReviewTables(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await db.raw(`
        CREATE TABLE IF NOT EXISTS fc_recon_job (
          line_id text PRIMARY KEY,
          vehicle_id uuid REFERENCES vehicle(id) ON DELETE SET NULL,
          vin text, stock_number text, category text, book text NOT NULL, vendor text,
          amount numeric NOT NULL, job_date date, paid boolean NOT NULL DEFAULT false,
          pulled_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS payment_review_answer (
          line_id text PRIMARY KEY,
          answer text NOT NULL,      -- line | added | nothing | review (sent to Needs a look)
          amount numeric NOT NULL,
          line_key text,             -- the cost line it is, as lib/costPayments.ts knows lines
          line_text text,
          clear boolean NOT NULL DEFAULT false,
          note text,
          answered_by text,
          answered_at timestamptz NOT NULL DEFAULT now()
        );
      `);
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

interface PulledCar {
  vin: string | null;
  stockNumber: string | null;
  lines: { id: string; kind: string; category: string | null; vendor: string | null; amount: number; date: string | null; approved: boolean; paid: boolean }[];
}
// every pull sends every car, so the list is written whole each time
export async function saveReconJobs(trx: Knex.Transaction, cars: PulledCar[], findRow: (car: never) => string | null): Promise<void> {
  const rows = new Map<string, Record<string, unknown>>();
  for (const car of cars) {
    for (const l of Array.isArray(car.lines) ? car.lines : []) {
      if (!l?.id || !String(l.kind).startsWith("recon") || !l.approved) continue;
      rows.set(l.id, {
        line_id: l.id, vehicle_id: findRow(car as never), vin: car.vin || null, stock_number: car.stockNumber || null, category: l.category || null,
        book: l.kind === "recon_retail" ? "retail" : "ws", vendor: l.vendor || null, amount: Number(l.amount) || 0, job_date: l.date || null, paid: !!l.paid,
      });
    }
  }
  await trx("fc_recon_job").del();
  if (rows.size) await trx.batchInsert("fc_recon_job", [...rows.values()], 500);
}

export interface ReviewLine {
  id: string;
  taken: boolean; // another job was already answered with it
  sameVendor: boolean;
  vendor: string | null;
  what: string | null;
  amount: number;
  date: string | null;
  check_number: string | null;
  paid_date: string | null;
}
export type Why = "nodate" | "unpaid" | "near" | "vendor" | "amount" | "shared" | "nocar" | "sent";
export interface ReviewJob {
  id: string;
  vehicle_id: string | null;
  vin: string | null;
  stock_number: string | null;
  job: string;
  vendor: string | null;
  amount: number;
  date: string | null;
  sameVendor: boolean;
  together: number; // how many jobs the line covers together (1 = just this one)
  match: ReviewLine | null; // the line it is, or looks like
  why: Why | null; // null on a clear match
  lines: ReviewLine[]; // the car's recon lines, to choose from (Needs a look only)
}
export interface DoneJob extends Omit<ReviewJob, "match" | "why" | "lines" | "sameVendor" | "together"> {
  answer: "line" | "added" | "nothing";
  line: string | null;
  line_check: string | null;
  line_paid: string | null;
  line_gone: boolean;
  clear: boolean;
  note: string | null;
  by: string | null;
  at: string;
}

const words = (s: string | null) => (s || "").toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(" ").filter((w) => w.length > 2);
// "BUFF CO LLC" and "Buff Co Phoenix": the same main name, or one that starts the other. Words that say what kind of shop it is
// don't count: "Shalom Auto Detailing" is not "Total Precision Detailing".
const COMMON = /^(LLC|INC|THE|AND|AUTO|AUTOMOTIVE|COMPANY|CORP|GROUP|SERVICE|REPAIR|CAR|SHOP|CARE|DETAIL|DETAILING|DETAILLING|GLASS|WINDSHIELD|MIRROR|TIRE|WHEEL|RIM|BUMPER|BODY|COLLISION|RECON|PDR|DENT|PAINT|MOBILE|MOTOR|SPORT|AUDIO|VIDEO|MECHANICAL|FLEET|SOLUTION|FORD|TOYOTA|CHEVROLET|CHEVY|HONDA|NISSAN|CDJR)S?$/;
const sameWord = (x: string, y: string) => x === y || `${x}S` === y || `${y}S` === x || (Math.min(x.length, y.length) > 4 && (x.startsWith(y) || y.startsWith(x)));
export function similarVendor(a: string | null, b: string | null): boolean {
  // "Tiremasters" and "TIRE MASTER'S"
  const [x1, y1] = [words(a).join(""), words(b).join("")];
  if (Math.min(x1.length, y1.length) > 5 && (x1.startsWith(y1) || y1.startsWith(x1))) return true;
  const A = words(a).filter((w) => !COMMON.test(w));
  const B = words(b).filter((w) => !COMMON.test(w));
  // "K&L" and "K&L Auto Body", "RG PDR": only two letters to go by
  const first = (s: string | null) => (s || "").toUpperCase().replace(/[^A-Z0-9 ]/g, "").trim().split(" ")[0];
  if (!A.length || !B.length) return first(a).length === 2 && first(a) === first(b);
  return sameWord(A[0], B[0]); // the main name: "Total Precision" is not "Precision Toyota"
}
const cents = (v: unknown) => Math.round(Number(v) * 100);
const label = (s: string | null) => (s || "recon").replace(/(^|_)([a-z])/g, (_m, sp, c) => (sp ? " " : "") + c.toUpperCase());

interface JobRow { line_id: string; vehicle_id: string | null; vin: string | null; stock_number: string | null; category: string | null; book: string; vendor: string | null; amount: string; date: string | null; paid: boolean }
interface LineRow { id: string; vehicle_id: string; cost_type: string; description: string | null; vendor: string | null; amount: string; invoice_number: string | null; line_date: unknown; source_event_id: string | null; check_number: string | null; d: string | null; pd: string | null }
interface AnswerRow { line_id: string; answer: "line" | "added" | "nothing" | "review"; amount: string; line_key: string | null; line_text: string | null; clear: boolean; note: string | null; answered_by: string | null; answered_at: Date }

const asLine = (l: LineRow, vendor: string | null, taken = false): ReviewLine => ({ id: l.id, taken, sameVendor: similarVendor(l.vendor, vendor), vendor: l.vendor, what: l.description, amount: Number(l.amount), date: l.d, check_number: l.check_number, paid_date: l.pd });
export const lineText = (l: LineRow) => [Number(l.amount).toFixed(2), l.vendor, l.description, l.d].filter(Boolean).join(" · ");

// The same vendor under two names ("Bad Apple Motor Sports" here, the owner's name on the sheet). Taken as the same only on
// strong evidence: on cars with no line under the job's own vendor name, one other name has the exact amount on 3 cars or
// more AND for 3 different amounts or more. One usual price that two shops share (a $125 detail, a $125 inspection) is not that.
export function otherNames(jobs: { vehicle_id: string | null; vendor: string | null; amount: unknown }[], lines: { vehicle_id: string; vendor: string | null; amount: unknown }[]): (job: string | null, line: string | null) => boolean {
  const key = (v: string | null) => (v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const byCar = new Map<string, typeof lines>();
  for (const l of lines) byCar.set(l.vehicle_id, [...(byCar.get(l.vehicle_id) ?? []), l]);
  const pairs = new Map<string, Map<string, { cars: Set<string>; amounts: Set<number> }>>();
  for (const j of jobs) {
    const v = key(j.vendor);
    const car = (j.vehicle_id && byCar.get(j.vehicle_id)) || [];
    if (!v || car.some((l) => similarVendor(l.vendor, j.vendor))) continue;
    for (const l of car) {
      if (cents(l.amount) !== cents(j.amount) || !key(l.vendor)) continue;
      const mine = pairs.get(v) ?? new Map<string, { cars: Set<string>; amounts: Set<number> }>();
      const p = mine.get(key(l.vendor)) ?? { cars: new Set<string>(), amounts: new Set<number>() };
      p.cars.add(j.vehicle_id!);
      p.amounts.add(cents(j.amount));
      pairs.set(v, mine.set(key(l.vendor), p));
    }
  }
  const alias = new Map<string, string>();
  for (const [v, mine] of pairs) {
    const [best, next] = [...mine].sort((x, y) => y[1].cars.size - x[1].cars.size);
    if (best[1].cars.size >= 3 && best[1].amounts.size >= 3 && best[1].cars.size > 2 * (next?.[1].cars.size ?? 0)) alias.set(v, best[0]);
  }
  return (job, line) => !!line && alias.get(key(job)) === key(line);
}

// Which line of the same amount each open job is. Jobs and lines pair one to one within a car and amount.
// Clear only when there is no doubt: that vendor has a paid line for every such job. A line of another vendor is only ever
// shown, last: many small bills cost the same.
type Same = (job: string | null, line: string | null) => boolean;
export function matchJobs<J extends { vendor: string | null }, L extends { vendor: string | null; pd: string | null }>(jobs: J[], lines: L[], same: Same = similarVendor) {
  const out = new Map<J, { line: L; clear: boolean }>();
  const left = new Set(lines);
  const take = (j: J, l: L | undefined, clear: boolean) => {
    if (!l) return;
    out.set(j, { line: l, clear });
    left.delete(l);
  };
  const paid = lines.filter((l) => l.pd);
  const sure = jobs.filter((j) => {
    const mine = paid.filter((l) => same(j.vendor, l.vendor));
    return mine.length > 0 && jobs.filter((o) => mine.some((l) => same(o.vendor, l.vendor))).length <= mine.length;
  });
  for (const j of sure) take(j, [...left].find((l) => l.pd && same(j.vendor, l.vendor)), true);
  for (const paidToo of [false, true]) for (const j of jobs) if (!out.has(j)) take(j, [...left].find((l) => (paidToo || !l.pd) && same(j.vendor, l.vendor)), false);
  for (const j of jobs) if (!out.has(j)) take(j, [...left][0], false);
  return out;
}

// The vendor's line for a job when the amount is not the same: often one bill for several jobs, or with something added.
// Their only line on the car, or the only one that says this kind of work.
const WORK: Record<string, RegExp> = {
  detail: /DETAIL|WASH/i, touchup: /TOUCH/i, bodyshop: /BODY|BUMPER|PAINT|FENDER|DOOR|HOOD/i, pdr: /PDR|DENT|HAIL/i, tires: /TIRE/i, wheels: /WHEEL|RIM/i,
  windshield: /WINDSHIELD|GLASS/i, interior: /INTERIOR|SEAT|CARPET/i,
};
export function nearLine<L extends { vendor: string | null; description: string | null }>(job: { vendor: string | null; category: string | null }, lines: L[], same: Same = similarVendor): L | null {
  const mine = lines.filter((l) => same(job.vendor, l.vendor));
  if (mine.length === 1) return mine[0];
  const work = WORK[job.category ?? ""];
  const fits = work ? mine.filter((l) => work.test(l.description ?? "")) : [];
  return fits.length === 1 ? fits[0] : null;
}

// Jobs still without a line: all of one vendor's on the car, when they add up to exactly one of that vendor's free lines.
export function matchTogether<J extends { vendor: string | null; amount: unknown }, L extends { vendor: string | null; amount: unknown; pd: string | null }>(jobs: J[], lines: L[], same: Same = similarVendor) {
  const out = new Map<J, { line: L; clear: boolean; together: number }>();
  const free = new Set(lines);
  const seen = new Set<J>();
  for (const j of jobs) {
    if (seen.has(j)) continue;
    const mine = jobs.filter((o) => !seen.has(o) && (o === j || similarVendor(o.vendor, j.vendor)));
    for (const o of mine) seen.add(o);
    if (mine.length < 2) continue;
    const sum = mine.reduce((t, o) => t + cents(o.amount), 0);
    const fits = [...free].filter((l) => cents(l.amount) === sum && same(j.vendor, l.vendor));
    const line = fits.find((l) => l.pd) ?? fits[0];
    if (!line) continue;
    free.delete(line);
    for (const o of mine) out.set(o, { line, clear: !!line.pd, together: mine.length });
  }
  return out;
}

export async function paymentReview(q: Knex | Knex.Transaction = db) {
  await ensurePaymentReviewTables();
  await ensureCostCheckTable();
  const out = await leftOutLines(q); // answered on Costs to check
  const jobs: JobRow[] = (await q("fc_recon_job").select("*", q.raw("to_char(job_date,'YYYY-MM-DD') as date")).orderBy(["job_date", "line_id"])).filter((j: JobRow) => !isLeftOut(out, j.line_id, j.amount));
  const answers = new Map<string, AnswerRow>((await q("payment_review_answer")).map((a: AnswerRow) => [a.line_id, a]));
  const all: LineRow[] = await q("vehicle_cost_line")
    .whereIn("cost_type", ["pdi", "retail_pdi"])
    .whereIn("vehicle_id", q("fc_recon_job").whereNotNull("vehicle_id").select("vehicle_id"))
    .select("*", q.raw("to_char(line_date,'YYYY-MM-DD') as d"), q.raw("to_char(paid_date,'YYYY-MM-DD') as pd"))
    .orderBy(["line_date", "id"]);
  const inBook = new Set(all.filter((l) => l.source_event_id?.startsWith("fc:")).map((l) => l.source_event_id));
  const lines = all.filter((l) => !l.source_event_id?.startsWith("fc:"));
  const byCar = new Map<string, LineRow[]>();
  for (const l of lines) byCar.set(l.vehicle_id, [...(byCar.get(l.vehicle_id) ?? []), l]);
  // two lines can say exactly the same thing, so a key can hold more than one
  const byKey = new Map<string, LineRow[]>();
  for (const l of lines) byKey.set(lineKey(l), [...(byKey.get(lineKey(l)) ?? []), l]);

  const alias = otherNames(jobs, lines);
  const same: Same = (job, line) => similarVendor(line, job) || alias(job, line);
  const answered = new Map<LineRow, number>(); // how much of a line the jobs already answered with it add up to
  const clear: ReviewJob[] = [];
  const review: ReviewJob[] = [];
  const done: DoneJob[] = [];
  const claimed = new Set<LineRow>();
  const rest: JobRow[] = [];
  const base = (j: JobRow) => ({ id: j.line_id, vehicle_id: j.vehicle_id, vin: j.vin, stock_number: j.stock_number, job: `${label(j.category)}${j.book === "retail" ? " (retail)" : ""}`, vendor: j.vendor, amount: Number(j.amount), date: j.date });
  for (const j of jobs) {
    const a = answers.get(j.line_id);
    const good = a && a.answer !== "review" && cents(a.amount) === cents(j.amount) ? a : null;
    if (!good) {
      if (!inBook.has(j.line_id)) rest.push(j);
      continue;
    }
    const line = good.line_key ? (byKey.get(good.line_key)?.find((l) => !claimed.has(l)) ?? byKey.get(good.line_key)?.[0]) : undefined; // one line can be several jobs
    if (line) {
      claimed.add(line);
      answered.set(line, (answered.get(line) ?? 0) + cents(j.amount));
    }
    if (j.paid) continue;
    done.push({
      ...base(j), answer: good.answer as DoneJob["answer"], line: good.line_text, line_check: line?.check_number ?? null, line_paid: line?.pd ?? null,
      line_gone: !!good.line_key && !line, clear: good.clear, note: good.note, by: good.answered_by, at: new Date(good.answered_at).toISOString(),
    });
  }

  const cars = new Map<string, JobRow[]>();
  for (const j of rest) cars.set(j.vehicle_id ?? j.line_id, [...(cars.get(j.vehicle_id ?? j.line_id) ?? []), j]);
  for (const mine of cars.values()) {
    const car = mine[0].vehicle_id ? (byCar.get(mine[0].vehicle_id) ?? []) : [];
    const free = car.filter((l) => !claimed.has(l));
    const found = new Map<JobRow, { line: LineRow; clear: boolean; together?: number }>();
    for (const amount of new Set(mine.map((j) => cents(j.amount)))) {
      for (const [j, m] of matchJobs(mine.filter((j) => cents(j.amount) === amount), free.filter((l) => cents(l.amount) === amount), same)) found.set(j, m);
    }
    const used = new Set([...found.values()].map((m) => m.line));
    for (const [j, m] of matchTogether(mine.filter((j) => !found.has(j) && !j.paid), free.filter((l) => !used.has(l)), same)) found.set(j, m);
    // another vendor's line, or none: look for this vendor's own line with another amount (one already answered only if the
    // jobs on it leave room for this one)
    const exact = new Set([...found.values()].filter((m) => m.clear).map((m) => m.line));
    const near = new Set<JobRow>();
    for (const j of mine) {
      const m = found.get(j);
      if (m && same(j.vendor, m.line.vendor)) continue;
      const l = nearLine(j, car.filter((x) => !exact.has(x) && (!claimed.has(x) || (answered.get(x) ?? 0) + cents(j.amount) <= cents(x.amount))), same);
      if (!l || cents(l.amount) === cents(j.amount)) continue;
      found.set(j, { line: l, clear: false });
      near.add(j);
    }
    for (const j of mine) {
      if (j.paid) continue; // Fleet Command already has it paid: it only uses up its line
      const m = found.get(j);
      const sent = answers.get(j.line_id)?.answer === "review";
      const row: ReviewJob = { ...base(j), sameVendor: !!m && similarVendor(m.line.vendor, j.vendor), together: m?.together ?? 1, match: m ? asLine(m.line, j.vendor) : null, why: null, lines: [] };
      if (m?.clear && !sent) {
        clear.push(row);
        continue;
      }
      // a job without a line, though the car has lines of that amount: others took them
      const shared = mine.some((o) => o !== j && cents(o.amount) === cents(j.amount) && found.has(o));
      row.why = !j.vehicle_id ? "nocar" : sent ? "sent" : !m ? (shared ? "shared" : "amount") : near.has(j) ? "near" : !same(j.vendor, m.line.vendor) ? "vendor" : m.line.pd ? "shared" : m.line.check_number ? "nodate" : "unpaid";
      row.lines = car.map((l) => asLine(l, j.vendor, claimed.has(l))).sort((x, y) => Number(y.sameVendor) - Number(x.sameVendor));
      review.push(row);
    }
  }
  const at = await q("fc_recon_job").max("pulled_at as at").first();
  return { clear, review, done: done.sort((a, b) => b.at.localeCompare(a.at)), updatedAt: at?.at ? new Date(at.at).toISOString() : null };
}

export type ReviewResult = { ok: true; count: number; changes: PaymentChange[] } | { ok: false; status: number; message: string; needsReason?: boolean };
const no = (status: number, message: string): ReviewResult => ({ ok: false, status, message });
const MOVED = "This list has changed since it was opened. Refresh the page, then try again. Nothing was saved.";

interface Answer { line_id: string; answer: AnswerRow["answer"]; amount: number; line_key?: string | null; line_text?: string | null; clear?: boolean; note?: string | null; answered_by: string | null }
const keep = async (q: Knex | Knex.Transaction, rows: Answer[]) => {
  for (let i = 0; i < rows.length; i += 500) {
    await q("payment_review_answer")
      .insert(rows.slice(i, i + 500).map((r) => ({ line_key: null, line_text: null, clear: false, note: null, ...r, answered_at: new Date() })))
      .onConflict("line_id").merge();
  }
};
const lineRow = async (q: Knex | Knex.Transaction, ids: string[]): Promise<Map<string, LineRow>> =>
  new Map((await q("vehicle_cost_line").whereIn("id", ids).select("*", q.raw("to_char(line_date,'YYYY-MM-DD') as d"), q.raw("to_char(paid_date,'YYYY-MM-DD') as pd"))).map((l: LineRow) => [l.id, l]));
const change = (j: { vehicle_id: string | null; vin: string | null; stock_number: string | null; job: string; vendor: string | null; amount: number }, text: string): PaymentChange => ({
  vehicleId: j.vehicle_id ?? "", vin: j.vin ?? "", stock: j.stock_number, text: `${j.job} ${j.amount.toFixed(2)}${j.vendor ? ` · ${j.vendor}` : ""}: ${text}`,
});

// Clear matches: confirm them (worked out again now, so nothing that has stopped being clear slips through), or send them to Needs a look
export async function confirmClear(ids: string[], send: boolean, by: string | null): Promise<ReviewResult> {
  return db.transaction(async (trx): Promise<ReviewResult> => {
    const want = new Set(ids);
    const jobs = (await paymentReview(trx)).clear.filter((j) => want.has(j.id));
    if (jobs.length !== want.size) return no(409, MOVED);
    const lines = await lineRow(trx, jobs.map((j) => j.match!.id));
    await keep(trx, jobs.map((j) => {
      const l = lines.get(j.match!.id)!;
      return send ? { line_id: j.id, answer: "review", amount: j.amount, answered_by: by } : { line_id: j.id, answer: "line", amount: j.amount, line_key: lineKey(l), line_text: lineText(l), clear: true, answered_by: by };
    }));
    return { ok: true, count: jobs.length, changes: jobs.map((j) => change(j, send ? "sent to Needs a look" : "confirmed as already paid")) };
  });
}

// Needs a look: these jobs are the line shown beside each. With a payment, it is typed on every one of those lines.
export async function settle(ids: string[], payment: Payment | null, o: { by: string | null; reason: string; mayChangeSheet: boolean }): Promise<ReviewResult> {
  const want = new Set(ids);
  const jobs = (await paymentReview()).review.filter((j) => want.has(j.id));
  if (jobs.length !== want.size) return no(409, MOVED);
  const bare = jobs.find((j) => !j.match);
  if (bare) return no(400, `${bare.stock_number || bare.vin} has no line with that amount. Open it on its own. Nothing was saved.`);
  const doubt = jobs.find((j) => j.why === "vendor" || (j.why === "sent" && !j.sameVendor));
  if (doubt) return no(400, `${doubt.stock_number || doubt.vin}: that line is another vendor's. Open it on its own. Nothing was saved.`);
  if (payment && jobs.some((j) => j.match!.paid_date)) return no(400, "Some of these lines are already paid. Use \"Right line\" for them. Nothing was saved.");
  return toLines(jobs.map((j) => ({ j, lineId: j.match!.id })), payment, o);
}

async function toLines(pairs: { j: ReviewJob; lineId: string }[], payment: Payment | null, o: { by: string | null; reason: string; mayChangeSheet: boolean }): Promise<ReviewResult> {
  let changes: PaymentChange[] = [];
  if (payment) {
    const r = await setPayments("recon", [...new Set(pairs.map((p) => p.lineId))], payment, o);
    if (!r.ok) return r;
    changes = r.changes;
  }
  const lines = await lineRow(db, pairs.map((p) => p.lineId));
  if (pairs.some((p) => !lines.has(p.lineId))) return no(409, MOVED);
  await keep(db, pairs.map(({ j, lineId }) => ({ line_id: j.id, answer: "line", amount: j.amount, line_key: lineKey(lines.get(lineId)!), line_text: lineText(lines.get(lineId)!), note: o.reason || null, answered_by: o.by })));
  return { ok: true, count: pairs.length, changes: [...changes, ...pairs.map(({ j, lineId }) => change(j, `is the line ${lineText(lines.get(lineId)!)}`))] };
}

// Needs a look, one job: pick its line, add it as a new cost line, or nothing to pay
export async function answerJob(
  id: string,
  a: { choice: "line" | "add" | "nothing"; lineId?: string; payment: Payment | null; note: string },
  o: { by: string | null; reason: string; mayChangeSheet: boolean },
): Promise<ReviewResult> {
  await ensureVehicleChangeTables();
  const j = (await paymentReview()).review.find((x) => x.id === id);
  if (!j) return no(409, MOVED);
  if (a.choice === "nothing") {
    if (a.note.length < 3) return no(400, "Say why there is nothing to pay");
    await keep(db, [{ line_id: j.id, answer: "nothing", amount: j.amount, note: a.note, answered_by: o.by }]);
    return { ok: true, count: 1, changes: [change(j, `nothing to pay (${a.note})`)] };
  }
  if (!j.vehicle_id) return no(400, "This car is not in Stock Data. Add the car first.");
  if (a.choice === "line") {
    if (!j.lines.some((l) => l.id === a.lineId)) return no(409, MOVED);
    return toLines([{ j, lineId: a.lineId! }], a.payment, o);
  }
  if (a.payment?.check_number && !a.payment.paid_date) return no(400, "Pick the paid date too. Nothing was saved.");
  return db.transaction(async (trx): Promise<ReviewResult> => {
    const key = `hand:${randomUUID()}`;
    await trx("vehicle_cost_line").insert({
      vehicle_id: j.vehicle_id, cost_type: j.id.endsWith(":retail") ? "retail_pdi" : "pdi", description: j.job, amount: j.amount, line_date: j.date, vendor: j.vendor,
      check_number: a.payment?.check_number ?? null, paid_date: a.payment?.paid_date ?? null, payment_id: null, source_event_id: key,
    });
    const text = [j.amount.toFixed(2), j.vendor, j.job, j.date].filter(Boolean).join(" · ");
    await trx("vehicle_change").insert({ vehicle_id: j.vehicle_id, field: "cost_line", old_value: null, new_value: `Recon line ${text}`, source: "hand", changed_by: o.by, reason: "Added from Payment Review" });
    await keep(trx, [{ line_id: j.id, answer: "added", amount: j.amount, line_key: key, line_text: text, note: a.note || null, answered_by: o.by }]);
    return { ok: true, count: 1, changes: [change(j, "added to the car as a new cost line")] };
  });
}

// Take answers back. A line added here is removed again; a check number typed on a line stays on it.
export async function undoAnswers(ids: string[], by: string | null, mayClear: boolean): Promise<ReviewResult> {
  await ensurePaymentReviewTables();
  await ensureVehicleChangeTables();
  return db.transaction(async (trx): Promise<ReviewResult> => {
    const rows: AnswerRow[] = await trx("payment_review_answer").whereIn("line_id", ids).whereNot({ answer: "review" }).forUpdate();
    if (rows.length !== ids.length) return no(409, MOVED);
    if (!mayClear && rows.some((r) => r.clear)) return no(403, "You can't undo a clear match. Nothing was saved.");
    const changes: PaymentChange[] = [];
    for (const r of rows) {
      const job = await trx("fc_recon_job").where({ line_id: r.line_id }).first();
      if (r.answer === "added" && r.line_key) {
        const line = await trx("vehicle_cost_line").where({ source_event_id: r.line_key }).first();
        if (line?.payment_id) return no(400, "The line added for it is on a payment, so it stays. Nothing was saved.");
        if (line) {
          await trx("vehicle_cost_line").where({ id: line.id }).del();
          await trx("vehicle_change").insert({ vehicle_id: line.vehicle_id, field: "cost_line", old_value: `Recon line ${r.line_text}`, new_value: null, source: "hand", changed_by: by, reason: "Payment Review answer undone" });
        }
      }
      if (job) changes.push(change({ ...job, job: label(job.category), amount: Number(job.amount) }, "answer undone"));
    }
    await trx("payment_review_answer").whereIn("line_id", ids).del();
    return { ok: true, count: rows.length, changes };
  });
}
