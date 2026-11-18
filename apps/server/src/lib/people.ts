import type { Knex } from "knex";
import db from "./db";
import { foldName } from "./nameFold";

// THE PEOPLE DIRECTORY (Michael 2026-11-18). Reps, Buy Center bookers and buyers, everyone paid a commission: today
// they exist only as typed names on cars, commission lines and pay runs, so a name spelled two ways is two people and a
// corrected spelling splits someone's history. Here each person gets a permanent id; every spelling the sheets and the
// apps use is kept as one of their names ("also known as", person_alias); links to their logins in the apps are
// optional, because many are not users of anything (someone who left, a booker who never signs in).
//
// Step 1 (this file): the directory and its matching only. Nothing is counted by person yet: the board, commissions and
// payroll still go by name; the next step switches them over with a before / after check that every total is the same.
//
// Matching works like dealer names (lib/dealerBook.ts): a name is folded (capitals, spaces, Darren's NAME_FOLD); a full
// name nobody else is close to becomes a person by itself; a name close to an existing person (a typo, a first name
// only, a number in brackets) waits under "Names to check" for a person to Link, make a New person or Skip. Nothing is
// guessed, everything is logged (person_change), and nobody is ever deleted: a person who left is marked so.

export interface NameUse {
  source: string;
  label: string;
  count: number;
}

// Where names are kept, in plain words. Each query returns (name, n).
const NAME_SOURCES: { source: string; label: string; sql: string }[] = [
  { source: "book_buyer", label: "Buyer on cars", sql: "select buyer_rep as name, count(*) n from vehicle where coalesce(trim(buyer_rep),'') <> '' group by 1" },
  { source: "book_seller", label: "Seller on cars", sql: "select seller_rep as name, count(*) n from vehicle where coalesce(trim(seller_rep),'') <> '' group by 1" },
  { source: "comm_wholesale_buyer", label: "Wholesale buyer commissions", sql: "select staff_id as name, count(*) n from vehicle_commission where commission_type = 'wholesale_buyer' group by 1" },
  { source: "comm_wholesale_seller", label: "Wholesale seller commissions", sql: "select staff_id as name, count(*) n from vehicle_commission where commission_type = 'wholesale_seller' group by 1" },
  { source: "comm_bc", label: "Buy Center commissions", sql: "select staff_id as name, count(*) n from vehicle_commission where commission_type = 'bc_buyer' group by 1" },
  { source: "pay_run", label: "Pay run lines", sql: "select staff_id as name, count(*) n from pay_run_line group by 1" },
  { source: "pay_adjustment", label: "Bonuses and chargebacks", sql: "select staff_id as name, count(*) n from pay_adjustment group by 1" },
  { source: "d2d_buyer", label: "D2D buyer rep", sql: "select buyer_rep as name, count(*) n from d2d_deal where coalesce(trim(buyer_rep),'') <> '' group by 1" },
  { source: "d2d_seller", label: "D2D seller rep", sql: "select seller_rep as name, count(*) n from d2d_deal where coalesce(trim(seller_rep),'') <> '' group by 1" },
  { source: "lead_booker", label: "Lead source booker", sql: "select booker as name, count(*) n from lead_source where coalesce(trim(booker),'') <> '' group by 1" },
  { source: "login", label: "Rep name on a Stock Data login", sql: "select staff_id as name, count(*) n from app_user where coalesce(trim(staff_id),'') <> '' group by 1" },
];

// Words in the sheets that stand for no person (Darren's placeholders, lib/reps.ts)
const PLACEHOLDERS = new Set(["BUY CENTER", "NOT WHOLESALED", "TRADE", "N/A", "NA", "NONE", "-", "?"]);

