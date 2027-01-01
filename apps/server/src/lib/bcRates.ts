import type { Knex } from "knex";
import db from "./db";
import { getSetting, logSettingChange } from "./appSettings";
import { loadBookConfig } from "./bookConfig";
import { ensureBcEntryTable } from "./buyCenter";
import { ensurePeopleTables } from "./people";
import { foldName, foldSpelling } from "./nameFold";
import { ensureCommissionPaymentTable } from "./payroll/commissionPayments";

// Buy Center commission rate table (Michael 2026-12-15: "lets add default, etc", there was no place for a commission
// formula). Darren's sheet never worked these out: every BUY_CENTER_COMM line is typed by hand. Matched against the
// CRM's people on 712 of the sheet's cars (2026-12-15, "base on the stockdata sheet how can this be set up to
// reproduce"), the typed lines follow one rule: $300 a car between the buyer ($200) and the booker ($100); a buyer who
// also booked gets the $300; a booker who is never paid Buy Center commission (People: the person's "Paid Buy Center
// commission" unticked) leaves their $100 to the buyer; the searcher and the agent are not paid separately; and the
// override (a manager's cut: one person, JAMES ONKEN in the sheet, paid on every car whoever bought it) gets $50.
// No name is filled in at first, on any server (Michael, 2026-12-15: "dont default a name on dev or prod"): Tech
// Support types it in Settings. That rule gives the same amounts as the
// sheet on 473 of the 712 cars; the rest are hand extras ($225 / $125, a second $100) still typed on Buy Center.
// Those are the starting amounts; Settings > Book setup > Buy Center commission changes them, per role and per kind of
// Buy Center car (regular, fleet, driveway).
//
// Settings > Book Rules (Payroll) "Buy Center commission lines from the CRM" (off at first): when on, a car the CRM
// adds to the book (from the day it was turned on) gets its lines once. The lines are ordinary bc_buyer lines,
// recorded in bc_commission_entry as added by "Rate table", so Payroll counts them and they can be removed like a typed
// line. A BUY_CENTER_COMM upload that has lines for the car replaces its unpaid rate-table lines (a typed amount wins).

