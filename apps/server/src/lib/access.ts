import db from "./db";
import { ensureUserTable } from "./schema";
import { ensureAppSettingTables } from "./appSettings";
import { accessLocks } from "./accessLocks";
import { BUILT_IN_GROUPS, PERMISSIONS, TECH_SUPPORT, effectivePermissions, type Override, type Source } from "./permissions";

// Settings > Access: the tables behind the permission catalogue (lib/permissions.ts), the sync that runs on start,
// and each person's effective permissions (loaded per request, cached for a short while, cleared on any change).
//
//   permission                    the catalogue, synced from code (key, heading, label, description, kind)
//   access_group                  the groups; app_user.role holds the person's group key (as before)
//   access_group_permission       group x permission, enabled on / off
//   app_user_permission_override  a person's extra permission (grant) or one taken away (remove), with why and who
//   access_meta                   one-off markers (the payroll access move)

let ready: Promise<void> | null = null;

export function ensureAccessTables(): Promise<void> {
  if (!ready) {
    ready = sync().catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

async function sync() {
  await ensureUserTable();
  await ensureAppSettingTables();
  await db.raw(`
    CREATE TABLE IF NOT EXISTS permission (
      key text PRIMARY KEY,
      heading text NOT NULL,
      label text NOT NULL,
      description text NOT NULL DEFAULT '',
      kind text NOT NULL DEFAULT 'allow',
      sort int NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS access_group (
      key text PRIMARY KEY,
      label text NOT NULL,
      description text NOT NULL DEFAULT '',
      built_in boolean NOT NULL DEFAULT false,
      created_by text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS access_group_permission (
      group_key text NOT NULL REFERENCES access_group(key) ON UPDATE CASCADE ON DELETE CASCADE,
      permission text NOT NULL REFERENCES permission(key) ON UPDATE CASCADE ON DELETE CASCADE,
      enabled boolean NOT NULL DEFAULT false,
      changed_by text,
      changed_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (group_key, permission)
    );
    CREATE TABLE IF NOT EXISTS app_user_permission_override (
      user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
      permission text NOT NULL REFERENCES permission(key) ON UPDATE CASCADE ON DELETE CASCADE,
      effect text NOT NULL CHECK (effect IN ('grant', 'remove')),
      reason text NOT NULL,
      created_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, permission)
    );
    CREATE TABLE IF NOT EXISTS access_meta (
      key text PRIMARY KEY,
      value text,
      at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE app_user ADD COLUMN IF NOT EXISTS payroll_access boolean NOT NULL DEFAULT false;
    -- the change log's extra columns (also added by lib/bookConfig.ts)
    ALTER TABLE app_setting_change ADD COLUMN IF NOT EXISTS reason text;
    ALTER TABLE app_setting_change ADD COLUMN IF NOT EXISTS impact jsonb;
    ALTER TABLE app_setting_change ADD COLUMN IF NOT EXISTS snapshot jsonb;
    ALTER TABLE app_setting_change ADD COLUMN IF NOT EXISTS restored_from uuid;
  `);

  await db.transaction(async (trx) => {
    // 1. the catalogue, from code
    const existing = new Set((await trx("permission").select("key")).map((r) => r.key as string));
    const created = PERMISSIONS.filter((x) => !existing.has(x.key)).map((x) => x.key);
    for (const [i, x] of PERMISSIONS.entries()) {
      await trx("permission")
        .insert({ key: x.key, heading: x.heading, label: x.label, description: x.description, kind: x.kind, sort: i })
        .onConflict("key")
        .merge();
    }
    const keys = PERMISSIONS.map((x) => x.key);
    await trx("permission").whereNotIn("key", keys).del(); // a permission taken out of the code goes everywhere

    // 2. the built-in groups (seeded once, with today's access)
    const groupsBefore = new Set((await trx("access_group").select("key")).map((r) => r.key as string));
    for (const g of BUILT_IN_GROUPS) {
      if (groupsBefore.has(g.key)) {
        await trx("access_group").where({ key: g.key }).update({ built_in: true });
        continue;
      }
      await trx("access_group").insert({ key: g.key, label: g.label, description: g.description, built_in: true, created_by: "system" });
    }
    // any other group key a user already has (should not happen) becomes a group with nothing ticked
    const strays = await trx("app_user").whereNotIn("role", trx("access_group").select("key")).distinct("role");
    for (const s of strays) await trx("access_group").insert({ key: s.role, label: s.role, description: "", built_in: false, created_by: "system" });

    // 3. one row per group x permission: a new built-in group or a new permission starts as the seed says;
    //    a row that exists is never touched (an Access tab change stays)
    const groups = (await trx("access_group").select("key")).map((r) => r.key as string);
    const rows = new Set((await trx("access_group_permission").select("group_key", "permission")).map((r) => `${r.group_key}|${r.permission}`));
    const missing: { group_key: string; permission: string; enabled: boolean; changed_by: string }[] = [];
    for (const gk of groups) {
      const seed = BUILT_IN_GROUPS.find((g) => g.key === gk);
      const isNewGroup = !groupsBefore.has(gk);
      for (const pk of keys) {
        if (rows.has(`${gk}|${pk}`)) continue;
        const seedApplies = !!seed && (isNewGroup || created.includes(pk));
        missing.push({ group_key: gk, permission: pk, enabled: seedApplies && seed!.permissions.includes(pk), changed_by: "system" });
      }
    }
    if (missing.length) await trx("access_group_permission").insert(missing);

    // 4. app_user.role is the group key: the old fixed list (CHECK) gives way to the group table
    await trx.raw(`ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_role_check`);
    await trx.raw(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_user_role_group_fk') THEN
          ALTER TABLE app_user ADD CONSTRAINT app_user_role_group_fk FOREIGN KEY (role) REFERENCES access_group(key) ON UPDATE CASCADE;
        END IF;
      END $$;
    `);

    // 5. once: the old Payroll access switch becomes a grant of "Open and close pay runs" (full admins only,
    //    as the switch only ever counted for them)
    const moved = await trx("access_meta").where({ key: "payroll_access_moved" }).first();
    if (!moved) {
      const on = await trx("app_user").where({ role: "full_admin", payroll_access: true }).select("id");
      for (const u of on) {
        await trx("app_user_permission_override")
          .insert({ user_id: u.id, permission: "payroll.run", effect: "grant", reason: "Moved from the old Payroll access switch", created_by: "system" })
          .onConflict(["user_id", "permission"])
          .ignore();
      }
      await trx("access_meta").insert({ key: "payroll_access_moved", value: `${on.length} full admin(s) given Open and close pay runs` });
    }
  });
  clearAccessCache();
}

// ------------------------------------------------------------------ one person's access, per request

export interface UserAccess {
  userId: string;
  group: string;
  active: boolean;
  isTechSupport: boolean;
  permissions: Map<string, Source>;
  exists: boolean; // false: no such person (a deleted row or a token from another database)
  tokenVersion: number; // app_user.token_version: a session token carrying another number has ended
  mustChangePassword: boolean; // a temporary password: nothing but choosing a new one until done
}

const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; access: UserAccess }>();

export function clearAccessCache() {
  cache.clear();
}

export async function loadUserAccess(userId: string): Promise<UserAccess> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.access;
  await ensureAccessTables();
  const user = await db("app_user").where({ id: userId }).first("id", "role", "active", "token_version", "must_change_password");
  const extra = { exists: !!user, tokenVersion: Number(user?.token_version ?? 0), mustChangePassword: !!user?.must_change_password };
  let access: UserAccess;
  if (!user || !user.active) {
    // an unknown or switched-off account has no access (the old payroll check already refused them)
    access = { userId, group: user?.role ?? "", active: false, isTechSupport: false, permissions: new Map(), ...extra };
  } else {
    const [groupRows, overrides, locks] = await Promise.all([
      db("access_group_permission").where({ group_key: user.role, enabled: true }).select("permission"),
      db("app_user_permission_override").where({ user_id: userId }).select("permission", "effect"),
      accessLocks(),
    ]);
    access = {
      userId,
      group: user.role,
      active: true,
      isTechSupport: user.role === TECH_SUPPORT,
      permissions: effectivePermissions(user.role, groupRows.map((r) => r.permission as string), overrides as Override[], locks),
      ...extra,
    };
  }
  cache.set(userId, { at: Date.now(), access });
  return access;
}

// The signed-in person as the client sees them (login, dev login, /api/auth/me): who they are, their group, and
// what they may do (the client's can() reads `permissions`; nothing on the page is decided by the group key).
export async function sessionUser(user: { id: string; email: string; full_name: string | null; role: string; staff_id: string | null }) {
  const access = await loadUserAccess(user.id);
  const group = await db("access_group").where({ key: user.role }).first("label");
  return {
    id: user.id,
    email: user.email,
    full_name: user.full_name,
    role: user.role,
    staff_id: user.staff_id,
    group_label: group?.label ?? user.role,
    permissions: [...access.permissions.keys()],
    permission_sources: Object.fromEntries(access.permissions),
    // a temporary password (new person, reset): the client shows only the change-password screen
    must_change_password: access.mustChangePassword,
  };
}
