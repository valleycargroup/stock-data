import type { Knex } from "knex";
import db from "./db";
import { getSetting, logSettingChange } from "./appSettings";
import { loadBookConfig } from "./bookConfig";
import { ensureBcEntryTable } from "./buyCenter";
import { foldName } from "./nameFold";

// Buy Center commission rate table (Michael 2026-12-15: "lets add default, etc", there was no place for a commission
// formula). Darren's sheet never worked these out: every BUY_CENTER_COMM line is typed by hand. The amounts typed
// follow a pattern by role (in the book on 2026-12-11: 300 + 50 on 224 cars, 50 on 215, 200 + 100 + 50 on 189, ...),
// read as buyer $200, booker $100, searcher $50 and a second $50 for the agent, one person in two roles getting both.
// Those are the starting amounts; Settings > Book setup > Buy Center commission changes them, per role and per kind of
// Buy Center car (regular, fleet, driveway).
//
// Settings > Book Rules (Payroll) "Buy Center commission lines from the CRM" (off at first): when on, a car the CRM
// adds to the book (from the day it was turned on) gets one line per person the CRM names on the purchase (buyer,
// booker, searcher, agent), at these amounts, once. The lines are ordinary bc_buyer lines, recorded in
// bc_commission_entry as added by "Rate table", so Payroll counts them and they can be removed like a typed line.
// A BUY_CENTER_COMM upload that has lines for the car replaces its unpaid rate-table lines (a typed amount wins).

export const BC_ROLES = ["buyer", "booker", "searcher", "agent"] as const;
export type BcRole = (typeof BC_ROLES)[number];
export const BC_KINDS = ["regular", "fleet", "driveway"] as const;
export type BcKind = (typeof BC_KINDS)[number];
export const RATE_ADDED_BY = "Rate table";
const STARTING: Record<BcRole, number> = { buyer: 200, booker: 100, searcher: 50, agent: 50 };
const ROLE_LABEL: Record<BcRole, string> = { buyer: "Buyer", booker: "Booker", searcher: "Searcher", agent: "Agent" };

export interface BcRate {
  role: BcRole;
  kind: BcKind;
  amount: number;
  changedBy: string | null;
  changedAt: string | null;
}

