import type { Knex } from "knex";
import db from "./db";
import { fieldLabel } from "./activityLog";
import { ensureCostPaymentTable } from "./costPayments";
import { isPaid, loadBookLines, payStatus } from "./payroll/bookLines";
import { ensureCrmFeedTables, ensureVehicleChangeTables } from "./schema";
import { namesOf } from "./typedBefore";

// Accounts Payable Report: what there is to pay, and what is new or changed since the person last looked.
//
// An upload clears a sheet's cost lines and loads them again with new ids, so a line's own dates say nothing about when it
// was first here. ap_bill remembers each line by what it says (Fleet Command's and hand lines by their id) and is
// brought up to date every few minutes and when the report is opened. What was already here the first time it ran is the
// starting point (`start`), never "new". ap_ready does the same for commission that became ready to pay.

let ensured: Promise<void> | null = null;
export function ensureApReportTables(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await db.raw(`
        CREATE TABLE IF NOT EXISTS ap_bill (
          id bigserial PRIMARY KEY,
          base text NOT NULL,          -- the line without its amount
          vehicle_id uuid NOT NULL REFERENCES vehicle(id) ON DELETE CASCADE,
          amount numeric(12,2) NOT NULL,
          vendor text,
          paid_date date,
          check_number text,
          start boolean NOT NULL DEFAULT false,
          first_seen_at timestamptz NOT NULL DEFAULT now(),
          gone_at timestamptz
        );
        CREATE INDEX IF NOT EXISTS ap_bill_base_idx ON ap_bill (base);
        CREATE TABLE IF NOT EXISTS ap_bill_changed (
          id bigserial PRIMARY KEY,
          vehicle_id uuid NOT NULL REFERENCES vehicle(id) ON DELETE CASCADE,
          what text NOT NULL,
          old_amount numeric(12,2) NOT NULL,
          new_amount numeric(12,2) NOT NULL,
          old_vendor text,
          new_vendor text,
          paid_date date NOT NULL,
          check_number text,
          came_from text NOT NULL,
          changed_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS ap_ready (
          key text PRIMARY KEY,
          start boolean NOT NULL DEFAULT false,
          ready_at timestamptz NOT NULL DEFAULT now(),
          gone_at timestamptz
        );
        CREATE TABLE IF NOT EXISTS ap_report_seen (
          user_id uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
          seen_at timestamptz NOT NULL
        );
        CREATE TABLE IF NOT EXISTS ap_report_started (one boolean PRIMARY KEY DEFAULT true, at timestamptz NOT NULL DEFAULT now());
      `);
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

const KICKED = "[KICKED]";
const KIND: Record<string, string> = { pdi: "Recon", retail_pdi: "Recon (retail)", transport_in: "Inbound transport", transport_out: "Outbound transport", other: "Kicked transport" };
interface CostLine {
  id: string;
  vehicle_id: string;
  cost_type: string;
  description: string | null;
  amount: string;
  vendor: string | null;
  invoice_number: string | null;
  line_date: string | null;
  paid_date: string | null;
  check_number: string | null;
  source_event_id: string | null;
  approved: boolean | null;
}
const costLines = (q: Knex | Knex.Transaction): Promise<CostLine[]> =>
  q("vehicle_cost_line")
    .where((w) => w.whereIn("cost_type", ["pdi", "retail_pdi", "transport_in", "transport_out"]).orWhere((o) => o.where({ cost_type: "other" }).where("description", "like", `${KICKED}%`)))
    .select("id", "vehicle_id", "cost_type", "description", "amount", "vendor", "invoice_number", "source_event_id", "approved", "check_number", q.raw("to_char(line_date, 'YYYY-MM-DD') as line_date"), q.raw("to_char(paid_date, 'YYYY-MM-DD') as paid_date")) as unknown as Promise<CostLine[]>;
const baseOf = (l: CostLine) => l.source_event_id ?? JSON.stringify([l.vehicle_id, l.cost_type, l.description ?? "", l.vendor ?? "", l.invoice_number ?? "", l.line_date ?? ""]);
// a sheet line without its vendor (base is [car, type, description, vendor, invoice, date]); null for lines known by an id
const noVendor = (base: string) => (base.startsWith("[") ? JSON.stringify((JSON.parse(base) as string[]).filter((_, i) => i !== 3)) : null);
const cents = (v: unknown) => Math.round(Number(v) * 100);
const fromOf = (id: string | null) => (!id ? "the sheet" : id.startsWith("fc:") ? "Fleet Command" : "typed in");
const what = (l: CostLine) => [KIND[l.cost_type], (l.description ?? "").replace(KICKED, "").trim()].filter(Boolean).join(": ");

interface Known {
  id: string;
  base: string;
  amount: string;
  vendor: string | null;
  paid_date: string | null;
  check_number: string | null;
  start: boolean;
  first_seen_at: Date;
  gone_at: Date | null;
}
const readKnown = (q: Knex | Knex.Transaction): Promise<Known[]> => q("ap_bill").select("id", "base", "amount", "vendor", "check_number", "start", "first_seen_at", "gone_at", q.raw("to_char(paid_date, 'YYYY-MM-DD') as paid_date")).orderBy("id") as unknown as Promise<Known[]>;

// Pairs the lines there are now with the ones known: the same line at the same amount first, then, when exactly one of
// each is left over, the same line with its amount changed, then a sheet line with only its vendor changed. Anything else
// is a new line, or one that is gone.
function pair(now: CostLine[], known: Known[]) {
  const byBase = new Map<string, Known[]>();
  for (const k of known) byBase.set(k.base, [...(byBase.get(k.base) ?? []), k]);
  const groups = new Map<string, CostLine[]>();
  for (const l of now) groups.set(baseOf(l), [...(groups.get(baseOf(l)) ?? []), l]);
  const same: { l: CostLine; k: Known; changed: boolean }[] = [];
  const added: CostLine[] = [];
  const used = new Set<string>();
  for (const [base, lines] of groups) {
    const ks = byBase.get(base) ?? [];
    const left: CostLine[] = [];
    for (const l of lines) {
      const k = ks.find((x) => !used.has(x.id) && !x.gone_at && cents(x.amount) === cents(l.amount)) ?? ks.find((x) => !used.has(x.id) && cents(x.amount) === cents(l.amount));
      if (!k) left.push(l);
      else {
        used.add(k.id);
        same.push({ l, k, changed: (k.vendor ?? "") !== (l.vendor ?? "") });
      }
    }
    const over = ks.filter((k) => !used.has(k.id) && !k.gone_at);
    if (left.length === 1 && over.length === 1) {
      used.add(over[0].id);
      same.push({ l: left[0], k: over[0], changed: true });
    } else added.push(...left);
  }
  const key = (base: string, amount: string) => {
    const b = noVendor(base);
    return b && `${b}|${cents(amount)}`;
  };
  const over = new Map<string, Known[]>();
  for (const k of known) {
    const x = !used.has(k.id) && !k.gone_at && key(k.base, k.amount);
    if (x) over.set(x, [...(over.get(x) ?? []), k]);
  }
  const fresh = new Map<string, number>();
  for (const l of added) {
    const x = key(baseOf(l), l.amount);
    if (x) fresh.set(x, (fresh.get(x) ?? 0) + 1);
  }
  const brandNew = added.filter((l) => {
    const x = key(baseOf(l), l.amount);
    const ks = x ? over.get(x) : undefined;
    if (!x || ks?.length !== 1 || fresh.get(x) !== 1) return true;
    used.add(ks[0].id);
    same.push({ l, k: ks[0], changed: true });
    return false;
  });
  return { same, added: brandNew, gone: known.filter((k) => !used.has(k.id) && !k.gone_at) };
}

const readyKey = (l: { vehicle_id: string; commission_type: string; staff: string; amount: number }) => JSON.stringify([l.vehicle_id, l.commission_type, l.staff, l.amount.toFixed(2)]);

async function sync(): Promise<void> {
  await ensureApReportTables();
  await ensureCostPaymentTable();
  const ready = (await loadBookLines()).filter((l) => !isPaid(l) && payStatus(l).status === "ready").map(readyKey);
  await db.transaction(async (trx) => {
    await trx.raw("select pg_advisory_xact_lock(hashtext('ap_report'))");
    const start = !(await trx("ap_report_started").first());
    const { same, added, gone } = pair(await costLines(trx), await readKnown(trx));
    for (const { l, k, changed } of same) {
      const moved = changed || !!k.gone_at || k.paid_date !== l.paid_date || (k.check_number ?? "") !== (l.check_number ?? "");
      if (!moved) continue;
      if (changed && k.paid_date) {
        await trx("ap_bill_changed").insert({ vehicle_id: l.vehicle_id, what: what(l), old_amount: k.amount, new_amount: l.amount, old_vendor: k.vendor, new_vendor: l.vendor, paid_date: k.paid_date, check_number: k.check_number, came_from: fromOf(l.source_event_id) });
      }
      await trx("ap_bill").where({ id: k.id }).update({ base: baseOf(l), amount: l.amount, vendor: l.vendor, paid_date: l.paid_date, check_number: l.check_number, gone_at: null });
    }
    const rows = added.map((l) => ({ base: baseOf(l), vehicle_id: l.vehicle_id, amount: l.amount, vendor: l.vendor, paid_date: l.paid_date, check_number: l.check_number, start }));
    for (let i = 0; i < rows.length; i += 1000) await trx("ap_bill").insert(rows.slice(i, i + 1000));
    if (gone.length) await trx("ap_bill").whereRaw("id = any(?::bigint[])", [gone.map((g) => g.id)]).update({ gone_at: trx.fn.now() });

    if (ready.length) {
      // back within a day (an upload in between) is not news; later it is ready again
      await trx.raw(
        `insert into ap_ready (key, start) select distinct k, ?::boolean from unnest(?::text[]) k
         on conflict (key) do update set gone_at = null,
           ready_at = case when ap_ready.gone_at < now() - interval '1 day' then now() else ap_ready.ready_at end,
           start = ap_ready.start and not coalesce(ap_ready.gone_at < now() - interval '1 day', false)
         where ap_ready.gone_at is not null`,
        [start, ready],
      );
    }
    await trx("ap_ready").whereNull("gone_at").whereRaw("not (key = any(?::text[]))", [ready]).update({ gone_at: trx.fn.now() });
    if (start) await trx("ap_report_started").insert({ one: true });
  });
}
let running: Promise<void> | null = null;
let last = 0;
/** Brings ap_bill and ap_ready up to date, once at a time and at most once in `atMostEvery` ms. */
export function syncApReport(atMostEvery = 0): Promise<void> {
  if (running) return running;
  if (Date.now() - last < atMostEvery) return Promise.resolve();
  running = sync()
    .then(() => void (last = Date.now()))
    .finally(() => (running = null));
  return running;
}
export function startApReportSchedule(): void {
  const run = () => syncApReport().catch((e) => console.error("[ap-report] could not bring the Accounts Payable Report up to date", e));
  void run();
  setInterval(run, 5 * 60 * 1000).unref();
}

// what matters to accounts payable on a car, when a person changes it
const MONEY_FIELDS = ["cost_line", "commission_line", "paid_for_at", "dealer_paid_at", "purchase_price", "from_raw", "sale_price", "buy_fee", "auction_fee", "check_wire", "check_wire2"];
const LIMIT = 2000;
export interface ReportFor {
  userId: string;
  email: string | null;
  days: number | null; // null: since they last pressed "Mark as seen"
  commission: boolean; // may see what people are paid
}

export async function apReport(o: ReportFor) {
  await syncApReport(60_000);
  await ensureVehicleChangeTables();
  await ensureCrmFeedTables();
  const now: Date = (await db.raw("select now() as now")).rows[0].now;
  const seen: Date | null = (await db("ap_report_seen").where({ user_id: o.userId }).first("seen_at"))?.seen_at ?? null;
  const since = o.days === null && seen ? seen : new Date(now.getTime() - (o.days ?? 7) * 86_400_000);
  const started: Date = (await db("ap_report_started").first("at"))?.at ?? now;
  const car = ["v.id as vehicle_id", "v.vin", "v.stock_number"];

  const sellers = await db("vehicle as v")
    .whereNull("v.paid_for_at")
    .whereNotNull("v.purchase_date")
    .orderBy("v.purchase_date")
    .select(...car, "v.from_raw as seller", "v.purchase_price as amount", "v.created_at", db.raw("to_char(v.purchase_date, 'YYYY-MM-DD') as date"), db.raw("(current_date - v.purchase_date)::int as days"));

  const lines = await costLines(db);
  const cars = new Map<string, { vin: string; stock_number: string | null }>();
  const { same } = pair(lines, await readKnown(db));
  const unpaid = same.filter(({ l }) => !l.paid_date && cents(l.amount) > 100); // $1 or less is a placeholder (Payment Review > Costs to check)
  const fresh = unpaid.filter(({ k }) => !k.start && k.first_seen_at > since);
  for (const r of await db("vehicle").whereIn("id", [...new Set(fresh.map(({ l }) => l.vehicle_id))]).select("id", "vin", "stock_number")) cars.set(r.id, r);
  const bills = fresh
    .map(({ l, k }) => ({
      id: l.id, vehicle_id: l.vehicle_id, vin: cars.get(l.vehicle_id)?.vin ?? "", stock_number: cars.get(l.vehicle_id)?.stock_number ?? null,
      what: what(l), vendor: l.vendor, invoice: l.invoice_number, check_number: l.check_number, date: l.line_date, amount: Number(l.amount), from: fromOf(l.source_event_id), at: k.first_seen_at,
    }))
    .sort((a, b) => b.at.getTime() - a.at.getTime());

  // changed after it was paid: a car's price or seller (its History), and a bill's amount or vendor (ap_bill_changed)
  const carChanges = await db("vehicle_change as c")
    .join("vehicle as v", "v.id", "c.vehicle_id")
    .leftJoin("vehicle_field_source as s", (j) => j.on("s.vehicle_id", "v.id").andOn("s.field", db.raw("'paid_for_at'")))
    .whereIn("c.field", ["purchase_price", "from_raw"])
    .whereNotNull("c.old_value")
    .where("c.changed_at", ">", since)
    .whereRaw("v.paid_for_at <= (c.changed_at at time zone 'America/Phoenix')::date and (s.set_at is null or s.set_at < c.changed_at)")
    .orderBy("c.changed_at", "desc")
    .limit(LIMIT)
    .select(...car, "c.id", "c.field", "c.old_value", "c.new_value", "c.source", "c.changed_by", "c.reason", "c.changed_at as at", db.raw("to_char(v.paid_for_at, 'YYYY-MM-DD') as paid_date"));
  const billChanges = await db("ap_bill_changed as c")
    .join("vehicle as v", "v.id", "c.vehicle_id")
    .where("c.changed_at", ">", since)
    .orderBy("c.changed_at", "desc")
    .limit(LIMIT)
    .select(...car, "c.id", "c.what", "c.old_amount", "c.new_amount", "c.old_vendor", "c.new_vendor", "c.check_number", "c.came_from", "c.changed_at as at", db.raw("to_char(c.paid_date, 'YYYY-MM-DD') as paid_date"));

  const people = await db("vehicle_change as c")
    .join("vehicle as v", "v.id", "c.vehicle_id")
    .whereIn("c.source", ["hand", "override"])
    .whereIn("c.field", MONEY_FIELDS.filter((f) => o.commission || f !== "commission_line"))
    .where("c.changed_at", ">", since)
    .whereRaw("lower(coalesce(c.changed_by, '')) <> ?", [(o.email ?? "").toLowerCase()])
    .orderBy("c.changed_at", "desc")
    .limit(LIMIT)
    .select(...car, "c.id", "c.field", "c.old_value", "c.new_value", "c.changed_by", "c.reason", "c.changed_at as at");
  const names = await namesOf(db, [...people, ...carChanges].map((c: { changed_by: string | null }) => c.changed_by));
  const who = (by: string | null) => (by ? (names.get(by.toLowerCase()) ?? by) : "someone");
  const APP: Record<string, string> = { crm: "the CRM", auction: "the Auction", fleet_command: "Fleet Command", csv: "the sheet", quickbooks: "QuickBooks" };
  const money = (v: unknown) => Number(v).toLocaleString("en-US", { style: "currency", currency: "USD" });
  const isMoney = (f: string) => /price|fee/.test(f);
  const shown = (f: string, v: string | null) => (v === null ? null : isMoney(f) && Number.isFinite(Number(v)) ? money(v) : v);

  let ready = null;
  if (o.commission) {
    const first = new Map((await db("ap_ready").whereNull("gone_at")).map((r: { key: string; start: boolean; ready_at: Date }) => [r.key, r]));
    ready = (await loadBookLines())
      .filter((l) => !isPaid(l) && payStatus(l).status === "ready")
      .map((l) => {
        const f = first.get(readyKey(l));
        return { id: l.id, vehicle_id: l.vehicle_id, vin: l.vin, stock_number: l.stock_number, person: l.staff, amount: l.amount, date: payStatus(l).date, isNew: !!f && !f.start && f.ready_at > since };
      })
      .sort((a, b) => Number(b.isNew) - Number(a.isNew) || (a.date ?? "").localeCompare(b.date ?? ""));
  }

  const sum = (rows: { l: CostLine }[]) => ({ lines: rows.length, amount: rows.reduce((a, { l }) => a + cents(l.amount), 0) / 100 });
  return {
    asOf: now, seen, since, started,
    sellers: sellers.map(({ created_at, amount, ...s }: { created_at: Date; amount: string | null; id?: string }) => ({ ...s, amount: amount === null ? null : Number(amount), isNew: created_at > since })),
    bills,
    backlog: { recon: sum(unpaid.filter(({ l }) => /pdi/.test(l.cost_type))), transport: sum(unpaid.filter(({ l }) => !/pdi/.test(l.cost_type))) },
    changed: [
      ...carChanges.map((c: Record<string, any>) => ({
        id: `car:${c.id}`, vehicle_id: c.vehicle_id, vin: c.vin, stock_number: c.stock_number, what: c.field === "purchase_price" ? "Purchase price" : "Bought from",
        old: shown(c.field, c.old_value), new: shown(c.field, c.new_value), paid_date: c.paid_date, check_number: null, by: APP[c.source] ?? who(c.changed_by), reason: c.reason, at: c.at,
      })),
      ...billChanges.map((c: Record<string, any>) => {
        const both = (c.old_vendor ?? "") !== (c.new_vendor ?? "");
        const text = (a: unknown, v: string | null) => [cents(c.old_amount) !== cents(c.new_amount) || !both ? money(a) : null, both ? v || "no vendor" : null].filter(Boolean).join(", ");
        return { id: `bill:${c.id}`, vehicle_id: c.vehicle_id, vin: c.vin, stock_number: c.stock_number, what: c.what, old: text(c.old_amount, c.old_vendor), new: text(c.new_amount, c.new_vendor), paid_date: c.paid_date, check_number: c.check_number, by: c.came_from, reason: null, at: c.at };
      }),
    ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()),
    ready,
    people: people.map((c: Record<string, any>) => ({
      id: c.id, vehicle_id: c.vehicle_id, vin: c.vin, stock_number: c.stock_number, what: c.field === "cost_line" ? "Recon / transport line" : c.field === "commission_line" ? "Commission" : fieldLabel(c.field),
      old: shown(c.field, c.old_value), new: shown(c.field, c.new_value), by: who(c.changed_by), reason: c.reason, at: c.at,
    })),
  };
}

/** `upTo`: when the report they were looking at was made, so nothing that came in since is missed. Never moves back. */
export async function markSeen(userId: string, upTo: Date): Promise<void> {
  await ensureApReportTables();
  await db.raw(
    `insert into ap_report_seen (user_id, seen_at) values (?, least(?::timestamptz, now()))
     on conflict (user_id) do update set seen_at = greatest(ap_report_seen.seen_at, excluded.seen_at)`,
    [userId, upTo],
  );
}