let ensured: Promise<void> | null = null;
export function ensurePeopleTables(): Promise<void> {
  if (!ensured) {
    ensured = db
      .raw(
        `
      CREATE TABLE IF NOT EXISTS person (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL,
        status text NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'left')),
        status_reason text,
        note text,
        -- optional links to the person's own accounts; filled in later steps (a person needs none of them)
        app_user_id uuid UNIQUE REFERENCES app_user(id) ON DELETE SET NULL,
        crm_user_id text,
        auction_user_id text,
        fleet_command_user_id text,
        created_by text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS person_alias (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        person_id uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
        alias text NOT NULL UNIQUE,
        source text NOT NULL CHECK (source IN ('sheet', 'hand', 'rename')),
        created_by text,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_person_alias_person ON person_alias(person_id);
      CREATE TABLE IF NOT EXISTS person_name_skip (
        alias text PRIMARY KEY,
        skipped_by text,
        reason text,
        skipped_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS person_change (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        at timestamptz NOT NULL DEFAULT now(),
        by text,
        action text NOT NULL,
        person_id uuid,
        person_name text,
        alias text,
        detail text
      );
      CREATE INDEX IF NOT EXISTS idx_person_change_at ON person_change(at DESC);
    `,
      )
      .then(() => undefined)
      .catch((e) => {
        ensured = null;
        throw e;
      });
  }
  return ensured;
}

// the name as the directory keys it
export const personKey = (raw: string | null | undefined): string => foldName(String(raw ?? ""));
// for comparing spellings: no bracketed number ("AARON CARO (392671)"), letters and spaces only
const bare = (k: string) => k.replace(/\(\s*\d+\s*\)/g, "").replace(/[^A-Z ]/g, "").replace(/\s+/g, " ").trim();

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

// Why a name might be this person, or null. Close = same once a bracketed number is dropped, a first name alone that
// is this person's first name, or at most 2 letters different on a name of 6 letters or more.
export function closeness(name: string, other: string): string | null {
  const a = bare(name);
  const b = bare(other);
  if (!a || !b) return null;
  if (a === b) return "the same name without the number in brackets";
  const aw = a.split(" ");
  const bw = b.split(" ");
  // "TEST REP A" and "TEST REP B": the same words but a different final letter are two people
  if (aw.length === bw.length && aw.length > 1 && aw.slice(0, -1).join(" ") === bw.slice(0, -1).join(" ") && aw.at(-1)!.length === 1 && bw.at(-1)!.length === 1) return null;
  // "SLATER C" and "SLATER COLBY": the same first name, the rest an initial or the start of the other's
  if (aw.length === 2 && bw.length === 2 && aw[0] === bw[0] && aw[1] !== bw[1] && (bw[1].startsWith(aw[1]) || aw[1].startsWith(bw[1])) && Math.min(aw[1].length, bw[1].length) <= 2) {
    return "the same first name and an initial";
  }
  if (aw.length === 1 && bw.length > 1 && bw[0] === a) return "the first name only";
  if (bw.length === 1 && aw.length > 1 && aw[0] === b) return "the full name of this first name";
  if (Math.min(a.length, b.length) >= 6) {
    const d = editDistance(a, b);
    if (d <= 2) return `${d} letter${d === 1 ? "" : "s"} different`;
  }
  return null;
}

// Every name in Stock Data, folded, with where it is used.
export async function collectNames(q: Knex | Knex.Transaction = db): Promise<Map<string, { raws: Set<string>; uses: NameUse[]; total: number }>> {
  const out = new Map<string, { raws: Set<string>; uses: NameUse[]; total: number }>();
  for (const s of NAME_SOURCES) {
    const table = s.sql.match(/from (\w+)/)![1];
    const exists = (await q.raw("SELECT to_regclass(?) AS t", [`public.${table}`])).rows[0]?.t;
    if (!exists) continue;
    const rows: { name: string; n: string | number }[] = (await q.raw(s.sql)).rows;
    for (const r of rows) {
      const key = personKey(r.name);
      if (!key || PLACEHOLDERS.has(key)) continue;
      if (!out.has(key)) out.set(key, { raws: new Set(), uses: [], total: 0 });
      const e = out.get(key)!;
      e.raws.add(String(r.name));
      const n = Number(r.n) || 0;
      const u = e.uses.find((x) => x.source === s.source);
      if (u) u.count += n;
      else e.uses.push({ source: s.source, label: s.label, count: n });
      e.total += n;
    }
  }
  return out;
}

