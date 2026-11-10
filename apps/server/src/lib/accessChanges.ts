import type { Knex } from "knex";
import db from "./db";
import { clearAccessCache, ensureAccessTables } from "./access";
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
  | { type: "group_add"; key?: string; label: string; description?: string; copyFrom?: string | null }
  | { type: "group_update"; group: string; label?: string; description?: string }
  | { type: "group_delete"; group: string }
  | { type: "user_group"; userId: string; group: string }
  | { type: "user_override"; userId: string; permission: string; effect: "grant" | "remove" | null };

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
}

export async function loadAccessState(q: Knex | Knex.Transaction = db): Promise<AccessState> {
  await ensureAccessTables();
  const [groups, perms, users, overrides] = await Promise.all([
    q("access_group").select("key", "label", "description", "built_in").orderBy("created_at").orderBy("key"),
    q("access_group_permission").where({ enabled: true }).select("group_key", "permission"),
    q("app_user").select("id", "email", "full_name", "role", "active", "staff_id").orderBy("email"),
    q("app_user_permission_override").select("user_id", "permission", "effect", "reason", "created_by", "created_at"),
  ]);
  const s: AccessState = { groups: new Map(), groupPerms: new Map(), users: new Map(), overrides: new Map() };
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
  };
}

export function effectiveFor(s: AccessState, userId: string): Map<string, Source> {
  const u = s.users.get(userId);
  if (!u || !u.active) return new Map();
  const ov: Override[] = [...(s.overrides.get(userId) ?? new Map<string, OverrideRow>())].map(([permission, o]) => ({ permission, effect: o.effect }));
  return effectivePermissions(u.role, s.groupPerms.get(u.role) ?? [], ov);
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
  switch (a.type) {
    case "group_perm": {
      needGroup(a.group);
      if (!permissionDef(a.permission)) throw new AccessRefused("That permission does not exist", 404);
      if (a.group === TECH_SUPPORT) throw new AccessRefused("Tech Support always has every permission; it cannot be changed");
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
      const from = a.copyFrom ? (a.copyFrom === TECH_SUPPORT ? new Set(ALLOW_KEYS) : new Set(s.groupPerms.get(a.copyFrom))) : new Set<string>();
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
      if (!s.overrides.has(a.userId)) s.overrides.set(a.userId, new Map());
      const m = s.overrides.get(a.userId)!;
      const cur = m.get(a.permission)?.effect ?? null;
      if (cur === a.effect) throw new AccessRefused("Nothing to change");
      if (a.effect === null) m.delete(a.permission);
      else m.set(a.permission, { effect: a.effect, reason: "", created_by: null, created_at: new Date().toISOString() });
      return;
    }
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
    case "group_delete":
      return null;
    case "user_group":
      return { type: "user_group", userId: a.userId, group: before.users.get(a.userId)!.role };
    case "user_override":
      return { type: "user_override", userId: a.userId, permission: a.permission, effect: before.overrides.get(a.userId)?.get(a.permission)?.effect ?? null };
  }
}

const effectWord = (e: "grant" | "remove" | null, k: string) =>
  e === "grant" ? (isLimit(k) ? "limit added" : "given") : e === "remove" ? (isLimit(k) ? "limit lifted" : "taken away") : "as the group says";

function describe(before: AccessState, a: AccessAction): { key: string; old: string | null; next: string | null; word: string } {
  switch (a.type) {
    case "group_perm":
      return { key: "access_group_permission", old: `${groupLabel(before, a.group)} · ${permLabel(a.permission)}: ${a.enabled ? "off" : "on"}`, next: a.enabled ? "on" : "off", word: groupLabel(before, a.group) };
    case "group_add":
      return { key: "access_group_add", old: null, next: `${a.label.trim()}${a.copyFrom ? ` (copied from ${groupLabel(before, a.copyFrom)})` : ""}`, word: a.label.trim() };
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
    apply(after, a);
    checkSafety(after, opts.actorId);
    const impact = computeImpact(before, after);
    const d = describe(before, a);
    const guarded = impact.users > 0;
    const result: RunResult = { impact, guarded, word: d.word, saved: false, action: a };
    if (opts.preview) return result;
    const reason = String(opts.reason ?? "").trim();
    if (reason.length < 5) throw new AccessRefused("Give a reason (5 characters or more); it is kept in the change log.", 400, impact, d.word);
    if (guarded && !opts.force && norm(opts.confirm) !== norm(d.word)) {
      throw new AccessRefused(`This takes access away from ${impact.users} ${impact.users === 1 ? "person" : "people"}. Type ${d.word} to confirm.`, 409, impact, d.word);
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
