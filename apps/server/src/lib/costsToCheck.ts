import type { Knex } from "knex";
import db from "./db";
import { ensureVehicleChangeTables } from "./schema";
import { baseVin } from "./vin";

// Payment Review > Costs to check: cost lines Fleet Command added to the book that look wrong.
//   double        the sheet has the same amount on the same car (or its buyback row) under another kind of transport
//   placeholder   $1 or less, typed in Fleet Command because it asks for a price
//   date          a date well in the future, so the year was typed wrong; only Fleet Command can correct it
// "keep" takes a line off the list. "out" takes it out of the book: every pull leaves it out (lib/fleetCommandCosts.ts)
// for as long as Fleet Command sends that amount. A new amount makes it a new question. Nothing is sent to Fleet Command.

let ensured: Promise<void> | null = null;
export function ensureCostCheckTable(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await db.raw(`
        CREATE TABLE IF NOT EXISTS fc_cost_answer (
          line_id text PRIMARY KEY,
          answer text NOT NULL,     -- keep | out
          why text NOT NULL,
          amount numeric NOT NULL,
          line jsonb NOT NULL,      -- the cost line as it was, to put back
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

export type CostWhy = "double" | "placeholder" | "date";
export interface CostToCheck {
  id: string; // Fleet Command's line id
  vehicle_id: string;
  vin: string | null;
  stock_number: string | null;
  kind: string;
  vendor: string | null;
  amount: number;
  date: string | null;
  why: CostWhy;
  other: string | null; // the line it looks the same as
}
export interface CostAnswered extends Omit<CostToCheck, "other"> {
  answer: "keep" | "out";
  by: string | null;
  at: string;
}

const KIND: Record<string, string> = { pdi: "Recon", retail_pdi: "Recon (retail)", transport_in: "Inbound transport", transport_out: "Outbound transport", other: "Kicked transport" };
const cents = (v: unknown) => Math.round(Number(v) * 100);
const isKicked = (l: { cost_type: string; description: string | null }) => l.cost_type === "other" && (l.description ?? "").startsWith("[KICKED]");
const isTransport = (l: { cost_type: string; description: string | null }) => l.cost_type === "transport_in" || l.cost_type === "transport_out" || isKicked(l);

// The same carrier, without the words most carriers have ("Campos Auto Transport" is not "Gibbs Transport")
const CARRIER_WORDS = /^(TRANS|TRANSPORT|TRANSPORTS|TRANSPORTATION|TRUCKING|FREIGHT|LOGISTICS|HAUL|HAULING|CARRIER|CARRIERS|GROUP|CORP|CORPORATION|ENTERPRISES|AUTO|AUTOS|CAR|CARS|LLC|INC|THE|AND|SERVICE|SERVICES)$/;
const names = (s: string | null) => (s || "").toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(" ").filter((w) => w.length > 2 && !CARRIER_WORDS.test(w));
export const sameCarrier = (a: string | null, b: string | null) => {
  const B = new Set(names(b));
  return names(a).some((w) => B.has(w));
};
const daysApart = (a: string | null, b: string | null) => (a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 86400000 : Infinity);
const NEAR = 15; // days
const AHEAD = 60; // a date further ahead than this is a wrong year

export interface CheckLine { id: string; source_event_id: string | null; vehicle_id: string; cost_type: string; description: string | null; vendor: string | null; amount: unknown; d: string | null }

// Why a Fleet Command line needs a look. `others`: the car's lines that did not come from Fleet Command, its buyback rows' too.
export function costWhy(f: CheckLine, others: CheckLine[], today: string): { why: CostWhy; other: CheckLine | null } | null {
  if (cents(f.amount) <= 100) return { why: "placeholder", other: null };
  if (isTransport(f)) {
    const other = others.find(
      (s) =>
        cents(s.amount) === cents(f.amount) && isTransport(s) && daysApart(s.d, f.d) <= NEAR &&
        (s.vehicle_id !== f.vehicle_id || s.cost_type !== f.cost_type) && (sameCarrier(s.vendor, f.vendor) || isKicked(s)),
    );
    if (other) return { why: "double", other };
  }
  if (f.d && Date.parse(f.d) - Date.parse(today) > AHEAD * 86400000) return { why: "date", other: null };
  return null;
}

interface AnswerRow { line_id: string; answer: "keep" | "out"; why: CostWhy; amount: string; line: CheckLine & { line_date: string | null }; answered_by: string | null; answered_at: Date }
type Q = Knex | Knex.Transaction;

// the lines to leave out of the book, with the amount each was answered for
export async function leftOutLines(q: Q): Promise<Map<string, number>> {
  return new Map((await q("fc_cost_answer").where({ answer: "out" }).select("line_id", "amount")).map((a: { line_id: string; amount: string }) => [a.line_id, cents(a.amount)]));
}
export const isLeftOut = (out: Map<string, number>, id: string, amount: unknown) => out.get(id) === cents(amount);

export async function costsToCheck(q: Q = db): Promise<{ open: CostToCheck[]; answered: CostAnswered[] }> {
  await ensureCostCheckTable();
  const pick = () => q("vehicle_cost_line").select("id", "source_event_id", "vehicle_id", "cost_type", "description", "vendor", "amount", q.raw("to_char(line_date,'YYYY-MM-DD') as d"));
  const lines: CheckLine[] = await pick().where("source_event_id", "like", "fc:%").orderBy(["line_date", "id"]);
  const answers: AnswerRow[] = await q("fc_cost_answer");
  const byId = new Map(answers.map((a) => [a.line_id, a]));
  const cars: { id: string; vin: string | null; stock_number: string | null }[] = await q("vehicle").select("id", "vin", "stock_number");
  const car = new Map(cars.map((c) => [c.id, c]));
  const base = (id: string) => baseVin((car.get(id)?.vin || "").trim().toUpperCase()) || id;
  const theirs: CheckLine[] = lines.length
    ? await pick().whereIn("cost_type", ["transport_in", "transport_out", "other"]).where((w) => void w.whereNull("source_event_id").orWhereNot("source_event_id", "like", "fc:%"))
    : [];
  const byCar = new Map<string, CheckLine[]>();
  for (const l of theirs) {
    const k = base(l.vehicle_id);
    const had = byCar.get(k);
    if (had) had.push(l);
    else byCar.set(k, [l]);
  }

  const row = (id: string, l: CheckLine, d: string | null) => ({
    id, vehicle_id: l.vehicle_id, vin: car.get(l.vehicle_id)?.vin ?? null, stock_number: car.get(l.vehicle_id)?.stock_number ?? null,
    kind: KIND[l.cost_type] ?? l.cost_type, vendor: l.vendor, amount: Number(l.amount), date: d,
  });
  const today = new Date().toISOString().slice(0, 10);
  const open: CostToCheck[] = [];
  for (const l of lines) {
    const a = byId.get(l.source_event_id!);
    if (a && cents(a.amount) === cents(l.amount)) continue;
    const w = costWhy(l, byCar.get(base(l.vehicle_id)) ?? [], today);
    if (!w) continue;
    const o = w.other;
    const where = o && o.vehicle_id !== l.vehicle_id ? `on ${car.get(o.vehicle_id)?.stock_number || car.get(o.vehicle_id)?.vin}` : null;
    open.push({ ...row(l.source_event_id!, l, l.d), why: w.why, other: o ? [KIND[o.cost_type], o.vendor, (o.description ?? "").replace("[KICKED]", "").trim(), o.d, where].filter(Boolean).join(" · ") : null });
  }
  const order: CostWhy[] = ["double", "date", "placeholder"];
  open.sort((a, b) => order.indexOf(a.why) - order.indexOf(b.why));
  const answered = answers
    .filter((a) => car.has(a.line.vehicle_id))
    .map((a) => ({ ...row(a.line_id, a.line, a.line.line_date?.slice(0, 10) ?? null), why: a.why, answer: a.answer, by: a.answered_by, at: new Date(a.answered_at).toISOString() }))
    .sort((a, b) => b.at.localeCompare(a.at));
  return { open, answered };
}

export interface CostChange { vehicleId: string; vin: string; stock: string | null; text: string }
export type CostResult = { ok: true; count: number; changes: CostChange[] } | { ok: false; status: number; message: string };
const no = (status: number, message: string): CostResult => ({ ok: false, status, message });
const MOVED = "This list has changed since it was opened. Refresh the page, then try again. Nothing was saved.";
const text = (c: { kind: string; amount: number; vendor: string | null; date: string | null }) => [`${c.kind} ${c.amount.toFixed(2)}`, c.vendor, c.date].filter(Boolean).join(" · ");
const WHY_WORDS: Record<CostWhy, string> = { double: "already counted on another line", placeholder: "not a real cost", date: "date to correct" };

// Only lines on the list can be answered, so this can't take any other cost out of the book.
export async function answerCosts(ids: string[], answer: "keep" | "out", by: string | null): Promise<CostResult> {
  await ensureCostCheckTable();
  await ensureVehicleChangeTables();
  return db.transaction(async (trx): Promise<CostResult> => {
    const want = new Set(ids);
    const rows = (await costsToCheck(trx)).open.filter((c) => want.has(c.id));
    if (rows.length !== want.size) return no(409, MOVED);
    const bad = rows.find((c) => c.why === "date");
    if (bad) return no(400, `${bad.stock_number || bad.vin}: correct the date in Fleet Command. It leaves this list the next time Fleet Command is read. Nothing was saved.`);
    const lines = new Map((await trx("vehicle_cost_line").whereIn("source_event_id", ids).forUpdate().select("*", trx.raw("to_jsonb(vehicle_cost_line.*) as whole"))).map((l) => [l.source_event_id as string, l]));
    if (rows.some((c) => !lines.has(c.id))) return no(409, MOVED);
    if (answer === "out") {
      const paid = rows.find((c) => lines.get(c.id).paid_date || lines.get(c.id).check_number || lines.get(c.id).payment_id);
      if (paid) return no(400, `${paid.stock_number || paid.vin}: this line has a payment on it, so it can't be left out. Nothing was saved.`);
    }
    await trx("fc_cost_answer")
      .insert(rows.map((c) => ({ line_id: c.id, answer, why: c.why, amount: c.amount, line: JSON.stringify(lines.get(c.id).whole), answered_by: by, answered_at: new Date() })))
      .onConflict("line_id").merge();
    if (answer === "out") {
      await trx("vehicle_cost_line").whereIn("source_event_id", ids).del();
      await trx("vehicle_change").insert(rows.map((c) => ({ vehicle_id: c.vehicle_id, field: "cost_line", old_value: text(c), new_value: null, source: "hand", changed_by: by, reason: `Payment Review: ${WHY_WORDS[c.why]}` })));
    }
    return { ok: true, count: rows.length, changes: rows.map((c) => ({ vehicleId: c.vehicle_id, vin: c.vin ?? "", stock: c.stock_number, text: `${text(c)}: ${answer === "out" ? `left out of the car's cost (${WHY_WORDS[c.why]})` : "checked, kept as its own cost"}` })) };
  });
}

// Take answers back; a line left out goes back on its car now, and the next pull brings it up to date.
export async function undoCosts(ids: string[], by: string | null): Promise<CostResult> {
  await ensureCostCheckTable();
  await ensureVehicleChangeTables();
  return db.transaction(async (trx): Promise<CostResult> => {
    const rows = (await costsToCheck(trx)).answered.filter((c) => ids.includes(c.id));
    if (rows.length !== ids.length) return no(409, MOVED);
    for (const c of rows.filter((r) => r.answer === "out")) {
      if (await trx("vehicle_cost_line").where({ source_event_id: c.id }).first("id")) continue; // back already, with a new amount
      await trx.raw("INSERT INTO vehicle_cost_line SELECT (jsonb_populate_record(null::vehicle_cost_line, line)).* FROM fc_cost_answer WHERE line_id = ?", [c.id]);
      await trx("vehicle_change").insert({ vehicle_id: c.vehicle_id, field: "cost_line", old_value: null, new_value: text(c), source: "hand", changed_by: by, reason: "Payment Review answer undone" });
    }
    await trx("fc_cost_answer").whereIn("line_id", ids).del();
    return { ok: true, count: rows.length, changes: rows.map((c) => ({ vehicleId: c.vehicle_id, vin: c.vin ?? "", stock: c.stock_number, text: `${text(c)}: answer undone` })) };
  });
}