async function log(q: Knex | Knex.Transaction, e: { by: string | null; action: string; personId?: string | null; personName?: string | null; alias?: string | null; detail?: string | null }) {
  await q("person_change").insert({ by: e.by, action: e.action, person_id: e.personId ?? null, person_name: e.personName ?? null, alias: e.alias ?? null, detail: e.detail ?? null });
}

// New names in the sheets: a full name nobody is close to becomes a person by itself; the rest wait under Names to
// check. Busiest names first, so the common spelling becomes the person and its typos wait for a check.
// Returns how many people it added.
export async function syncPeople(by = "names in the book"): Promise<number> {
  await ensurePeopleTables();
  return db.transaction(async (trx) => {
    const names = await collectNames(trx);
    const aliases = new Set<string>((await trx("person_alias").pluck("alias")) as string[]);
    const skipped = new Set<string>((await trx("person_name_skip").pluck("alias")) as string[]);
    const people: { id: string; name: string; aliases: string[] }[] = await peopleWithAliases(trx);
    const known = people.flatMap((p) => p.aliases.map((a) => ({ alias: a, person: p })));
    const waiting = Array.from(names.entries())
      .filter(([k]) => !aliases.has(k) && !skipped.has(k))
      .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]));
    let added = 0;
    for (const [key] of waiting) {
      const fullName = bare(key).split(" ").length >= 2 && !/\(\s*\d+\s*\)/.test(key);
      const close = known.some((k) => closeness(key, k.alias));
      if (!fullName || close) continue;
      const [p] = await trx("person").insert({ name: key, created_by: by }).returning(["id", "name"]);
      await trx("person_alias").insert({ person_id: p.id, alias: key, source: "sheet", created_by: by });
      await log(trx, { by, action: "added", personId: p.id, personName: key, alias: key, detail: "a full name in the book that is close to nobody else's" });
      const person = { id: p.id, name: key, aliases: [key] };
      known.push({ alias: key, person });
      added += 1;
    }
    return added;
  });
}

async function peopleWithAliases(q: Knex | Knex.Transaction) {
  const rows: { id: string; name: string; alias: string | null }[] = await q("person as p").leftJoin("person_alias as a", "a.person_id", "p.id").select("p.id", "p.name", "a.alias");
  const byId = new Map<string, { id: string; name: string; aliases: string[] }>();
  for (const r of rows) {
    if (!byId.has(r.id)) byId.set(r.id, { id: r.id, name: r.name, aliases: [] });
    if (r.alias) byId.get(r.id)!.aliases.push(r.alias);
  }
  return Array.from(byId.values());
}