export const CRM_ROLES = ["buyer", "booker", "searcher", "agent"] as const;
export type CrmRole = (typeof CRM_ROLES)[number];
// the rate table's rows: the CRM's people on the purchase, then the override (one named person on every car)
export const BC_ROLES = [...CRM_ROLES, "override"] as const;
export type BcRole = (typeof BC_ROLES)[number];
export const BC_KINDS = ["regular", "fleet", "driveway"] as const;
export type BcKind = (typeof BC_KINDS)[number];
export const RATE_ADDED_BY = "Rate table";
const STARTING: Record<BcRole, number> = { buyer: 200, booker: 100, searcher: 0, agent: 0, override: 50 };
const ROLE_LABEL: Record<BcRole, string> = { buyer: "Buyer", booker: "Booker", searcher: "Searcher", agent: "Agent", override: "Override" };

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
        CREATE TABLE IF NOT EXISTS bc_rate_override (
          id integer PRIMARY KEY CHECK (id = 1),
          name text,
          changed_by text,
          changed_at timestamptz
        );
      `);
      for (const role of BC_ROLES)
        for (const kind of BC_KINDS) {
          await db("bc_commission_rate").insert({ role, kind, amount: STARTING[role] }).onConflict(["role", "kind"]).ignore();
          // an amount nobody has changed follows the starting amount (the first table, 2026-12-15, started the
          // searcher and the agent at $50)
          await db("bc_commission_rate").where({ role, kind }).whereNull("changed_by").update({ amount: STARTING[role] });
        }
      await db("bc_rate_override").insert({ id: 1, name: null }).onConflict("id").ignore();
      await ensureBcEntryTable();
      await ensurePeopleTables();
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

/** Call before a pull opens its transaction (creates the tables on its own connection). */
export const ensureBcRateTables = ensureTables;

export interface BcRatesView {
  rates: BcRate[];
  starting: Record<BcRole, number>;
  override: { name: string | null; changedBy: string | null; changedAt: string | null };
  // People with "Paid Buy Center commission" unticked
  notPaid: { id: string; name: string }[];
  // people the book's typed lines never paid on cars the CRM names them on (3 or more), still ticked on People
  suggestNotPaid: { id: string; name: string; cars: number }[];
}

export async function bcRates(): Promise<BcRatesView> {
  await ensureTables();
  const rows: { role: BcRole; kind: BcKind; amount: string; changed_by: string | null; changed_at: Date | null }[] = await db("bc_commission_rate").select("*");
  const rates = rows
    .filter((r) => (BC_ROLES as readonly string[]).includes(r.role) && (BC_KINDS as readonly string[]).includes(r.kind))
    .map((r) => ({ role: r.role, kind: r.kind, amount: Number(r.amount), changedBy: r.changed_by, changedAt: r.changed_at ? new Date(r.changed_at).toISOString() : null }))
    .sort((a, b) => BC_ROLES.indexOf(a.role) - BC_ROLES.indexOf(b.role) || BC_KINDS.indexOf(a.kind) - BC_KINDS.indexOf(b.kind));
  const o = await db("bc_rate_override").where({ id: 1 }).first();
  const notPaid: { id: string; name: string }[] = await db("person").where({ bc_commission: false }).select("id", "name").orderBy("name");
  return {
    rates,
    starting: STARTING,
    override: { name: o?.name ?? null, changedBy: o?.changed_by ?? null, changedAt: o?.changed_at ? new Date(o.changed_at).toISOString() : null },
    notPaid,
    suggestNotPaid: await neverPaid(),
  };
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

/** The override: one person paid on every Buy Center car the rate table gives lines (empty = nobody). */
export async function setBcOverride(name: string | null, by: string): Promise<boolean> {
  await ensureTables();
  const clean = name && name.trim() ? foldSpelling(name) : null;
  const before = await db("bc_rate_override").where({ id: 1 }).first();
  if ((before?.name ?? null) === clean) return false;
  await db("bc_rate_override").where({ id: 1 }).update({ name: clean, changed_by: by, changed_at: db.fn.now() });
  await logSettingChange("bc_commission_override", before?.name ?? null, clean, by);
  return true;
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

// Every person by each name they are known by (as foldName gives it), with their "Paid Buy Center commission" tick
async function personByName(q: Knex | Knex.Transaction = db): Promise<Map<string, { id: string; name: string; paid: boolean }>> {
  const rows: { id: string; name: string; bc_commission: boolean | null; alias: string | null }[] = await q("person as p")
    .leftJoin("person_alias as a", "a.person_id", "p.id")
    .select("p.id", "p.name", "p.bc_commission", "a.alias");
  const out = new Map<string, { id: string; name: string; paid: boolean }>();
  for (const r of rows) {
    const p = { id: r.id, name: r.name, paid: r.bc_commission !== false };
    for (const n of [r.name, r.alias]) {
      if (!n) continue;
      out.set(foldSpelling(n), p);
      out.set(foldName(n), p);
    }
  }
  return out;
}

// Who the book's Buy Center lines never paid although the CRM names them as buyer or booker on the car: on cars that
// have typed lines, a person named on 3 or more of them and paid on none.
async function neverPaid(): Promise<{ id: string; name: string; cars: number }[]> {
  if (!(await db.raw("select to_regclass('public.crm_vehicle') as t")).rows[0]?.t) return [];
  const rows: { buyer: string | null; booker: string | null; staff: string[] | null }[] = (
    await db.raw(`
      select cv.buyer, cv.booker, array_agg(c.staff_id) as staff
      from vehicle v
      join crm_vehicle cv on cv.base_vin = regexp_replace(upper(trim(v.vin)), '(BB[2-9]{0,1})+$', '')
      join vehicle_commission c on c.vehicle_id = v.id and c.commission_type = 'bc_buyer'
      group by v.id, cv.buyer, cv.booker`)
  ).rows;
  const tally = new Map<string, { cars: number; paid: number }>();
  for (const r of rows) {
    const paid = new Set((r.staff || []).map((s) => foldName(s)));
    for (const who of new Set([realName(r.buyer), realName(r.booker)].filter((x): x is string => !!x))) {
      const t = tally.get(who) ?? { cars: 0, paid: 0 };
      t.cars += 1;
      if (paid.has(who)) t.paid += 1;
      tally.set(who, t);
    }
  }
  const people = await personByName();
  const out = new Map<string, { id: string; name: string; cars: number }>();
  for (const [who, t] of tally) {
    if (t.cars < 3 || t.paid > 0) continue;
    const p = people.get(who);
    if (p && p.paid) out.set(p.id, { id: p.id, name: p.name, cars: (out.get(p.id)?.cars ?? 0) + t.cars });
  }
  return Array.from(out.values()).sort((a, b) => b.cars - a.cars || a.name.localeCompare(b.name));
}

export interface RateLinePlan {
  person: string;
  // what the line is for, in plain words ("Buyer", "Booker's share (… is not paid Buy Center commission)")
  parts: string[];
  amount: number;
}

/**
 * The lines the rate table gives one car, from the CRM's people on it.
 * - one person in two roles: samePerson 1 adds the amounts up, 2 pays only the larger;
 * - someone not paid Buy Center commission (People) gets no line; their amount goes to the buyer when the buyer is paid;
 *   a buyer who is not paid gets nothing, and nobody gets their share;
 * - the override gets their amount on every car, as a line of its own;
 * - a split (the CRM's Check the Purchase lists more than one buyer or booker): that role's amount is shared evenly
 *   between them, each share following the rules above (Darren 2026-12-16: "two bookers will split, or two buyers").
 */
type SplitPeople = { buyers?: unknown; bookers?: unknown };
const splitNames = (list: unknown): string[] => {
  const names = (Array.isArray(list) ? list : []).map((p) => realName(p && typeof p === "object" ? (p as { name?: string | null }).name : null)).filter((n): n is string => !!n);
  return Array.from(new Set(names));
};

export function planLines(
  people: Partial<Record<CrmRole, string | null>> & SplitPeople,
  rateFor: (role: BcRole) => number,
  samePerson: number,
  isPaid: (name: string) => boolean = () => true,
  override: string | null = null,
): RateLinePlan[] {
  const buyer = realName(people.buyer);
  const buyerPaid = !!buyer && isPaid(buyer);
  const byPerson = new Map<string, { roles: { role: CrmRole; amount: number; of: number }[]; passed: { role: CrmRole; from: string; amount: number }[] }>();
  const entry = (who: string) => {
    if (!byPerson.has(who)) byPerson.set(who, { roles: [], passed: [] });
    return byPerson.get(who)!;
  };
  const cents = (n: number) => Math.round(n * 100) / 100;
  for (const role of CRM_ROLES) {
    const main = realName(people[role]);
    const split = role === "buyer" ? splitNames(people.buyers) : role === "booker" ? splitNames(people.bookers) : [];
    const everyone = split.length > 1 ? split : main ? [main] : [];
    if (!everyone.length) continue;
    // even shares; the first person (the CRM's main one) takes the odd cent so the shares add up to the amount
    const each = Math.floor((rateFor(role) * 100) / everyone.length) / 100;
    everyone.forEach((who, i) => {
      const share = i === 0 ? cents(rateFor(role) - each * (everyone.length - 1)) : each;
      if (isPaid(who)) entry(who).roles.push({ role, amount: share, of: everyone.length });
      else if (role !== "buyer" && buyerPaid && who !== buyer) entry(buyer!).passed.push({ role, from: who, amount: share });
    });
  }
  const lines: RateLinePlan[] = Array.from(byPerson.entries()).map(([person, e]) => {
    const amounts = e.roles.map((r) => r.amount);
    const own = !amounts.length ? 0 : samePerson === 2 ? Math.max(...amounts) : amounts.reduce((a, b) => a + b, 0);
    const passed = e.passed.filter((p) => p.amount > 0);
    return {
      person,
      parts: [
        ...e.roles.filter((r) => r.amount > 0).map((r) => (r.of > 1 ? `${ROLE_LABEL[r.role]} (split ${r.of} ways)` : ROLE_LABEL[r.role])),
        ...passed.map((p) => `${ROLE_LABEL[p.role]}'s share (${p.from} is not paid Buy Center commission)`),
      ],
      amount: cents(own + passed.reduce((a, p) => a + p.amount, 0)),
    };
  });
  const o = realName(override);
  if (o && rateFor("override") > 0) lines.push({ person: o, parts: [ROLE_LABEL.override], amount: rateFor("override") });
  return lines.filter((l) => l.amount > 0);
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
  const directory = await personByName(trx);
  const isPaid = (name: string) => directory.get(name)?.paid ?? true;
  const override: string | null = (await trx("bc_rate_override").where({ id: 1 }).first())?.name ?? null;

  const cars: { id: string; base: string; channel: string }[] = await trx("vehicle as v")
    .where("v.created_by", "crm feed")
    .whereIn("v.channel", [...kindOf.keys()])
    .where("v.purchase_date", ">=", since)
    .whereNotExists(trx("bc_rate_applied as a").whereRaw("a.vehicle_id = v.id"))
    .whereNotExists(trx("vehicle_commission as c").whereRaw("c.vehicle_id = v.id").whereIn("c.commission_type", ["bc_buyer", "booker"]))
    .select("v.id", "v.channel", trx.raw("regexp_replace(upper(trim(v.vin)), '(BB[2-9]{0,1})+$', '') as base"));
  if (!cars.length) return 0;
  const crm: ({ base_vin: string; buyer: string | null; booker: string | null; searcher: string | null; agent: string | null } & SplitPeople)[] = await trx("crm_vehicle")
    .whereIn("base_vin", cars.map((c) => c.base))
    .select("base_vin", "buyer", "booker", "searcher", "agent", "buyers", "bookers");
  const crmBy = new Map(crm.map((r) => [r.base_vin, r]));

  let carsWithLines = 0;
  for (const car of cars) {
    const onCar = crmBy.get(car.base);
    if (!onCar) continue;
    const kind = kindOf.get(car.channel) as BcKind;
    const plan = planLines(onCar, (role) => rates.get(`${role}:${kind}`) ?? STARTING[role], samePerson, isPaid, override);
    for (const l of plan) {
      const [line] = await trx("vehicle_commission")
        .insert({ vehicle_id: car.id, payment_id: null, commission_type: "bc_buyer", staff_id: l.person, amount: l.amount, eligible_at: null, paid_at: null })
        .returning(["id"]);
      await trx("bc_commission_entry").insert({
        commission_id: line.id,
        added_by: RATE_ADDED_BY,
        added_by_email: null,
        note: `${l.parts.join(" + ")} on a ${car.channel} car, from the CRM (Settings > Book setup > Buy Center commission)`,
      });
    }
    await trx("bc_rate_applied").insert({ vehicle_id: car.id, lines: plan.length }).onConflict("vehicle_id").ignore();
    if (plan.length) carsWithLines += 1;
  }
  return carsWithLines;
}

