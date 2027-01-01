import type { Knex } from "knex";
import { randomUUID } from "node:crypto";
import db from "./db";
import { foldName } from "./nameFold";
import { clearAccessCache, ensureAccessTables } from "./access";
import { accessLocks, type AccessLocks } from "./accessLocks";
import { ACCESS_PERMISSION, ALLOW_KEYS, BUILT_IN_GROUPS, PERMISSIONS, TECH_SUPPORT, effectivePermissions, permissionDef, type Override, type Source } from "./permissions";

// Every change made in Settings > Access goes through runAccessChange, the same way Book setup changes go
// through lib/bookConfigChanges.ts:
//   1. impact: everyone's permissions are worked out before and after; a change that takes access away from
//      someone who has it now is guarded (409 with the impact) unless the body carries `confirm` = the word
//      shown and a reason. The page shows that impact in the shared warning (DangerConfirm).
//   2. fixed rules (code, not settings): Tech Support's group cannot be edited or emptied, there is always at
//      least one active Tech Support person, nobody can take Manage access away from themselves, and a Tech
//      Support person cannot be given or lose a single permission (they always have all).
//   3. log: app_setting_change keeps who, why, the impact and the change that undoes it (snapshot), so the
//      Settings change log can Restore it (guarded the same way).

export type AccessAction =
  | { type: "group_perm"; group: string; permission: string; enabled: boolean }
  // permissions: the exact ticks, set only by Restore of a removed group (the page sends copyFrom instead)
  | { type: "group_add"; key?: string; label: string; description?: string; copyFrom?: string | null; permissions?: string[] }
  | { type: "group_update"; group: string; label?: string; description?: string }
  | { type: "group_delete"; group: string }
  | { type: "user_group"; userId: string; group: string }
  | { type: "user_override"; userId: string; permission: string; effect: "grant" | "remove" | null }
  // Settings > Users (routes/users.route.ts). passwordHash is set by the route (from a temporary password it shows
  // once); it is never logged and never part of the undo.
  | { type: "user_add"; userId?: string; email: string; full_name: string; group: string; staff_id: string | null; passwordHash: string }
  | { type: "user_update"; userId: string; email?: string; full_name?: string; group?: string; staff_id?: string | null }
  | { type: "user_active"; userId: string; active: boolean }
  | { type: "user_password"; userId: string; passwordHash: string };