// The People page: everyone, their names with where each is used, and the names waiting for a check.
export async function peopleDirectory() {
  await syncPeople();
  const [names, people, aliasRows, skipRows, changes, logins] = await Promise.all([
    collectNames(),
    db("person").select("*").orderBy("name"),
    db("person_alias").select("*"),
    db("person_name_skip").select("*").orderBy("alias"),
    db("person_change").orderBy("at", "desc").limit(30),
    db("app_user").select("id", "email", "full_name", "staff_id", "active"),
  ]);
  const loginByStaff = new Map<string, { id: string; email: string; full_name: string | null; active: boolean }[]>();
  for (const u of logins) {
    if (!u.staff_id) continue;
    const k = personKey(u.staff_id);
    if (!loginByStaff.has(k)) loginByStaff.set(k, []);
    loginByStaff.get(k)!.push({ id: u.id, email: u.email, full_name: u.full_name, active: u.active });
  }
  const aliasesBy = new Map<string, typeof aliasRows>();
  for (const a of aliasRows) {
    if (!aliasesBy.has(a.person_id)) aliasesBy.set(a.person_id, []);
    aliasesBy.get(a.person_id)!.push(a);
  }
  const list = people.map((p) => {
    const al = (aliasesBy.get(p.id) || []).map((a) => {
      const n = names.get(a.alias);
      return { id: a.id, alias: a.alias, source: a.source, createdBy: a.created_by, createdAt: a.created_at, spellings: n ? Array.from(n.raws) : [], uses: n?.uses ?? [], total: n?.total ?? 0 };
    });
    al.sort((a, b) => b.total - a.total);
    const uses = new Map<string, NameUse>();
    for (const a of al) for (const u of a.uses) {
      const x = uses.get(u.source);
      if (x) x.count += u.count;
      else uses.set(u.source, { ...u });
    }
    // a login whose rep name is one of this person's names (the login's own link comes in the next step)
    const loginsForNames = al.flatMap((a) => loginByStaff.get(a.alias) || []);
    return {
      id: p.id,
      name: p.name,
      status: p.status,
      statusReason: p.status_reason,
      note: p.note,
      createdBy: p.created_by,
      createdAt: p.created_at,
      links: { appUserId: p.app_user_id, crmUserId: p.crm_user_id, auctionUserId: p.auction_user_id, fleetCommandUserId: p.fleet_command_user_id },
      logins: loginsForNames,
      aliases: al,
      uses: Array.from(uses.values()),
      total: al.reduce((s, a) => s + a.total, 0),
    };
  });
  list.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const aliasSet = new Set(aliasRows.map((a) => a.alias));
  const skipSet = new Set(skipRows.map((s) => s.alias));
  const toCheck = Array.from(names.entries())
    .filter(([k]) => !aliasSet.has(k) && !skipSet.has(k))
    .map(([k, n]) => ({
      name: k,
      spellings: Array.from(n.raws),
      uses: n.uses,
      total: n.total,
      suggestions: list
        .flatMap((p) => p.aliases.map((a) => ({ personId: p.id, personName: p.name, alias: a.alias, why: closeness(k, a.alias) })))
        .filter((s) => s.why)
        .filter((s, i, arr) => arr.findIndex((x) => x.personId === s.personId) === i),
    }))
    .sort((a, b) => b.total - a.total);
  const skipped = skipRows.map((s) => ({ name: s.alias, by: s.skipped_by, reason: s.reason, at: s.skipped_at, total: names.get(s.alias)?.total ?? 0 }));
  return { people: list, toCheck, skipped, changes };
}

export class PersonError extends Error {}

// ---------------------------------------------------------------------------------------------- what a person can do

export async function linkName(alias: string, personId: string, by: string): Promise<void> {
  await ensurePeopleTables();
  const key = personKey(alias);
  await db.transaction(async (trx) => {
    const p = await trx("person").where({ id: personId }).first();
    if (!p) throw new PersonError("That person is not in the directory.");
    const taken = await trx("person_alias").where({ alias: key }).first();
    if (taken) throw new PersonError(`"${key}" is already one of someone's names.`);
    await trx("person_alias").insert({ person_id: personId, alias: key, source: "hand", created_by: by });
    await trx("person_name_skip").where({ alias: key }).del();
    await log(trx, { by, action: "linked", personId, personName: p.name, alias: key });
  });
}

export async function newPerson(alias: string, name: string | null, by: string): Promise<string> {
  await ensurePeopleTables();
  const key = personKey(alias);
  const display = (name || key).trim().replace(/\s+/g, " ");
  if (!display) throw new PersonError("Give the person a name.");
  return db.transaction(async (trx) => {
    if (await trx("person_alias").where({ alias: key }).first()) throw new PersonError(`"${key}" is already one of someone's names.`);
    const [p] = await trx("person").insert({ name: display, created_by: by }).returning("id");
    const id = p.id ?? p;
    await trx("person_alias").insert({ person_id: id, alias: key, source: "hand", created_by: by });
    await trx("person_name_skip").where({ alias: key }).del();
    await log(trx, { by, action: "added", personId: id, personName: display, alias: key, detail: "made a new person from this name" });
    return id;
  });
}

