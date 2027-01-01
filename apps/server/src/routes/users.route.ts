import { Router } from "express";
import { z } from "zod";
import db from "../lib/db";
import { hashPassword, temporaryPassword } from "../lib/auth";
import { PERMISSIONS, TECH_SUPPORT } from "../lib/permissions";
import { emailReady } from "../lib/email";
import { linkStatuses, sendLink } from "../lib/passwordReset";
import { AccessRefused, REP_LIMITS, effectiveFor, listBookRepNames, loadAccessState, runAccessChange, type AccessAction } from "../lib/accessChanges";

// Settings > Users (mounted in app.ts behind "Manage access", settings.access, like the Access tab: whoever can
// add a person can also give them any group). Stock Data's own logins (it does not use the CRM's sign-in).
// People are never deleted, only turned off. Every change goes through lib/accessChanges.ts like an Access change:
// the fixed rules (always one active Tech Support person, nobody turns themselves off or takes Manage access from
// themselves), who loses what, the red warning when needed, the reason, the change log and Restore.
//
//   GET  /                 everyone, with group, rep name, on / off, last sign-in, added by / when, overrides
//   GET  /rep-names        the buyer / seller names in the book with their car counts (for "Rep name")
//   POST /change           { action, reason, confirm?, preview? }  action: user_add | user_update | user_active |
//                          user_password. user_add and user_password answer with the temporary password, once.
//   POST /email            { kind: welcome | reset, userIds }  emails each a link to choose a password; says who got it
const router = Router();

router.get("/", async (req, res) => {
  try {
    const s = await loadAccessState();
    const extra = await db("app_user").select(
      "id",
      "created_at",
      "created_by",
      "last_login_at",
      "must_change_password",
      "password_changed_at",
      "active_changed_at",
      "active_changed_by",
      "active_reason",
    );
    const links = await linkStatuses();
    const byId = new Map(extra.map((r) => [r.id as string, r]));
    const users = [...s.users.values()].map((u) => {
      const x = byId.get(u.id) ?? {};
      return {
        id: u.id,
        email: u.email,
        full_name: u.full_name,
        group: u.role,
        staff_id: u.staff_id,
        active: u.active,
        created_at: x.created_at ?? null,
        created_by: x.created_by ?? null,
        last_login_at: x.last_login_at ?? null,
        must_change_password: !!x.must_change_password,
        password_changed_at: x.password_changed_at ?? null,
        active_changed_at: x.active_changed_at ?? null,
        active_changed_by: x.active_changed_by ?? null,
        active_reason: x.active_reason ?? null,
        welcome: links.get(u.id)?.welcome ?? null,
        reset_email: links.get(u.id)?.reset ?? null,
        overrides: [...(s.overrides.get(u.id) ?? new Map())].map(([permission, o]) => ({ permission, ...o })),
        // for someone turned off: what they would have if turned back on (the page says they have nothing now)
        effective: [...effectiveFor(u.active ? s : { ...s, users: new Map(s.users).set(u.id, { ...u, active: true }) }, u.id)].map(([key, from]) => ({ key, from })),
      };
    });
    const groups = [...s.groups.values()].map((g) => {
      const perms = g.key === TECH_SUPPORT ? [] : [...(s.groupPerms.get(g.key) ?? [])];
      return { key: g.key, label: g.label, description: g.description, limited: REP_LIMITS.some((k) => perms.includes(k)) };
    });
    return res.json({ success: true, data: { users, groups, permissions: PERMISSIONS.map((x) => ({ ...x, tech_only: s.locks.techOnly.has(x.key) })), me: req.user!.sub, emailReady: emailReady() } });
  } catch (error) {
    console.error("Failed to load users", error);
    return res.status(500).json({ success: false, message: "Failed to load users" });
  }
});