let ensured: Promise<void> | null = null;
function ensureTables(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await db.raw(`
        CREATE TABLE IF NOT EXISTS bc_commission_rate (
          role text NOT NULL,
          kind text NOT NULL,
          amount numeric(12,2) NOT NULL,
          changed_by text,
          changed_at timestamptz,
          PRIMARY KEY (role, kind)
        );
        CREATE TABLE IF NOT EXISTS bc_rate_applied (
          vehicle_id uuid PRIMARY KEY REFERENCES vehicle(id) ON DELETE CASCADE,
          lines integer NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        );
      `);
      for (const role of BC_ROLES)
        for (const kind of BC_KINDS)
          await db("bc_commission_rate").insert({ role, kind, amount: STARTING[role] }).onConflict(["role", "kind"]).ignore();
      await ensureBcEntryTable();
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

/** Call before a pull opens its transaction (creates the tables on its own connection). */
export const ensureBcRateTables = ensureTables;

export async function bcRates(): Promise<{ rates: BcRate[]; starting: Record<BcRole, number> }> {
  await ensureTables();
  const rows: { role: BcRole; kind: BcKind; amount: string; changed_by: string | null; changed_at: Date | null }[] = await db("bc_commission_rate").select("*");
  const rates = rows
    .filter((r) => (BC_ROLES as readonly string[]).includes(r.role) && (BC_KINDS as readonly string[]).includes(r.kind))
    .map((r) => ({ role: r.role, kind: r.kind, amount: Number(r.amount), changedBy: r.changed_by, changedAt: r.changed_at ? new Date(r.changed_at).toISOString() : null }))
    .sort((a, b) => BC_ROLES.indexOf(a.role) - BC_ROLES.indexOf(b.role) || BC_KINDS.indexOf(a.kind) - BC_KINDS.indexOf(b.kind));
  return { rates, starting: STARTING };
}

/** Saves the amounts given; each changed one is in Settings > Change log. Cars already given lines keep them. */
export async function setBcRates(input: { role: BcRole; kind: BcKind; amount: number }[], by: string): Promise<number> {
  await ensureTables();
  const now = new Map((await bcRates()).rates.map((r) => [`${r.role}:${r.kind}`, r.amount]));
  let changed = 0;
  for (const r of input) {
    if (!(BC_ROLES as readonly string[]).includes(r.role) || !(BC_KINDS as readonly string[]).includes(r.kind)) continue;
    if (!Number.isFinite(r.amount) || r.amount < 0 || r.amount > 100000) throw new Error("Each amount must be $0 or more");
    const amount = Math.round(r.amount * 100) / 100;
    const before = now.get(`${r.role}:${r.kind}`);
    if (before === amount) continue;
    await db("bc_commission_rate").insert({ role: r.role, kind: r.kind, amount, changed_by: by, changed_at: db.fn.now() }).onConflict(["role", "kind"]).merge();
    await logSettingChange(`bc_commission_rate:${r.role}:${r.kind}`, before ?? null, amount, by);
    changed += 1;
  }
  return changed;
}

// The day "Buy Center commission lines from the CRM" was last turned on: only cars bought from then get lines, so
// turning it on never adds lines to older cars the sheet already paid.
async function onSince(q: Knex | Knex.Transaction): Promise<string | null> {
  if (!(await getSetting("bcAutoCommission"))) return null;
  const row = await q("app_setting").where({ key: "bc_auto_commission" }).first("changed_at").catch(() => null);
  return row?.changed_at ? new Date(row.changed_at).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
}

const realName = (n: string | null | undefined): string | null => {
  const f = n ? foldName(n) : "";
  if (!f || /^LOGIN \d+$/.test(f)) return null; // "Login 4090": a CRM login with no name
  return f;
};

export interface RateLinePlan {
  person: string;
  roles: BcRole[];
  amount: number;
}

/** The lines the rate table gives one car, from the CRM's people on it. */
export function planLines(people: Partial<Record<BcRole, string | null>>, rateFor: (role: BcRole) => number, samePerson: number): RateLinePlan[] {
  const byPerson = new Map<string, BcRole[]>();
  for (const role of BC_ROLES) {
    const who = realName(people[role]);
    if (!who) continue;
    byPerson.set(who, [...(byPerson.get(who) ?? []), role]);
  }
  return Array.from(byPerson.entries())
    .map(([person, roles]) => {
      const amounts = roles.map(rateFor);
      // samePerson 1: one person in two roles is paid for both (added up); 2: only the larger of the two
      const amount = samePerson === 2 ? Math.max(...amounts) : amounts.reduce((a, b) => a + b, 0);
      return { person, roles, amount };
    })
    .filter((l) => l.amount > 0);
}

/** CRM pull: lines for CRM-added Buy Center cars that have none yet (once per car). Returns how many cars got lines. */
export async function addRateCommissions(trx: Knex.Transaction): Promise<number> {
  const since = await onSince(trx);
  if (!since) return 0;
  const cfg = await loadBookConfig();
  const kindOf = new Map(cfg.channels.filter((c) => c.counts_as === "buy_center" && c.bc_kind).map((c) => [c.name, c.bc_kind as BcKind]));
  if (!kindOf.size) return 0;
  const rates = new Map((await trx("bc_commission_rate").select("role", "kind", "amount")).map((r: { role: string; kind: string; amount: string }) => [`${r.role}:${r.kind}`, Number(r.amount)]));
  const samePerson = Number(await getSetting("bcSamePerson")) || 1;

  const cars: { id: string; base: string; channel: string }[] = await trx("vehicle as v")
    .where("v.created_by", "crm feed")
    .whereIn("v.channel", [...kindOf.keys()])
    .where("v.purchase_date", ">=", since)
    .whereNotExists(trx("bc_rate_applied as a").whereRaw("a.vehicle_id = v.id"))
    .whereNotExists(trx("vehicle_commission as c").whereRaw("c.vehicle_id = v.id").whereIn("c.commission_type", ["bc_buyer", "booker"]))
    .select("v.id", "v.channel", trx.raw("regexp_replace(upper(trim(v.vin)), '(BB)+$', '') as base"));
  if (!cars.length) return 0;
  const crm: { base_vin: string; buyer: string | null; booker: string | null; searcher: string | null; agent: string | null }[] = await trx("crm_vehicle")
    .whereIn("base_vin", cars.map((c) => c.base))
    .select("base_vin", "buyer", "booker", "searcher", "agent");
  const crmBy = new Map(crm.map((r) => [r.base_vin, r]));

  let carsWithLines = 0;
  for (const car of cars) {
    const people = crmBy.get(car.base);
    if (!people) continue;
    const kind = kindOf.get(car.channel) as BcKind;
    const plan = planLines(people, (role) => rates.get(`${role}:${kind}`) ?? STARTING[role], samePerson);
    for (const l of plan) {
      const [line] = await trx("vehicle_commission")
        .insert({ vehicle_id: car.id, payment_id: null, commission_type: "bc_buyer", staff_id: l.person, amount: l.amount, eligible_at: null, paid_at: null })
        .returning(["id"]);
      await trx("bc_commission_entry").insert({
        commission_id: line.id,
        added_by: RATE_ADDED_BY,
        added_by_email: null,
        note: `${l.roles.map((r) => ROLE_LABEL[r]).join(" + ")} on a ${car.channel} car, from the CRM (Settings > Book setup > Buy Center commission)`,
      });
    }
    await trx("bc_rate_applied").insert({ vehicle_id: car.id, lines: plan.length }).onConflict("vehicle_id").ignore();
    if (plan.length) carsWithLines += 1;
  }
  return carsWithLines;
}

/** A BUY_CENTER_COMM upload that has lines for these cars replaces their unpaid rate-table lines. */
export async function dropRateLinesFor(vehicleIds: string[]): Promise<number> {
  if (!vehicleIds.length) return 0;
  await ensureTables();
  return db("vehicle_commission")
    .whereIn("vehicle_id", vehicleIds)
    .whereNull("payment_id")
    .whereNull("paid_at")
    .whereIn("id", db("bc_commission_entry").where({ added_by: RATE_ADDED_BY }).select("commission_id"))
    .del();
}