export async function skipName(alias: string, reason: string | null, by: string): Promise<void> {
  await ensurePeopleTables();
  const key = personKey(alias);
  await db("person_name_skip").insert({ alias: key, skipped_by: by, reason }).onConflict("alias").merge();
  await log(db, { by, action: "skipped", alias: key, detail: reason });
}

export async function unskipName(alias: string, by: string): Promise<void> {
  await ensurePeopleTables();
  const key = personKey(alias);
  await db("person_name_skip").where({ alias: key }).del();
  await log(db, { by, action: "brought back", alias: key });
}

// Take a name off a person (a wrong link): it goes back to Names to check. Needs a reason; the person keeps their
// other names. A person's last name can be taken off too (they then show "no names in the book").
export async function unlinkName(aliasId: string, reason: string, by: string): Promise<void> {
  await ensurePeopleTables();
  if (!reason || reason.trim().length < 5) throw new PersonError("Say why (5 characters or more).");
  await db.transaction(async (trx) => {
    const a = await trx("person_alias").where({ id: aliasId }).first();
    if (!a) throw new PersonError("That name is not linked to anyone.");
    const p = await trx("person").where({ id: a.person_id }).first();
    await trx("person_alias").where({ id: aliasId }).del();
    await log(trx, { by, action: "unlinked", personId: a.person_id, personName: p?.name, alias: a.alias, detail: reason.trim() });
  });
}

// The name shown for a person. The old name stays one of their names, so the sheets still find them.
export async function renamePerson(personId: string, name: string, by: string): Promise<void> {
  await ensurePeopleTables();
  const display = name.trim().replace(/\s+/g, " ");
  if (!display) throw new PersonError("Give the person a name.");
  await db.transaction(async (trx) => {
    const p = await trx("person").where({ id: personId }).first();
    if (!p) throw new PersonError("That person is not in the directory.");
    if (p.name === display) return;
    await trx("person").where({ id: personId }).update({ name: display, updated_at: trx.fn.now() });
    const oldKey = personKey(p.name);
    if (oldKey && !(await trx("person_alias").where({ alias: oldKey }).first())) {
      await trx("person_alias").insert({ person_id: personId, alias: oldKey, source: "rename", created_by: by });
    }
    await log(trx, { by, action: "renamed", personId, personName: display, alias: p.name, detail: `${p.name} → ${display}` });
  });
}

// Current or left. Nobody is deleted: someone who left keeps every name, car, commission and payment.
export async function setPersonStatus(personId: string, status: "current" | "left", reason: string | null, by: string): Promise<void> {
  await ensurePeopleTables();
  await db.transaction(async (trx) => {
    const p = await trx("person").where({ id: personId }).first();
    if (!p) throw new PersonError("That person is not in the directory.");
    await trx("person").where({ id: personId }).update({ status, status_reason: reason, updated_at: trx.fn.now() });
    await log(trx, { by, action: status === "left" ? "marked left" : "marked current", personId, personName: p.name, detail: reason });
  });
}

// Testing: people made only from TEST names (the test scenarios' reps) go when test data is cleared.
export async function removeTestPeople(q: Knex | Knex.Transaction): Promise<number> {
  if (!(await q.raw("SELECT to_regclass('public.person') AS t")).rows[0]?.t) return 0;
  const ids: string[] = (
    await q.raw(`select p.id from person p where p.name like 'TEST %'
      and not exists (select 1 from person_alias a where a.person_id = p.id and a.alias not like 'TEST %')`)
  ).rows.map((r: { id: string }) => r.id);
  if (!ids.length) return 0;
  await q("person_name_skip").where("alias", "like", "TEST %").del();
  return q("person").whereIn("id", ids).del();
}