/**
 * What the rate table pays on these cars, whatever the "lines from the CRM" switch says: the Add a commission dialog
 * fills the amount from it (Michael 2026-12-15: "isnt that what we built the commission settings for, to default the
 * value here?"). A car that is not Buy Center, or the CRM does not have, gets no lines.
 */
export async function ratePlanForCars(cars: { id: string; vin: string; channel: string | null }[]): Promise<Map<string, { kind: BcKind; lines: RateLinePlan[] }>> {
  const out = new Map<string, { kind: BcKind; lines: RateLinePlan[] }>();
  if (!cars.length) return out;
  await ensureTables();
  const cfg = await loadBookConfig();
  const kindOf = new Map(cfg.channels.filter((c) => c.counts_as === "buy_center" && c.bc_kind).map((c) => [c.name, c.bc_kind as BcKind]));
  const bcCars = cars.filter((c) => c.channel && kindOf.has(c.channel));
  if (!bcCars.length) return out;
  const base = (vin: string) => String(vin).trim().toUpperCase().replace(/(BB[2-9]{0,1})+$/, "");
  const crm: ({ base_vin: string; buyer: string | null; booker: string | null; searcher: string | null; agent: string | null } & SplitPeople)[] = await db("crm_vehicle")
    .whereIn("base_vin", bcCars.map((c) => base(c.vin)))
    .select("base_vin", "buyer", "booker", "searcher", "agent", "buyers", "bookers")
    .catch(() => []);
  if (!crm.length) return out;
  const crmBy = new Map(crm.map((r) => [r.base_vin, r]));
  const rates = new Map((await db("bc_commission_rate").select("role", "kind", "amount")).map((r: { role: string; kind: string; amount: string }) => [`${r.role}:${r.kind}`, Number(r.amount)]));
  const samePerson = Number(await getSetting("bcSamePerson")) || 1;
  const directory = await personByName();
  const isPaid = (name: string) => directory.get(name)?.paid ?? true;
  const override: string | null = (await db("bc_rate_override").where({ id: 1 }).first())?.name ?? null;
  for (const car of bcCars) {
    const onCar = crmBy.get(base(car.vin));
    if (!onCar) continue;
    const kind = kindOf.get(car.channel as string) as BcKind;
    out.set(car.id, { kind, lines: planLines(onCar, (role) => rates.get(`${role}:${kind}`) ?? STARTING[role], samePerson, isPaid, override) });
  }
  return out;
}

/**
 * A BUY_CENTER_COMM upload that has lines for these cars replaces their unpaid rate-table lines, and the ones a person typed
 * as paid on Payroll > Sheet view: that payment then goes on the sheet's own line (payroll/commissionPayments.ts).
 */
export async function dropRateLinesFor(vehicleIds: string[]): Promise<number> {
  if (!vehicleIds.length) return 0;
  await ensureTables();
  await ensureCommissionPaymentTable();
  return db("vehicle_commission")
    .whereIn("vehicle_id", vehicleIds)
    .whereNull("payment_id")
    .where((q) => q.whereNull("paid_at").orWhereNotNull("payment_typed_by"))
    .whereIn("id", db("bc_commission_entry").where({ added_by: RATE_ADDED_BY }).select("commission_id"))
    .del();
}