router.get("/rep-names", async (_req, res) => {
  try {
    const [names, users] = await Promise.all([listBookRepNames(), db("app_user").whereNotNull("staff_id").select("staff_id", "full_name", "email", "active")]);
    const used = new Map<string, string[]>();
    for (const u of users) used.set(u.staff_id, [...(used.get(u.staff_id) ?? []), `${u.full_name || u.email}${u.active ? "" : " (off)"}`]);
    return res.json({ success: true, data: names.map((n) => ({ ...n, used_by: used.get(n.staff_id) ?? [] })) });
  } catch (error) {
    console.error("Failed to list rep names", error);
    return res.status(500).json({ success: false, message: "Failed to list rep names" });
  }
});

const email = z.string().trim().max(200);
const name = z.string().trim().max(120);
const staff = z.string().trim().max(120).nullable();
const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user_add"), email, full_name: name, group: z.string().min(1), staff_id: staff.optional() }),
  z.object({ type: z.literal("user_update"), userId: z.string().uuid(), email: email.optional(), full_name: name.optional(), group: z.string().min(1).optional(), staff_id: staff.optional() }),
  z.object({ type: z.literal("user_active"), userId: z.string().uuid(), active: z.boolean() }),
  z.object({ type: z.literal("user_password"), userId: z.string().uuid() }),
]);
const bodySchema = z.object({ action: actionSchema, reason: z.string().optional(), confirm: z.string().optional(), preview: z.boolean().optional() });

router.post("/change", async (req, res) => {
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Say what to change" });
  const b = parsed.data;
  try {
    // a temporary password only when saving (a preview never makes one); only its hash is passed on and stored
    const temp = !b.preview && (b.action.type === "user_add" || b.action.type === "user_password") ? temporaryPassword() : null;
    const passwordHash = temp ? await hashPassword(temp) : "";
    let action: AccessAction;
    if (b.action.type === "user_add") action = { ...b.action, staff_id: b.action.staff_id ?? null, passwordHash };
    else if (b.action.type === "user_password") action = { ...b.action, passwordHash };
    else action = b.action;
    const r = await runAccessChange(action, { by: req.user?.email ?? null, actorId: req.user!.sub, reason: b.reason, confirm: b.confirm, preview: b.preview });
    const userId = (r.action as { userId?: string }).userId ?? null;
    return res.json({
      success: true,
      data: { impact: r.impact, guarded: r.guarded, word: r.word, saved: r.saved, userId, temporaryPassword: r.saved && temp ? temp : undefined },
    });
  } catch (error) {
    if (error instanceof AccessRefused) {
      return res.status(error.status).json({ success: false, message: error.message, data: error.impact ? { impact: error.impact, word: error.word, guarded: true } : undefined });
    }
    // two people adding the same email at the same moment: the database's unique index has the last word
    if ((error as { code?: string })?.code === "23505") return res.status(400).json({ success: false, message: "That email already has a login" });
    console.error("Failed to change the person", error);
    return res.status(500).json({ success: false, message: "Failed to change the person" });
  }
});

const emailSchema = z.object({ kind: z.enum(["welcome", "reset"]), userIds: z.array(z.string().uuid()).min(1).max(100) });
router.post("/email", async (req, res) => {
  const b = emailSchema.safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Pick who to email (at most 100 at once)" });
  if (!emailReady()) return res.status(400).json({ success: false, message: "Email is not set up on this site" });
  const ids = [...new Set(b.data.userIds)];
  const results: Awaited<ReturnType<typeof sendLink>>[] = [];
  for (let i = 0; i < ids.length; i += 5) {
    results.push(
      ...(await Promise.all(
        ids.slice(i, i + 5).map((id) =>
          sendLink(id, b.data.kind, req.user?.email ?? null).catch((e) => {
            console.error("Failed to email a person", e);
            return { id, name: "Someone", sent: false, why: "something went wrong" };
          }),
        ),
      )),
    );
  }
  return res.json({ success: true, data: { results } });
});

export default router;