// the limits that narrow a person to their own rows; anyone with one needs a rep name from the book
export const REP_LIMITS = ["vehicles.own_only", "payroll.own_row_only"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface GroupRow {
  key: string;
  label: string;
  description: string;
  built_in: boolean;
}
interface UserRow {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
  active: boolean;
  staff_id: string | null;
}
interface OverrideRow {
  effect: "grant" | "remove";
  reason: string;
  created_by: string | null;
  created_at: string;
}
export interface AccessState {
  groups: Map<string, GroupRow>;
  groupPerms: Map<string, Set<string>>;
  users: Map<string, UserRow>;
  overrides: Map<string, Map<string, OverrideRow>>;
  locks: AccessLocks; // what only Tech Support may have (lib/accessLocks.ts)
}

export async function loadAccessState(q: Knex | Knex.Transaction = db): Promise<AccessState> {
  await ensureAccessTables();
  const [groups, perms, users, overrides] = await Promise.all([
    q("access_group").select("key", "label", "description", "built_in").orderBy("created_at").orderBy("key"),
    q("access_group_permission").where({ enabled: true }).select("group_key", "permission"),
    q("app_user").select("id", "email", "full_name", "role", "active", "staff_id").orderBy("email"),
    q("app_user_permission_override").select("user_id", "permission", "effect", "reason", "created_by", "created_at"),
  ]);
  const s: AccessState = { groups: new Map(), groupPerms: new Map(), users: new Map(), overrides: new Map(), locks: await accessLocks() };
  // built-in groups first, in their own order (Tech Support, Full admin, …), then added groups oldest first
  const rank = (k: string) => { const i = BUILT_IN_GROUPS.findIndex((b) => b.key === k); return i < 0 ? BUILT_IN_GROUPS.length : i; };
  for (const g of [...(groups as GroupRow[])].sort((a, b) => rank(a.key) - rank(b.key))) {
    s.groups.set(g.key, g);
    s.groupPerms.set(g.key, new Set());
  }
  for (const r of perms) s.groupPerms.get(r.group_key)?.add(r.permission);
  for (const u of users as UserRow[]) s.users.set(u.id, u);
  for (const o of overrides) {
    if (!s.overrides.has(o.user_id)) s.overrides.set(o.user_id, new Map());
    s.overrides.get(o.user_id)!.set(o.permission, { effect: o.effect, reason: o.reason, created_by: o.created_by, created_at: o.created_at });
  }
  return s;
}

function cloneState(s: AccessState): AccessState {
  return {
    groups: new Map([...s.groups].map(([k, v]) => [k, { ...v }])),
    groupPerms: new Map([...s.groupPerms].map(([k, v]) => [k, new Set(v)])),
    users: new Map([...s.users].map(([k, v]) => [k, { ...v }])),
    overrides: new Map([...s.overrides].map(([k, v]) => [k, new Map([...v].map(([pk, pv]) => [pk, { ...pv }]))])),
    locks: s.locks,
  };
}

export function effectiveFor(s: AccessState, userId: string): Map<string, Source> {
  const u = s.users.get(userId);
  if (!u || !u.active) return new Map();
  const ov: Override[] = [...(s.overrides.get(userId) ?? new Map<string, OverrideRow>())].map(([permission, o]) => ({ permission, effect: o.effect }));
  return effectivePermissions(u.role, s.groupPerms.get(u.role) ?? [], ov, s.locks);
}

const who = (u: UserRow | undefined) => (u ? u.full_name || u.email : "someone");
const permLabel = (k: string) => permissionDef(k)?.label ?? k;
const groupLabel = (s: AccessState, k: string) => s.groups.get(k)?.label ?? k;
const isLimit = (k: string) => permissionDef(k)?.kind === "limit";

export class AccessRefused extends Error {
  constructor(message: string, public status = 400, public impact?: Impact, public word?: string) {
    super(message);
  }
}

// ------------------------------------------------------------------ applying an action to a copy of the state

function slug(label: string) {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "group";
}

function apply(s: AccessState, a: AccessAction): void {
  const needGroup = (k: string) => {
    if (!s.groups.has(k)) throw new AccessRefused("That group does not exist", 404);
  };
  const needUser = (id: string) => {
    if (!s.users.has(id)) throw new AccessRefused("That person does not exist", 404);
  };
  const notLocked = (k: string) => {
    if (s.locks.techOnly.has(k)) throw new AccessRefused(`"${permLabel(k)}" is for Tech Support only; it cannot be given to anyone else`);
  };
  switch (a.type) {
    case "group_perm": {
      needGroup(a.group);
      if (!permissionDef(a.permission)) throw new AccessRefused("That permission does not exist", 404);
      if (a.group === TECH_SUPPORT) throw new AccessRefused("Tech Support always has every permission; it cannot be changed");
      if (a.enabled) notLocked(a.permission);
      const set = s.groupPerms.get(a.group)!;
      if (set.has(a.permission) === a.enabled) throw new AccessRefused("Nothing to change");
      if (a.enabled) set.add(a.permission);
      else set.delete(a.permission);
      return;
    }
    case "group_add": {
      const label = a.label.trim();
      if (label.length < 2) throw new AccessRefused("Give the group a name");
      if ([...s.groups.values()].some((g) => g.label.toLowerCase() === label.toLowerCase())) throw new AccessRefused("A group with that name already exists");
      let key = a.key && !s.groups.has(a.key) ? a.key : slug(label);
      for (let i = 2; s.groups.has(key); i++) key = `${slug(label)}_${i}`;
      a.key = key; // the log and the undo need the key it got
      if (a.copyFrom) needGroup(a.copyFrom);
      s.groups.set(key, { key, label, description: (a.description ?? "").trim(), built_in: false });
      const from = a.permissions
        ? new Set(a.permissions.filter((k) => permissionDef(k)))
        : a.copyFrom
          ? a.copyFrom === TECH_SUPPORT ? new Set(ALLOW_KEYS) : new Set(s.groupPerms.get(a.copyFrom))
          : new Set<string>();
      for (const k of s.locks.techOnly) from.delete(k);
      s.groupPerms.set(key, from);
      return;
    }
    case "group_update": {
      needGroup(a.group);
      if (a.group === TECH_SUPPORT) throw new AccessRefused("Tech Support's group cannot be changed");
      const g = s.groups.get(a.group)!;
      const label = a.label?.trim();
      if (label !== undefined) {
        if (label.length < 2) throw new AccessRefused("Give the group a name");
        if ([...s.groups.values()].some((x) => x.key !== g.key && x.label.toLowerCase() === label.toLowerCase())) throw new AccessRefused("A group with that name already exists");
      }
      const next = { ...g, label: label ?? g.label, description: a.description !== undefined ? a.description.trim() : g.description };
      if (next.label === g.label && next.description === g.description) throw new AccessRefused("Nothing to change");
      s.groups.set(g.key, next);
      return;
    }
    case "group_delete": {
      needGroup(a.group);
      if (s.groups.get(a.group)!.built_in) throw new AccessRefused("A built-in group cannot be removed");
      const members = [...s.users.values()].filter((u) => u.role === a.group);
      if (members.length) throw new AccessRefused(`${members.length} person(s) are in this group; move them first`);
      s.groups.delete(a.group);
      s.groupPerms.delete(a.group);
      return;
    }
    case "user_group": {
      needUser(a.userId);
      needGroup(a.group);
      const u = s.users.get(a.userId)!;
      if (u.role === a.group) throw new AccessRefused("Nothing to change");
      u.role = a.group;
      return;
    }
    case "user_override": {
      needUser(a.userId);
      if (!permissionDef(a.permission)) throw new AccessRefused("That permission does not exist", 404);
      const u = s.users.get(a.userId)!;
      if (u.role === TECH_SUPPORT) throw new AccessRefused("Tech Support always has every permission; give or take away permissions from other people");
      if (a.effect === "grant") notLocked(a.permission);
      if (!s.overrides.has(a.userId)) s.overrides.set(a.userId, new Map());
      const m = s.overrides.get(a.userId)!;
      const cur = m.get(a.permission)?.effect ?? null;
      if (cur === a.effect) throw new AccessRefused("Nothing to change");
      if (a.effect === null) m.delete(a.permission);
      else m.set(a.permission, { effect: a.effect, reason: "", created_by: null, created_at: new Date().toISOString() });
      return;
    }
    case "user_add": {
      const email = a.email.trim().toLowerCase();
      const name = a.full_name.trim();
      if (name.length < 2) throw new AccessRefused("Give the person's name");
      if (!EMAIL_RE.test(email)) throw new AccessRefused("That is not an email address");
      if ([...s.users.values()].some((u) => u.email.toLowerCase() === email)) {
        throw new AccessRefused(`${email} already has a login (people who are turned off are still listed: turn them back on instead)`);
      }
      needGroup(a.group);
      a.email = email;
      a.full_name = name;
      a.staff_id = a.staff_id || null;
      a.userId = a.userId ?? randomUUID(); // the log and the undo need the id it got
      s.users.set(a.userId, { id: a.userId, email, full_name: name, role: a.group, active: true, staff_id: a.staff_id });
      return;
    }
    case "user_update": {
      needUser(a.userId);
      const u = s.users.get(a.userId)!;
      const next = { ...u };
      if (a.full_name !== undefined) {
        a.full_name = a.full_name.trim();
        if (a.full_name.length < 2) throw new AccessRefused("Give the person's name");
        next.full_name = a.full_name;
      }
      if (a.email !== undefined) {
        a.email = a.email.trim().toLowerCase();
        if (!EMAIL_RE.test(a.email)) throw new AccessRefused("That is not an email address");
        const taken = a.email;
        if ([...s.users.values()].some((x) => x.id !== u.id && x.email.toLowerCase() === taken)) throw new AccessRefused(`${taken} already has a login`);
        next.email = a.email;
      }
      if (a.group !== undefined) {
        needGroup(a.group);
        next.role = a.group;
      }
      if (a.staff_id !== undefined) {
        a.staff_id = a.staff_id || null;
        next.staff_id = a.staff_id;
      }
      if (next.full_name === u.full_name && next.email === u.email && next.role === u.role && next.staff_id === u.staff_id) throw new AccessRefused("Nothing to change");
      s.users.set(u.id, next);
      return;
    }
    case "user_active": {
      needUser(a.userId);
      const u = s.users.get(a.userId)!;
      if (u.active === a.active) throw new AccessRefused("Nothing to change");
      u.active = a.active;
      return;
    }
    case "user_password":
      needUser(a.userId);
      return; // nobody's access changes; persist() sets the new hash and ends the person's sessions
  }
}

// the action that puts things back as they were before `a` (for Restore)
function inverse(before: AccessState, a: AccessAction): AccessAction | null {
  switch (a.type) {
    case "group_perm":
      return { ...a, enabled: !a.enabled };
    case "group_add":
      return a.key ? { type: "group_delete", group: a.key } : null;
    case "group_update": {
      const g = before.groups.get(a.group)!;
      return { type: "group_update", group: a.group, label: g.label, description: g.description };
    }
    case "group_delete": {
      // put back: the group again, under the same key, name and description, with exactly the ticks it had. A group
      // can only be removed once nobody is in it, so there are no members to put back.
      const g = before.groups.get(a.group);
      return g ? { type: "group_add", key: g.key, label: g.label, description: g.description, permissions: [...(before.groupPerms.get(a.group) ?? [])] } : null;
    }
    case "user_group":
      return { type: "user_group", userId: a.userId, group: before.users.get(a.userId)!.role };
    case "user_override":
      return { type: "user_override", userId: a.userId, permission: a.permission, effect: before.overrides.get(a.userId)?.get(a.permission)?.effect ?? null };
    case "user_add":
      // nobody is ever deleted: putting an added person back means turning them off
      return a.userId ? { type: "user_active", userId: a.userId, active: false } : null;
    case "user_update": {
      const u = before.users.get(a.userId)!;
      const back: AccessAction = { type: "user_update", userId: a.userId };
      if (a.full_name !== undefined) back.full_name = u.full_name ?? "";
      if (a.email !== undefined) back.email = u.email;
      if (a.group !== undefined) back.group = u.role;
      if (a.staff_id !== undefined) back.staff_id = u.staff_id;
      return back;
    }
    case "user_active":
      return { type: "user_active", userId: a.userId, active: !a.active };
    case "user_password":
      return null; // the old password is gone (only its hash was kept, and that is replaced)
  }
}

// a person in plain words for the log: "Jo Smith <jo@x.com> · Wholesale rep · rep JO SMITH"
function personLine(s: AccessState, u: { full_name: string | null; email: string; role: string; staff_id: string | null }) {
  return `${u.full_name || u.email} <${u.email}> · ${groupLabel(s, u.role)}${u.staff_id ? ` · rep ${u.staff_id}` : ""}`;
}

const effectWord = (e: "grant" | "remove" | null, k: string) =>
  e === "grant" ? (isLimit(k) ? "limit added" : "given") : e === "remove" ? (isLimit(k) ? "limit lifted" : "taken away") : "as the group says";

function describe(before: AccessState, a: AccessAction): { key: string; old: string | null; next: string | null; word: string } {
  switch (a.type) {
    case "group_perm":
      return { key: "access_group_permission", old: `${groupLabel(before, a.group)} · ${permLabel(a.permission)}: ${a.enabled ? "off" : "on"}`, next: a.enabled ? "on" : "off", word: groupLabel(before, a.group) };
    case "group_add":
      return { key: "access_group_add", old: null, next: `${a.label.trim()}${a.permissions ? ` (put back with its ${a.permissions.length} ticked permission${a.permissions.length === 1 ? "" : "s"})` : a.copyFrom ? ` (copied from ${groupLabel(before, a.copyFrom)})` : ""}`, word: a.label.trim() };
    case "group_update": {
      const g = before.groups.get(a.group)!;
      return { key: "access_group_update", old: `${g.label}${g.description ? ` — ${g.description}` : ""}`, next: `${a.label?.trim() ?? g.label}${(a.description ?? g.description) ? ` — ${(a.description ?? g.description).trim()}` : ""}`, word: g.label };
    }
    case "group_delete":
      return { key: "access_group_delete", old: groupLabel(before, a.group), next: null, word: groupLabel(before, a.group) };
    case "user_group": {
      const u = before.users.get(a.userId)!;
      return { key: "access_user_group", old: `${who(u)}: ${groupLabel(before, u.role)}`, next: groupLabel(before, a.group), word: u.email };
    }
    case "user_override": {
      const u = before.users.get(a.userId)!;
      const cur = before.overrides.get(a.userId)?.get(a.permission)?.effect ?? null;
      return { key: "access_user_override", old: `${who(u)} · ${permLabel(a.permission)}: ${effectWord(cur, a.permission)}`, next: effectWord(a.effect, a.permission), word: u.email };
    }
    case "user_add":
      return { key: "access_user_add", old: null, next: personLine(before, { full_name: a.full_name, email: a.email, role: a.group, staff_id: a.staff_id }), word: a.email };
    case "user_update": {
      const u = before.users.get(a.userId)!;
      const was: string[] = [];
      const now: string[] = [];
      const field = (label: string, from: string | null, to: string | null) => {
        if ((from ?? "") === (to ?? "")) return;
        was.push(`${label}: ${from || "—"}`);
        now.push(`${label}: ${to || "—"}`);
      };
      if (a.full_name !== undefined) field("Name", u.full_name, a.full_name);
      if (a.email !== undefined) field("Email", u.email, a.email);
      if (a.group !== undefined) field("Group", groupLabel(before, u.role), groupLabel(before, a.group));
      if (a.staff_id !== undefined) field("Rep name", u.staff_id, a.staff_id ?? null);
      return { key: "access_user_update", old: `${who(u)} · ${was.join("; ")}`, next: now.join("; "), word: u.email };
    }
    case "user_active": {
      const u = before.users.get(a.userId)!;
      return { key: "access_user_active", old: `${who(u)} <${u.email}>: ${a.active ? "off" : "on"}`, next: a.active ? "on" : "off (signed out, cannot sign in)", word: u.email };
    }
    case "user_password": {
      const u = before.users.get(a.userId)!;
      return { key: "access_user_password", old: `${who(u)} <${u.email}>`, next: "temporary password; must choose a new one at sign-in; signed out everywhere", word: u.email };
    }
  }
}

// ------------------------------------------------------------------ impact

export interface Impact {
  users: number; // people who lose something they have now
  lines: string[]; // in plain words, e.g. "2 people lose See a car's money: Dev Admin, Jo Smith"
  lost: { userId: string; name: string; permissions: string[] }[];
  gained: { userId: string; name: string; permissions: string[] }[];
}

function computeImpact(before: AccessState, after: AccessState): Impact {
  const lost: Impact["lost"] = [];
  const gained: Impact["gained"] = [];
  for (const id of new Set([...before.users.keys(), ...after.users.keys()])) {
    const b = effectiveFor(before, id);
    const a = effectiveFor(after, id);
    const name = who(after.users.get(id) ?? before.users.get(id));
    // losing an allow permission, or gaining a limit, takes something away; the reverse gives
    const isLoss = (k: string, had: boolean) => (isLimit(k) ? !had : had);
    const lose = [...new Set([...b.keys(), ...a.keys()])].filter((k) => b.has(k) !== a.has(k) && isLoss(k, b.has(k)));
    const gain = [...new Set([...b.keys(), ...a.keys()])].filter((k) => b.has(k) !== a.has(k) && !isLoss(k, b.has(k)));
    if (lose.length) lost.push({ userId: id, name, permissions: lose });
    if (gain.length) gained.push({ userId: id, name, permissions: gain });
  }
  const byPerm = new Map<string, string[]>();
  for (const l of lost) for (const k of l.permissions) byPerm.set(k, [...(byPerm.get(k) ?? []), l.name]);
  const lines = [...byPerm].map(([k, names]) => `${names.length} ${names.length === 1 ? "person loses" : "people lose"} ${isLimit(k) ? `nothing but gets the limit "${permLabel(k)}"` : `"${permLabel(k)}"`}: ${names.slice(0, 8).join(", ")}${names.length > 8 ? ` and ${names.length - 8} more` : ""}`);
  const gainBy = new Map<string, number>();
  for (const g of gained) for (const k of g.permissions) gainBy.set(k, (gainBy.get(k) ?? 0) + 1);
  for (const [k, n] of gainBy) lines.push(`${n} ${n === 1 ? "person gets" : "people get"} ${isLimit(k) ? `the limit "${permLabel(k)}" lifted` : `"${permLabel(k)}"`}`);
  return { users: lost.length, lines, lost, gained };
}

// ------------------------------------------------------------------ the fixed rules

function checkSafety(after: AccessState, actorId: string | null) {
  const ts = [...after.users.values()].filter((u) => u.active && u.role === TECH_SUPPORT);
  if (!ts.length) throw new AccessRefused("There must always be at least one active Tech Support person");
  if (actorId && after.users.has(actorId) && !effectiveFor(after, actorId).has(ACCESS_PERMISSION)) {
    throw new AccessRefused("You cannot take Manage access away from yourself");
  }
}

// Settings > Users: the person changed must not be left narrowed to "their own" rows without a rep name, and a
// rep name newly set must be one in the book (folded buyer / seller names on the commission lines). Free text
// is never taken for them: a typo would show the person nobody's cars.
export interface BookRepName {
  staff_id: string;
  cars: number;
  bought: number;
  sold: number;
}
export async function listBookRepNames(q: Knex | Knex.Transaction = db): Promise<BookRepName[]> {
  const rows: { staff_id: string; vehicle_id: string; commission_type: string }[] = await q("vehicle_commission")
    .whereIn("commission_type", ["wholesale_buyer", "wholesale_seller"])
    .distinct("staff_id", "vehicle_id", "commission_type");
  const by = new Map<string, { cars: Set<string>; bought: Set<string>; sold: Set<string> }>();
  for (const r of rows) {
    if (!r.staff_id || !r.staff_id.trim()) continue;
    const k = foldName(r.staff_id);
    if (!by.has(k)) by.set(k, { cars: new Set(), bought: new Set(), sold: new Set() });
    const e = by.get(k)!;
    e.cars.add(r.vehicle_id);
    (r.commission_type === "wholesale_buyer" ? e.bought : e.sold).add(r.vehicle_id);
  }
  return [...by]
    .map(([staff_id, e]) => ({ staff_id, cars: e.cars.size, bought: e.bought.size, sold: e.sold.size }))
    .sort((x, y) => x.staff_id.localeCompare(y.staff_id));
}

async function checkRepName(q: Knex.Transaction, before: AccessState, after: AccessState, a: AccessAction) {
  if (!["user_add", "user_update", "user_group", "user_override", "user_active"].includes(a.type)) return;
  const id = (a as { userId?: string }).userId;
  const u = id ? after.users.get(id) : undefined;
  if (!u || !u.active) return;
  const eff = effectiveFor(after, u.id);
  if (!REP_LIMITS.some((k) => eff.has(k))) return;
  if (!u.staff_id) {
    throw new AccessRefused(`Pick ${who(u)}'s rep name: with "Only their own cars" or "Only their own payroll row" they see only the cars and payroll row under that name.`);
  }
  if (before.users.get(u.id)?.staff_id === u.staff_id) return; // unchanged (e.g. a rep moved between groups)
  const names = new Set((await listBookRepNames(q)).map((r) => r.staff_id));
  if (!names.has(u.staff_id)) throw new AccessRefused(`"${u.staff_id}" is not a buyer or seller name in the book; pick one from the list`);
}

// ------------------------------------------------------------------ writing it

async function persist(trx: Knex.Transaction, a: AccessAction, after: AccessState, by: string | null, reason: string) {
  switch (a.type) {
    case "group_perm":
      await trx("access_group_permission")
        .insert({ group_key: a.group, permission: a.permission, enabled: a.enabled, changed_by: by, changed_at: trx.fn.now() })
        .onConflict(["group_key", "permission"])
        .merge();
      return;
    case "group_add": {
      const g = after.groups.get(a.key!)!;
      await trx("access_group").insert({ key: g.key, label: g.label, description: g.description, built_in: false, created_by: by });
      const on = after.groupPerms.get(g.key)!;
      await trx("access_group_permission").insert(PERMISSIONS.map((x) => ({ group_key: g.key, permission: x.key, enabled: on.has(x.key), changed_by: by })));
      return;
    }
    case "group_update": {
      const g = after.groups.get(a.group)!;
      await trx("access_group").where({ key: g.key }).update({ label: g.label, description: g.description });
      return;
    }
    case "group_delete":
      await trx("access_group").where({ key: a.group }).del();
      return;
    case "user_group":
      await trx("app_user").where({ id: a.userId }).update({ role: a.group });
      return;
    case "user_add":
      await trx("app_user").insert({
        id: a.userId,
        email: a.email,
        full_name: a.full_name,
        role: a.group,
        staff_id: a.staff_id,
        password_hash: a.passwordHash,
        must_change_password: true,
        active: true,
        created_by: by,
      });
      return;
    case "user_update": {
      const u = after.users.get(a.userId)!;
      await trx("app_user").where({ id: a.userId }).update({ full_name: u.full_name, email: u.email, role: u.role, staff_id: u.staff_id });
      return;
    }
    case "user_active":
      await trx("app_user")
        .where({ id: a.userId })
        .update({
          active: a.active,
          active_changed_at: trx.fn.now(),
          active_changed_by: by,
          active_reason: reason,
          // turning off ends every session at once (turning back on does not bring them back)
          ...(a.active ? {} : { token_version: trx.raw("token_version + 1") }),
        });
      return;
    case "user_password":
      await trx("app_user")
        .where({ id: a.userId })
        .update({ password_hash: a.passwordHash, must_change_password: true, password_changed_at: trx.fn.now(), token_version: trx.raw("token_version + 1") });
      return;
    case "user_override":
      if (a.effect === null) await trx("app_user_permission_override").where({ user_id: a.userId, permission: a.permission }).del();
      else
        await trx("app_user_permission_override")
          .insert({ user_id: a.userId, permission: a.permission, effect: a.effect, reason, created_by: by, created_at: trx.fn.now() })
          .onConflict(["user_id", "permission"])
          .merge();
      return;
  }
}

export interface RunOptions {
  by: string | null; // email, for the log
  actorId: string | null; // the person making the change (the fixed rules)
  reason?: unknown;
  confirm?: unknown;
  preview?: boolean;
  force?: boolean; // the old Payroll access switch: no typed confirmation
  restoredFrom?: string | null;
}

export interface RunResult {
  impact: Impact;
  guarded: boolean;
  word: string;
  saved: boolean;
  action: AccessAction;
}

const norm = (v: unknown) => String(v ?? "").trim().toUpperCase();

export async function runAccessChange(action: AccessAction, opts: RunOptions): Promise<RunResult> {
  const a = { ...action } as AccessAction;
  await ensureAccessTables(); // outside the transaction: the first sync takes its own locks
  return db.transaction(async (trx) => {
    await trx.raw("LOCK TABLE access_group_permission IN SHARE ROW EXCLUSIVE MODE"); // one change at a time
    const before = await loadAccessState(trx);
    const after = cloneState(before);
    if (opts.actorId && a.type === "user_active" && !a.active && a.userId === opts.actorId) throw new AccessRefused("You cannot turn yourself off");
    if (opts.actorId && a.type === "user_password" && a.userId === opts.actorId) {
      throw new AccessRefused("For your own password use Change my password, at the bottom of the left sidebar");
    }
    apply(after, a);
    checkSafety(after, opts.actorId);
    await checkRepName(trx, before, after, a);
    const impact = computeImpact(before, after);
    const d = describe(before, a);
    let guarded = impact.users > 0;
    let refusal = `This takes access away from ${impact.users} ${impact.users === 1 ? "person" : "people"}. Type ${d.word} to confirm.`;
    if (a.type === "user_active" && !a.active) {
      // turning someone off always takes everything they have; the red warning is for when nobody else who is on,
      // apart from Tech Support (who always has everything), has one of their permissions: e.g. the last full
      // admin who can open and close pay runs, or a Tech Support person (the last one is refused outright)
      const u = before.users.get(a.userId)!;
      const others = [...after.users.values()].filter((x) => x.active && x.id !== a.userId && x.role !== TECH_SUPPORT).map((x) => effectiveFor(after, x.id));
      const sole = [...effectiveFor(before, a.userId).keys()].filter((k) => !isLimit(k) && !others.some((o) => o.has(k)));
      guarded = sole.length > 0;
      impact.lines = [
        `${who(u)} is signed out at once and cannot sign in until turned back on. Nothing they did is removed.`,
        ...(sole.length ? [`Nobody else who is on, apart from Tech Support, can: ${sole.map((k) => `"${permLabel(k)}"`).join(", ")}`] : []),
      ];
      refusal = `${who(u)} is the only person who is on, apart from Tech Support, with ${sole.length === 1 ? "a permission" : "some permissions"}. Type ${d.word} to confirm.`;
    } else if (a.type === "user_add") {
      // a new person loses nothing (their group's limits are where they start, not something taken away)
      guarded = false;
      impact.users = 0;
      impact.lost = [];
      const n = effectiveFor(after, a.userId!).size;
      impact.lines = [`${a.full_name} can sign in with the temporary password shown next, and gets the ${n} permission${n === 1 ? "" : "s"} of ${groupLabel(after, a.group)}.`];
    } else if (a.type === "user_password") {
      const u = before.users.get(a.userId)!;
      impact.lines = [`${who(u)} is signed out everywhere and must choose a new password the next time they sign in.`];
    } else if (a.type === "user_active" && a.active) {
      // turning on gives back their access (their limits come back with it; that is not a loss)
      guarded = false;
      impact.users = 0;
      impact.lost = [];
      const u = before.users.get(a.userId)!;
      impact.lines = [`${who(u)} can sign in again, with the password they had (use Reset password if they no longer have it).`];
    }
    const result: RunResult = { impact, guarded, word: d.word, saved: false, action: a };
    if (opts.preview) return result;
    const reason = String(opts.reason ?? "").trim();
    if (reason.length < 5) throw new AccessRefused("Give a reason (5 characters or more); it is kept in the change log.", 400, impact, d.word);
    if (guarded && !opts.force && norm(opts.confirm) !== norm(d.word)) {
      throw new AccessRefused(refusal, 409, impact, d.word);
    }
    await persist(trx, a, after, opts.by, reason);
    const undo = inverse(before, a);
    await trx("app_setting_change").insert({
      key: d.key,
      old_value: d.old === null ? null : JSON.stringify(d.old),
      new_value: d.next === null ? null : JSON.stringify(d.next),
      changed_by: opts.by,
      reason,
      impact: JSON.stringify({ cars: 0, users: impact.users, lines: impact.lines }),
      snapshot: undo ? JSON.stringify({ access: undo }) : null,
      restored_from: opts.restoredFrom ?? null,
    });
    result.saved = true;
    return result;
  }).finally(clearAccessCache);
}

// Restore from the change log: run the change that puts it back (guarded like any other change)
export async function restoreAccessChange(changeId: string, opts: RunOptions): Promise<RunResult> {
  await ensureAccessTables();
  const row = await db("app_setting_change").where({ id: changeId }).first("id", "key", "snapshot");
  if (!row || !String(row.key).startsWith("access_")) throw new AccessRefused("That is not an Access change", 404);
  if (row.key === "access_user_password" || row.key === "access_user_own_password") {
    throw new AccessRefused("A password change cannot be put back: the old password is gone. Use Reset password on the Users tab if needed.");
  }
  const undo = (row.snapshot as { access?: AccessAction } | null)?.access;
  if (!undo) throw new AccessRefused("That change cannot be put back");
  return runAccessChange(undo, { ...opts, restoredFrom: row.id });
}

// The old Payroll access switch (PUT /api/payroll/access/users/:id): a grant of "Open and close pay runs", or clear it
export async function setPayrollRunGrant(userId: string, on: boolean, by: string | null, actorId: string | null) {
  try {
    await runAccessChange(
      { type: "user_override", userId, permission: "payroll.run", effect: on ? "grant" : null },
      { by, actorId, reason: "Payroll access switch", force: true },
    );
  } catch (e) {
    if (e instanceof AccessRefused && e.message === "Nothing to change") return;
    throw e;
  }
}
