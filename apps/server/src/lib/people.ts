import type { Knex } from "knex";
import db from "./db";
import { foldSpelling } from "./nameFold";

// THE PEOPLE DIRECTORY (Michael 2026-11-18). Reps, Buy Center bookers and buyers, everyone paid a commission: today
// they exist only as typed names on cars, commission lines and pay runs, so a name spelled two ways is two people and a
// corrected spelling splits someone's history. Here each person gets a permanent id; every spelling the sheets and the
// apps use is kept as one of their names ("also known as", person_alias); links to their logins in the apps are
// optional, because many are not users of anything (someone who left, a booker who never signs in).
//
// Step 3 (2026-12-09): everything that groups by name counts by person through foldName() (lib/nameFold.ts, loaded by
// lib/nameDirectory.ts): a spelling linked here is that person on Payroll, the boards and a rep's own cars. Rows keep the
// name as typed; who it is is decided here, at the moment it is counted.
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
  // a bonus or chargeback removed before its run is not a use of the name (2026-12-11)
  { source: "pay_adjustment", label: "Bonuses and chargebacks", sql: "select staff_id as name, count(*) n from pay_adjustment where removed_at is null group by 1" },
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
      -- a name can also come from an app (a CRM user's name)
      ALTER TABLE person_alias DROP CONSTRAINT IF EXISTS person_alias_source_check;
      ALTER TABLE person_alias ADD CONSTRAINT person_alias_source_check CHECK (source IN ('sheet', 'hand', 'rename', 'app'));
      -- STEP 2: a person's accounts in the apps, by THAT APP'S USER ID (never by name), so a renamed or corrected
      -- user is still the same person. A person can have none, or more than one in an app (an old and a new login).
      CREATE TABLE IF NOT EXISTS person_link (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        person_id uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
        system text NOT NULL CHECK (system IN ('crm', 'auction', 'fleet_command')),
        external_id text NOT NULL,
        name text,
        email text,
        how text NOT NULL,
        linked_by text,
        linked_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (system, external_id)
      );
      CREATE INDEX IF NOT EXISTS idx_person_link_person ON person_link(person_id);
      -- 2026-12-09: the first plan's one-id-per-app columns on person were never filled; person_link (below, by each
      -- app's own user id, any number per person) replaced them
      ALTER TABLE person DROP COLUMN IF EXISTS app_user_id, DROP COLUMN IF EXISTS crm_user_id, DROP COLUMN IF EXISTS auction_user_id, DROP COLUMN IF EXISTS fleet_command_user_id;
      CREATE TABLE IF NOT EXISTS person_link_skip (
        system text NOT NULL,
        external_id text NOT NULL,
        skipped_by text,
        reason text,
        skipped_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (system, external_id)
      );
      -- 2026-12-15: whether the person is paid Buy Center commission (lib/bcRates.ts): unticked, the rate table gives
      -- them no line and a booker's amount goes to the buyer (the sheet never paid some bookers)
      ALTER TABLE person ADD COLUMN IF NOT EXISTS bc_commission boolean NOT NULL DEFAULT true;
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
// (the spelling only: People decides who a spelling is, so it must not ask itself; lib/nameDirectory.ts)
export const personKey = (raw: string | null | undefined): string => foldSpelling(String(raw ?? ""));

// A login's name in its app becomes one of the person's spellings when nobody has it yet, so the name that app sends
// on cars (the CRM's buyer / booker) counts as them too. Returns whether it was added.
async function addAppSpelling(q: Knex | Knex.Transaction, personId: string, name: string | null | undefined, by: string): Promise<boolean> {
  const key = personKey(name);
  if (!key || PLACEHOLDERS.has(key)) return false;
  if (await q("person_alias").where({ alias: key }).first()) return false;
  if (await q("person_name_skip").where({ alias: key }).first()) return false;
  await q("person_alias").insert({ person_id: personId, alias: key, source: "app", created_by: by });
  return true;
}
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
      // "AARON CARO (392671)": the same name as exactly one person once the number in brackets is dropped links by itself
      if (/\(\s*\d+\s*\)/.test(key)) {
        const same = known.filter((k) => bare(k.alias) === bare(key) && !/\(\s*\d+\s*\)/.test(k.alias));
        const owners = new Set(same.map((s) => s.person.id));
        if (owners.size === 1) {
          const person = same[0].person;
          await trx("person_alias").insert({ person_id: person.id, alias: key, source: "sheet", created_by: by });
          await log(trx, { by, action: "linked", personId: person.id, personName: person.name, alias: key, detail: "the same name with a number in brackets" });
          known.push({ alias: key, person });
          continue;
        }
      }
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

// ---------------------------------------------------------------------------------------------- step 2: app users

export type AppSystem = "crm" | "auction" | "fleet_command";
export const APP_LABEL: Record<AppSystem, string> = { crm: "CRM", auction: "Auction", fleet_command: "Fleet Command" };

export interface AppUser {
  system: AppSystem;
  externalId: string;
  name: string | null;
  email: string | null;
  uses: NameUse[];
  total: number;
  // the login is deleted in the app, or no longer in the app's list of logins at all
  deleted: boolean;
  gone: boolean;
}

// The CRM's logins: every login from its users list (crm_user, each CRM pull), with how many purchased cars each worked
// per role (crm_vehicle). The Auction and Fleet Command will add theirs the same way once their feeds send them.
export async function collectAppUsers(q: Knex | Knex.Transaction = db): Promise<AppUser[]> {
  const out = new Map<string, AppUser>();
  const has = async (table: string, col: string) =>
    (await q.raw("select 1 from information_schema.columns where table_name = ? and column_name = ?", [table, col])).rows.length > 0;
  if (await has("crm_user", "crm_user_id")) {
    const rows: { crm_user_id: string; name: string | null; email: string | null; deleted: boolean; gone_at: string | null }[] = await q("crm_user").select("*");
    for (const r of rows) {
      out.set(`crm|${r.crm_user_id}`, { system: "crm", externalId: r.crm_user_id, name: r.name, email: r.email, uses: [], total: 0, deleted: !!r.deleted, gone: !!r.gone_at });
    }
  }
  // the Auction's and Fleet Command's staff logins (lib/appLogins.ts), with how many cars or sales each worked when the
  // app says so (counted from the copies below)
  if (await has("app_login", "external_id")) {
    const rows: { system: AppSystem; external_id: string; name: string | null; email: string | null; deleted: boolean; gone_at: string | null }[] = await q("app_login").select("*");
    for (const r of rows) {
      out.set(`${r.system}|${r.external_id}`, { system: r.system, externalId: r.external_id, name: r.name, email: r.email, uses: [], total: 0, deleted: !!r.deleted, gone: !!r.gone_at });
    }
  }
  if (await has("crm_vehicle", "buyer_crm_user_id")) {
    for (const role of ["buyer", "searcher", "booker", "agent"] as const) {
      const rows: { id: string; name: string | null; email: string | null; n: string }[] = (
        await q.raw(
          `select ${role}_crm_user_id as id, max(${role}) as name, max(${role}_email) as email, count(*) n
           from crm_vehicle where ${role}_crm_user_id is not null group by 1`,
        )
      ).rows;
      for (const r of rows) {
        const key = `crm|${r.id}`;
        if (!out.has(key)) out.set(key, { system: "crm", externalId: r.id, name: r.name, email: r.email, uses: [], total: 0, deleted: false, gone: false });
        const u = out.get(key)!;
        u.name = u.name || r.name;
        u.email = u.email || r.email;
        u.uses.push({ source: `crm_${role}`, label: `CRM ${role} on purchased cars`, count: Number(r.n) });
        u.total += Number(r.n);
      }
    }
  }
  return Array.from(out.values()).sort((a, b) => b.total - a.total);
}

// Link the apps' users: an exact name that is exactly one person's name links by itself; anything else waits under
// "App users to check". Returns how many links it made.
export async function syncAppLinks(by = "the apps' users"): Promise<number> {
  await ensurePeopleTables();
  return db.transaction(async (trx) => {
    const users = await collectAppUsers(trx);
    const linked = new Set<string>(((await trx("person_link").select("system", "external_id")) as { system: string; external_id: string }[]).map((l) => `${l.system}|${l.external_id}`));
    const skipped = new Set<string>(((await trx("person_link_skip").select("system", "external_id")) as { system: string; external_id: string }[]).map((l) => `${l.system}|${l.external_id}`));
    const people = await peopleWithAliases(trx);
    // HANDS OFF (Michael 2026-11-18: "if the emails match it is clear who it links to"): every email a person is already
    // known by, from their logins in any app and the Stock Data login whose rep name is one of their names. An email
    // that belongs to exactly one person links a login to them by itself.
    const emailOwners = new Map<string, Set<string>>();
    const addEmail = (email: string | null | undefined, personId: string) => {
      const e = (email || "").trim().toLowerCase();
      if (!e || !e.includes("@")) return;
      if (!emailOwners.has(e)) emailOwners.set(e, new Set());
      emailOwners.get(e)!.add(personId);
    };
    for (const l of (await trx("person_link").select("person_id", "email", "system", "external_id")) as { person_id: string; email: string | null; system: string; external_id: string }[]) {
      addEmail(l.email, l.person_id);
      addEmail(users.find((u) => u.system === l.system && u.externalId === l.external_id)?.email, l.person_id);
    }
    const aliasOwner = new Map<string, string>();
    for (const p of people) for (const a of p.aliases) aliasOwner.set(a, p.id);
    for (const s of (await trx("app_user").whereNotNull("staff_id").select("email", "staff_id")) as { email: string; staff_id: string }[]) {
      const pid = aliasOwner.get(personKey(s.staff_id));
      if (pid) addEmail(s.email, pid);
    }
    let made = 0;
    // two passes: a login linked by name in the first pass gives its email to the second (e.g. the CRM's Cody, then the
    // Auction login with the same email)
    for (let pass = 0; pass < 2; pass++)
    for (const u of users) {
      const id = `${u.system}|${u.externalId}`;
      if (linked.has(id) || skipped.has(id)) continue;
      const email = (u.email || "").trim().toLowerCase();
      const byEmail = email ? emailOwners.get(email) : undefined;
      if (byEmail && byEmail.size === 1) {
        const pid = Array.from(byEmail)[0];
        const p = people.find((x) => x.id === pid);
        await trx("person_link").insert({ person_id: pid, system: u.system, external_id: u.externalId, name: u.name, email: u.email, how: "the same email as their other login", linked_by: by });
        await log(trx, { by, action: `linked to a ${APP_LABEL[u.system]} user`, personId: pid, personName: p?.name ?? null, alias: u.name, detail: `${APP_LABEL[u.system]} user ${u.email}, the same email` });
        if (await addAppSpelling(trx, pid, u.name, by)) p?.aliases.push(personKey(u.name));
        linked.add(id);
        made += 1;
        continue;
      }
      if (!u.name) continue;
      const key = personKey(u.name);
      const exact = people.filter((p) => p.aliases.includes(key));
      if (exact.length === 1) {
        await trx("person_link").insert({ person_id: exact[0].id, system: u.system, external_id: u.externalId, name: u.name, email: u.email, how: "the same name as one of theirs", linked_by: by });
        linked.add(id);
        addEmail(u.email, exact[0].id);
        await log(trx, { by, action: `linked to a ${APP_LABEL[u.system]} user`, personId: exact[0].id, personName: exact[0].name, alias: u.name, detail: `${APP_LABEL[u.system]} user ${u.email || u.externalId}, the same name` });
        made += 1;
        continue;
      }
      // Anything else (two people with that name, a close spelling, or nobody in the book yet) waits under "App users
      // to check" for a person to Link, make a New person or Skip. An app user never becomes a person by itself: the
      // apps have placeholder and test accounts ("Legacy Buyer", "Demo User") that are no one.
    }
    return made;
  });
}

export async function linkAppUser(system: AppSystem, externalId: string, personId: string, by: string): Promise<void> {
  await ensurePeopleTables();
  await db.transaction(async (trx) => {
    const p = await trx("person").where({ id: personId }).first();
    if (!p) throw new PersonError("That person is not in the directory.");
    if (await trx("person_link").where({ system, external_id: externalId }).first()) throw new PersonError("That user is already linked to someone.");
    const u = (await collectAppUsers(trx)).find((x) => x.system === system && x.externalId === externalId);
    await trx("person_link").insert({ person_id: personId, system, external_id: externalId, name: u?.name ?? null, email: u?.email ?? null, how: "linked by hand", linked_by: by });
    await trx("person_link_skip").where({ system, external_id: externalId }).del();
    await addAppSpelling(trx, personId, u?.name, by);
    await log(trx, { by, action: `linked to a ${APP_LABEL[system]} user`, personId, personName: p.name, alias: u?.name ?? null, detail: `${APP_LABEL[system]} user ${u?.email || externalId}, by hand` });
  });
}

export async function newPersonFromAppUser(system: AppSystem, externalId: string, name: string | null, by: string): Promise<string> {
  await ensurePeopleTables();
  return db.transaction(async (trx) => {
    if (await trx("person_link").where({ system, external_id: externalId }).first()) throw new PersonError("That user is already linked to someone.");
    const u = (await collectAppUsers(trx)).find((x) => x.system === system && x.externalId === externalId);
    const display = (name || u?.name || "").trim().replace(/\s+/g, " ");
    if (!display) throw new PersonError("Give the person a name.");
    const [p] = await trx("person").insert({ name: display, created_by: by }).returning("id");
    const pid = p.id ?? p;
    const key = personKey(u?.name || display);
    if (!(await trx("person_alias").where({ alias: key }).first())) await trx("person_alias").insert({ person_id: pid, alias: key, source: "app", created_by: by });
    await trx("person_link").insert({ person_id: pid, system, external_id: externalId, name: u?.name ?? null, email: u?.email ?? null, how: "linked by hand", linked_by: by });
    await trx("person_link_skip").where({ system, external_id: externalId }).del();
    await log(trx, { by, action: "added", personId: pid, personName: display, alias: u?.name ?? null, detail: `made from ${APP_LABEL[system]} user ${u?.email || externalId}` });
    return pid;
  });
}

export async function skipAppUser(system: AppSystem, externalId: string, reason: string | null, by: string): Promise<void> {
  await ensurePeopleTables();
  await db("person_link_skip").insert({ system, external_id: externalId, skipped_by: by, reason }).onConflict(["system", "external_id"]).merge();
  await log(db, { by, action: `skipped a ${APP_LABEL[system]} user`, alias: externalId, detail: reason });
}

export async function unskipAppUser(system: AppSystem, externalId: string, by: string): Promise<void> {
  await ensurePeopleTables();
  await db("person_link_skip").where({ system, external_id: externalId }).del();
  await log(db, { by, action: `brought back a ${APP_LABEL[system]} user`, alias: externalId });
}

export async function unlinkAppUser(linkId: string, reason: string, by: string): Promise<void> {
  await ensurePeopleTables();
  if (!reason || reason.trim().length < 5) throw new PersonError("Say why (5 characters or more).");
  await db.transaction(async (trx) => {
    const l = await trx("person_link").where({ id: linkId }).first();
    if (!l) throw new PersonError("That link is not there.");
    const p = await trx("person").where({ id: l.person_id }).first();
    await trx("person_link").where({ id: linkId }).del();
    await log(trx, { by, action: `unlinked a ${APP_LABEL[l.system as AppSystem]} user`, personId: l.person_id, personName: p?.name, alias: l.name, detail: `${l.email || l.external_id}: ${reason.trim()}` });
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
  await syncAppLinks();
  const [names, people, aliasRows, skipRows, changes, logins, linkRows, appUsers, appSkipRows] = await Promise.all([
    collectNames(),
    db("person").select("*").orderBy("name"),
    db("person_alias").select("*"),
    db("person_name_skip").select("*").orderBy("alias"),
    db("person_change").orderBy("at", "desc").limit(30),
    db("app_user").select("id", "email", "full_name", "staff_id", "active"),
    db("person_link").select("*"),
    collectAppUsers(),
    db("person_link_skip").select("*"),
  ]);
  const usersById = new Map(appUsers.map((u) => [`${u.system}|${u.externalId}`, u]));
  const linksBy = new Map<string, typeof linkRows>();
  for (const l of linkRows) {
    if (!linksBy.has(l.person_id)) linksBy.set(l.person_id, []);
    linksBy.get(l.person_id)!.push(l);
  }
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
      bcCommission: p.bc_commission !== false,
      note: p.note,
      createdBy: p.created_by,
      createdAt: p.created_at,
      logins: loginsForNames,
      // their accounts in the apps, by that app's user id
      apps: (linksBy.get(p.id) || []).map((l) => {
        const u = usersById.get(`${l.system}|${l.external_id}`);
        return {
          id: l.id,
          system: l.system as AppSystem,
          systemLabel: APP_LABEL[l.system as AppSystem],
          externalId: l.external_id,
          name: u?.name ?? l.name,
          email: u?.email ?? l.email,
          // deleted in the app, or not in the app's list any more: the person and their history stay
          deleted: !!u?.deleted,
          gone: !!u?.gone,
          how: l.how,
          linkedBy: l.linked_by,
          linkedAt: l.linked_at,
          uses: u?.uses ?? [],
        };
      }),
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
  // app users not linked to anyone yet, with who they could be
  const linkedIds = new Set(linkRows.map((l) => `${l.system}|${l.external_id}`));
  const appSkipIds = new Set(appSkipRows.map((s) => `${s.system}|${s.external_id}`));
  // logins nobody is matched to yet, for "Add a login" on a person
  const unlinkedLogins = appUsers
    .filter((u) => !linkedIds.has(`${u.system}|${u.externalId}`))
    .map((u) => ({ system: u.system, systemLabel: APP_LABEL[u.system], externalId: u.externalId, name: u.name, email: u.email, deleted: u.deleted, gone: u.gone, total: u.total }))
    .sort((a, b) => Number(a.deleted || a.gone) - Number(b.deleted || b.gone) || (a.name || "").localeCompare(b.name || ""));
  // asked about: only logins that worked a purchased car (the CRM's other logins are in the Add a login list)
  const appsToCheck = appUsers
    .filter((u) => u.total > 0 && !linkedIds.has(`${u.system}|${u.externalId}`) && !appSkipIds.has(`${u.system}|${u.externalId}`))
    .map((u) => {
      const key = personKey(u.name);
      return {
        ...u,
        systemLabel: APP_LABEL[u.system],
        suggestions: list
          .flatMap((p) => p.aliases.map((a) => ({ personId: p.id, personName: p.name, alias: a.alias, why: a.alias === key ? "the same name" : closeness(key, a.alias) })))
          .filter((s) => s.why)
          .filter((s, i, arr) => arr.findIndex((x) => x.personId === s.personId) === i),
      };
    });
  const appsSkipped = appSkipRows.map((s) => {
    const u = usersById.get(`${s.system}|${s.external_id}`);
    return { system: s.system as AppSystem, systemLabel: APP_LABEL[s.system as AppSystem], externalId: s.external_id, name: u?.name ?? null, email: u?.email ?? null, by: s.skipped_by, reason: s.reason, at: s.skipped_at };
  });
  return { people: list, toCheck, skipped, appsToCheck, appsSkipped, appUsersSeen: appUsers.length, unlinkedLogins, changes };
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

// Add a person by hand (Michael 2026-12-09): someone to be paid or tracked who is in no sheet and has no login yet (a
// new hire before their first car, an outside booker). Their name becomes their first spelling, so the first car or
// bonus typed with it counts as them. A name close to someone already here is refused until confirmed, so a typo of an
// existing person is not made into a second one.
export async function addPersonByHand(name: string, confirmed: boolean, by: string): Promise<{ id: string } | { close: { name: string; why: string }[] }> {
  await ensurePeopleTables();
  const display = name.trim().replace(/\s+/g, " ");
  const key = personKey(display);
  if (!key || bare(key).split(" ").length < 2) throw new PersonError("Type their first and last name.");
  if (PLACEHOLDERS.has(key)) throw new PersonError(`"${key}" stands for no person in the sheets.`);
  return db.transaction(async (trx) => {
    const taken = await trx("person_alias as a").join("person as p", "p.id", "a.person_id").where("a.alias", key).first("p.name");
    if (taken) throw new PersonError(`"${key}" is already one of ${taken.name}'s names.`);
    if (!confirmed) {
      const close: { name: string; why: string }[] = [];
      for (const p of await peopleWithAliases(trx)) {
        const why = p.aliases.map((a) => closeness(key, a)).find(Boolean);
        if (why) close.push({ name: p.name, why });
      }
      if (close.length) return { close };
    }
    const [p] = await trx("person").insert({ name: display, created_by: by }).returning("id");
    const id = p.id ?? p;
    await trx("person_alias").insert({ person_id: id, alias: key, source: "hand", created_by: by });
    await trx("person_name_skip").where({ alias: key }).del();
    await log(trx, { by, action: "added", personId: id, personName: display, alias: key, detail: confirmed ? "added by hand (close to someone, confirmed)" : "added by hand" });
    return { id };
  });
}

// Everyone current, by their own name as the totals key them (foldName), for pickers outside People (Payroll's
// "bonus for someone not on this run").
export async function currentPeopleNames(): Promise<{ name: string; key: string }[]> {
  await ensurePeopleTables();
  const rows: { name: string }[] = await db("person").where({ status: "current" }).select("name");
  return rows.map((r) => ({ name: r.name, key: foldSpelling(r.name) })).sort((a, b) => a.name.localeCompare(b.name));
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

// Paid Buy Center commission or not (lib/bcRates.ts). Only cars given lines after the change follow it.
export async function setPersonBcCommission(personIds: string[], paid: boolean, by: string, why: string | null = null): Promise<number> {
  await ensurePeopleTables();
  return db.transaction(async (trx) => {
    let n = 0;
    for (const id of personIds) {
      const p = await trx("person").where({ id }).first();
      if (!p) throw new PersonError("That person is not in the directory.");
      if ((p.bc_commission !== false) === paid) continue;
      await trx("person").where({ id }).update({ bc_commission: paid, updated_at: trx.fn.now() });
      await log(trx, { by, action: paid ? "paid Buy Center commission" : "not paid Buy Center commission", personId: id, personName: p.name, detail: why });
      n += 1;
    }
    return n;
  });
}

// Current or left. Nobody is deleted: someone who left keeps every name, car, commission and payment.
export async function setPersonStatus(personId: string, status: "current" | "left", reason: string | null, by: string): Promise<void> {
  await ensurePeopleTables();
  // archiving and restoring are deliberate: always with a reason (the page also asks for the name to be typed)
  if (!reason || reason.trim().length < 5) throw new PersonError("Say why (5 characters or more).");
  await db.transaction(async (trx) => {
    const p = await trx("person").where({ id: personId }).first();
    if (!p) throw new PersonError("That person is not in the directory.");
    await trx("person").where({ id: personId }).update({ status, status_reason: reason, updated_at: trx.fn.now() });
    await log(trx, { by, action: status === "left" ? "archived" : "restored", personId, personName: p.name, detail: reason });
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
