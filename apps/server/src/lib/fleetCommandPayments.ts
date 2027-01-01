import type { Knex } from "knex";
import db from "./db";
import { assertFeedNotPaused } from "./feedPause";
import { fleetCommandConfig } from "./fleetCommandFeed";
import { ensurePaymentReviewTables, paymentReview } from "./paymentReview";

// Payment Review > Send to Fleet Command: recon jobs paid here that Fleet Command still shows as not paid. A person sends
// them, and Fleet Command marks the same jobs paid (its lib/stockDataPayments.ts; no email goes to anyone). What Fleet
// Command refuses stays on the list. A payment sent from here can be taken back while nobody has changed it there.
//
// Which jobs: answered in Payment Review with a line that is paid, or whose own Fleet Command line in the book is paid.
// A job with a wholesale and a retail part goes only when both parts are paid.

let ensured: Promise<void> | null = null;
export function ensurePaymentSentTable(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await db.raw(`
        CREATE TABLE IF NOT EXISTS fc_payment_sent (
          line_id text PRIMARY KEY,
          amount numeric NOT NULL,
          check_number text,
          paid_date date NOT NULL,
          sent_by text,
          sent_at timestamptz NOT NULL DEFAULT now()
        );
      `);
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

interface Part { id: string; amount: number; checkNumber: string | null; paidDate: string }
export interface PaidJob {
  id: string; // the job: its line ids without :ws / :retail
  vehicle_id: string | null;
  vin: string | null;
  stock_number: string | null;
  job: string;
  vendor: string | null;
  amount: number;
  check_number: string | null;
  paid_date: string;
  sent_by?: string | null;
  sent_at?: string;
}
const jobOf = (lineId: string) => lineId.replace(/:(ws|retail)$/, "");
const label = (s: string | null) => (s || "recon").replace(/(^|_)([a-z])/g, (_m, sp, c) => (sp ? " " : "") + c.toUpperCase());
type Q = Knex | Knex.Transaction;
interface JobRow { line_id: string; vehicle_id: string | null; vin: string | null; stock_number: string | null; category: string | null; vendor: string | null; amount: string; paid: boolean }

const asJob = (rows: JobRow[], parts: { checkNumber: string | null; paidDate: string }[]): PaidJob => ({
  id: jobOf(rows[0].line_id), vehicle_id: rows[0].vehicle_id, vin: rows[0].vin, stock_number: rows[0].stock_number, job: label(rows[0].category), vendor: rows[0].vendor,
  amount: rows.reduce((t, r) => t + Math.round(Number(r.amount) * 100), 0) / 100,
  check_number: [...new Set(parts.map((p) => p.checkNumber).filter(Boolean))].join(" / ") || null,
  paid_date: parts.map((p) => p.paidDate).sort().pop()!,
});

async function gather(q: Q, done?: Awaited<ReturnType<typeof paymentReview>>["done"]) {
  await ensurePaymentReviewTables();
  await ensurePaymentSentTable();
  const jobs: JobRow[] = await q("fc_recon_job").orderBy("line_id");
  const paidHere = new Map<string, Part>();
  for (const d of done ?? (await paymentReview(q)).done) {
    if (d.answer !== "nothing" && d.line_paid && !d.line_gone) paidHere.set(d.id, { id: d.id, amount: d.amount, checkNumber: d.line_check, paidDate: d.line_paid });
  }
  const own = await q("vehicle_cost_line").where("source_event_id", "like", "fc:recon:%").whereNotNull("paid_date").select("source_event_id", "check_number", q.raw("to_char(paid_date,'YYYY-MM-DD') as pd"));
  const amounts = new Map(jobs.map((j) => [j.line_id, Number(j.amount)]));
  for (const l of own) if (amounts.has(l.source_event_id)) paidHere.set(l.source_event_id, { id: l.source_event_id, amount: amounts.get(l.source_event_id)!, checkNumber: l.check_number, paidDate: l.pd });

  const byJob = new Map<string, JobRow[]>();
  for (const j of jobs) byJob.set(jobOf(j.line_id), [...(byJob.get(jobOf(j.line_id)) ?? []), j]);
  const ready: PaidJob[] = [];
  const parts = new Map<string, Part[]>();
  for (const [id, rows] of byJob) {
    const mine = rows.map((r) => paidHere.get(r.line_id));
    if (rows.some((r) => r.paid) || mine.some((p) => !p)) continue;
    parts.set(id, mine as Part[]);
    ready.push(asJob(rows, mine as Part[]));
  }
  return { ready, parts, byJob };
}

export async function fleetCommandPayments(q: Q = db, done?: Awaited<ReturnType<typeof paymentReview>>["done"]): Promise<{ ready: PaidJob[]; sent: PaidJob[] }> {
  const { ready, byJob } = await gather(q, done);
  const rows: { line_id: string; check_number: string | null; pd: string; sent_by: string | null; sent_at: Date }[] = await q("fc_payment_sent").select("*", q.raw("to_char(paid_date,'YYYY-MM-DD') as pd"));
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(jobOf(r.line_id), [...(by.get(jobOf(r.line_id)) ?? []), r]);
  const waiting = new Set(ready.map((j) => j.id));
  const sent: PaidJob[] = [];
  for (const [id, mine] of by) {
    const job = byJob.get(id);
    // gone from Fleet Command, or not paid there any more (then it is on the ready list again)
    if (!job || waiting.has(id) || !job.some((j) => j.paid)) continue;
    sent.push({ ...asJob(job, mine.map((r) => ({ checkNumber: r.check_number, paidDate: r.pd }))), sent_by: mine[0].sent_by, sent_at: new Date(mine[0].sent_at).toISOString() });
  }
  return { ready, sent: sent.sort((a, b) => b.sent_at!.localeCompare(a.sent_at!)) };
}

export interface SendChange { vehicleId: string; vin: string; stock: string | null; text: string }
export type SendResult = { ok: true; count: number; skipped: string[]; changes: SendChange[] } | { ok: false; status: number; message: string };
const no = (status: number, message: string): SendResult => ({ ok: false, status, message });

async function ask(body: unknown): Promise<{ done: string[]; skipped: { id: string; reason: string }[] } | string> {
  const config = fleetCommandConfig();
  if (!config) return "Stock Data is not connected to Fleet Command.";
  let r: Response;
  try {
    r = await fetch(`${config.baseUrl}/api/integrations/stock-data/recon-payments`, {
      method: "POST", headers: { "content-type": "application/json", "x-stock-data-api-key": config.apiKey }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
    });
  } catch {
    return "Fleet Command did not answer, so some of these may have been marked. Wait for the next update from Fleet Command, then look at the list again.";
  }
  if (r.status === 404) return "Fleet Command needs its update first. Nothing was sent.";
  if (!r.ok) return `Fleet Command refused (${r.status}). Nothing was marked.`;
  return (await r.json()) as { done: string[]; skipped: { id: string; reason: string }[] };
}

export async function sendPayments(ids: string[], action: "paid" | "undo", by: string | null): Promise<SendResult> {
  try {
    await assertFeedNotPaused("fleet_command", "Fleet Command");
  } catch (e) {
    return no(409, e instanceof Error ? e.message : "Fleet Command is paused.");
  }
  const { ready, parts } = await gather(db);
  const list = action === "paid" ? ready : (await fleetCommandPayments()).sent;
  const jobs = list.filter((j) => ids.includes(j.id));
  if (jobs.length !== ids.length) return no(409, "This list has changed since it was opened. Refresh the page, then try again. Nothing was sent.");
  const lines: { id: string }[] = action === "paid" ? jobs.flatMap((j) => parts.get(j.id)!) : (await db("fc_payment_sent").select("line_id")).map((r) => ({ id: r.line_id as string })).filter((l) => ids.includes(jobOf(l.id)));
  const answer = await ask({ action, by: by ?? "Stock Data", lines });
  if (typeof answer === "string") return no(502, answer);

  // the copy here says the same at once; the next pull reads it back from Fleet Command
  const done = new Set(answer.done);
  await db.transaction(async (trx) => {
    if (!done.size) return;
    await trx("fc_recon_job").whereIn("line_id", [...done]).update({ paid: action === "paid" });
    if (action === "undo") await trx("fc_payment_sent").whereIn("line_id", [...done]).del();
    else {
      const rows = (lines as Part[]).filter((l) => done.has(l.id)).map((l) => ({ line_id: l.id, amount: l.amount, check_number: l.checkNumber, paid_date: l.paidDate, sent_by: by, sent_at: new Date() }));
      await trx("fc_payment_sent").insert(rows).onConflict("line_id").merge();
    }
  });
  const marked = jobs.filter((j) => [...done].some((id) => jobOf(id) === j.id));
  const why = new Map<string, Set<string>>();
  for (const s of answer.skipped) why.set(s.reason, (why.get(s.reason) ?? new Set()).add(jobOf(s.id)));
  return {
    ok: true, count: marked.length, skipped: [...why].map(([reason, set]) => `${set.size}: ${reason}`),
    changes: marked.map((j) => ({ vehicleId: j.vehicle_id ?? "", vin: j.vin ?? "", stock: j.stock_number, text: `${j.job} ${j.amount.toFixed(2)}${j.vendor ? ` · ${j.vendor}` : ""}: ${action === "paid" ? `marked paid in Fleet Command (${j.check_number || "no check number"}, ${j.paid_date})` : "payment taken back in Fleet Command"}` })),
  };
}
