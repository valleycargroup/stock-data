import { Router, type Response } from "express";
import { z } from "zod";
import { PERMISSIONS, TECH_SUPPORT } from "../lib/permissions";
import { AccessRefused, effectiveFor, loadAccessState, restoreAccessChange, runAccessChange, type AccessAction } from "../lib/accessChanges";

// Settings > Access (mounted in app.ts behind "Manage access", settings.access). Everything about who may do what:
// the permission catalogue (lib/permissions.ts), the groups, each person's group and overrides. Every change goes
// through lib/accessChanges.ts (impact, the fixed rules, the change log with Restore).
const router = Router();

router.get("/", async (req, res) => {
  try {
    const s = await loadAccessState();
    const users = [...s.users.values()].map((u) => {
      const eff = effectiveFor(s, u.id);
      const ov = s.overrides.get(u.id) ?? new Map();
      return {
        id: u.id,
        email: u.email,
        full_name: u.full_name,
        staff_id: u.staff_id,
        group: u.role,
        active: u.active,
        overrides: [...ov].map(([permission, o]) => ({ permission, ...o })),
        effective: [...eff].map(([key, from]) => ({ key, from })),
      };
    });
    const groups = [...s.groups.values()].map((g) => ({
      ...g,
      locked: g.key === TECH_SUPPORT,
      permissions: g.key === TECH_SUPPORT ? PERMISSIONS.filter((x) => x.kind === "allow").map((x) => x.key) : [...(s.groupPerms.get(g.key) ?? [])],
      users: [...s.users.values()].filter((u) => u.role === g.key && u.active).length,
    }));
    return res.json({ success: true, data: { permissions: PERMISSIONS, groups, users, me: req.user!.sub } });
  } catch (error) {
    console.error("Failed to load access", error);
    return res.status(500).json({ success: false, message: "Failed to load access" });
  }
});

const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("group_perm"), group: z.string().min(1), permission: z.string().min(1), enabled: z.boolean() }),
  z.object({ type: z.literal("group_add"), label: z.string().trim().min(2).max(60), description: z.string().max(300).optional(), copyFrom: z.string().nullish() }),
  z.object({ type: z.literal("group_update"), group: z.string().min(1), label: z.string().trim().min(2).max(60).optional(), description: z.string().max(300).optional() }),
  // remove a group someone added, once nobody is in it (lib/accessChanges.ts refuses a built-in or non-empty group)
  z.object({ type: z.literal("group_delete"), group: z.string().min(1) }),
  z.object({ type: z.literal("user_group"), userId: z.string().uuid(), group: z.string().min(1) }),
  z.object({ type: z.literal("user_override"), userId: z.string().uuid(), permission: z.string().min(1), effect: z.enum(["grant", "remove"]).nullable() }),
]);

const bodySchema = z.object({ action: actionSchema, reason: z.string().optional(), confirm: z.string().optional(), preview: z.boolean().optional() });

function fail(res: Response, error: unknown, what: string) {
  if (error instanceof AccessRefused) {
    // a 409 carries the impact the same way Book setup's does, for the page's warning
    return res.status(error.status).json({ success: false, message: error.message, data: error.impact ? { impact: error.impact, word: error.word, guarded: true } : undefined });
  }
  console.error(`Failed to ${what}`, error);
  return res.status(500).json({ success: false, message: `Failed to ${what}` });
}

// POST /change { action, reason, confirm?, preview? }: preview says what the change does (who loses what) without
// saving; without preview it saves (a change that takes access away needs confirm = the word shown).
router.post("/change", async (req, res) => {
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Say what to change" });
  try {
    const r = await runAccessChange(parsed.data.action as AccessAction, {
      by: req.user?.email ?? null,
      actorId: req.user!.sub,
      reason: parsed.data.reason,
      confirm: parsed.data.confirm,
      preview: parsed.data.preview,
    });
    return res.json({ success: true, data: { impact: r.impact, guarded: r.guarded, word: r.word, saved: r.saved } });
  } catch (error) {
    return fail(res, error, "change access");
  }
});

// POST /restore/:id { reason, confirm?, preview? }: put back what an Access change in the change log changed
router.post("/restore/:id", async (req, res) => {
  if (!z.string().uuid().safeParse(req.params.id).success) return res.status(404).json({ success: false, message: "Not found" });
  const b = z.object({ reason: z.string().optional(), confirm: z.string().optional(), preview: z.boolean().optional() }).safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, message: "Not valid" });
  try {
    const r = await restoreAccessChange(req.params.id, { by: req.user?.email ?? null, actorId: req.user!.sub, ...b.data });
    return res.json({ success: true, data: { impact: r.impact, guarded: r.guarded, word: r.word, saved: r.saved } });
  } catch (error) {
    return fail(res, error, "restore the change");
  }
});

export default router;
