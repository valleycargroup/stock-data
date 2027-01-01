import { Router, type Request, type Response } from "express";
import { z } from "zod";
import db from "../lib/db";
import { ensureUserTable } from "../lib/schema";
import { hashPassword, passwordProblem, signToken, verifyPassword } from "../lib/auth";
import { requireAuth } from "../middleware/requireAuth";
import { clearAccessCache, ensureAccessTables, sessionUser } from "../lib/access";
import { ensureActivityTables, recordSignIn } from "../lib/activityLog";
import { ResetRefused, forgotPasswordOn, requestReset, useReset } from "../lib/passwordReset";
import { BLOCKED_REASON, minutesBlocked, oneAtATime } from "../lib/signInLimit";

const router = Router();

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    // Activity > Sign-ins keeps failed attempts too (the email typed, never the password)
    const typed = typeof req.body?.email === "string" ? req.body.email : null;
    await recordSignIn(req, { kind: "failed", email: typed, reason: "No email or password typed" });
    return res.status(400).json({ success: false, message: "Email and password are required" });
  }

  try {
    return await oneAtATime(parsed.data.email, () => signIn(req, res, parsed.data));
  } catch (error) {
    console.error("Login failed", error);
    return res.status(500).json({ success: false, message: "Login failed" });
  }
});

async function signIn(req: Request, res: Response, typed: z.infer<typeof loginSchema>) {
  await ensureUserTable();
  await ensureAccessTables();

  // too many wrong passwords lately (lib/signInLimit.ts): not checked at all, even if this one is right
  const wait = await minutesBlocked(req, typed.email);
  if (wait > 0) {
    await recordSignIn(req, { kind: "failed", email: typed.email, reason: BLOCKED_REASON });
    res.setHeader("Retry-After", String(wait * 60));
    return res.status(429).json({
      success: false,
      message: `Too many wrong passwords. Try again in ${wait} minute${wait === 1 ? "" : "s"}, or ask Tech Support to reset your password.`,
    });
  }

  const user = await db("app_user").whereRaw("lower(email) = ?", [typed.email.toLowerCase()]).first();
  if (!user) {
    await recordSignIn(req, { kind: "failed", email: typed.email, reason: "No one has this email" });
    return res.status(401).json({ success: false, message: "Invalid email or password" });
  }

  const valid = await verifyPassword(typed.password, user.password_hash);
  if (!valid) {
    await recordSignIn(req, { kind: "failed", userId: user.id, email: user.email, reason: "Wrong password" });
    return res.status(401).json({ success: false, message: "Invalid email or password" });
  }
  // said only after the right password, so the message never tells a stranger which emails exist
  if (!user.active) {
    await recordSignIn(req, { kind: "failed", userId: user.id, email: user.email, reason: "Account turned off" });
    return res.status(403).json({ success: false, message: "This account is turned off" });
  }

  await db("app_user").where({ id: user.id }).update({ last_login_at: db.fn.now() });
  await recordSignIn(req, {
    kind: "signed_in",
    userId: user.id,
    email: user.email,
    reason: user.must_change_password ? "With a temporary password" : null,
  });
  const token = signToken({ sub: user.id, email: user.email, role: user.role, staffId: user.staff_id ?? null, tv: Number(user.token_version ?? 0) });
  return res.json({
    success: true,
    data: {
      token,
      user: await sessionUser(user),
    },
  });
}

router.get("/me", requireAuth, async (req, res) => {
  try {
    await ensureUserTable();
    const user = await db("app_user").where({ id: req.user!.sub }).first();
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }
    return res.json({
      success: true,
      data: await sessionUser(user),
    });
  } catch (error) {
    console.error("Failed to load current user", error);
    return res.status(500).json({ success: false, message: "Failed to load current user" });
  }
});

// Change my password (everyone, from the sidebar) and the forced change after signing in with a temporary password.
// Needs the password you have now; ends every other session (token_version + 1) and hands back a new one for this
// browser. Kept in the Settings change log (never the password itself).
const changeSchema = z.object({ current: z.string().min(1), next: z.string().min(1) });

router.post("/password", requireAuth, async (req, res) => {
  const parsed = changeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Type your current password and a new one" });
  try {
    await ensureAccessTables();
    const user = await db("app_user").where({ id: req.user!.sub }).first();
    if (!user) return res.status(404).json({ success: false, message: "User not found" });
    if (!(await verifyPassword(parsed.data.current, user.password_hash))) {
      return res.status(400).json({ success: false, message: "Your current password is not right" });
    }
    const problem = passwordProblem(parsed.data.next, user.email, parsed.data.current);
    if (problem) return res.status(400).json({ success: false, message: problem });
    const forced = !!user.must_change_password;
    const password_hash = await hashPassword(parsed.data.next);
    const tv = Number(user.token_version ?? 0) + 1;
    await db.transaction(async (trx) => {
      await trx("app_user").where({ id: user.id }).update({ password_hash, must_change_password: false, password_changed_at: trx.fn.now(), token_version: tv });
      await trx("app_setting_change").insert({
        key: "access_user_own_password",
        old_value: JSON.stringify(`${user.full_name || user.email}`),
        new_value: JSON.stringify(forced ? "chose their own password (after a temporary one)" : "changed their own password"),
        changed_by: user.email,
        reason: forced ? "First sign-in with a temporary password" : "Change my password",
      });
    });
    clearAccessCache();
    await recordSignIn(req, {
      kind: "password_changed",
      userId: user.id,
      email: user.email,
      reason: forced ? "Chose their own after a temporary password" : "Change my password",
    });
    const fresh = await db("app_user").where({ id: user.id }).first();
    const token = signToken({ sub: fresh.id, email: fresh.email, role: fresh.role, staffId: fresh.staff_id ?? null, tv });
    return res.json({ success: true, data: { token, user: await sessionUser(fresh) } });
  } catch (error) {
    console.error("Failed to change the password", error);
    return res.status(500).json({ success: false, message: "Failed to change the password" });
  }
});

// Forgot password (no session; lib/passwordReset.ts). /options: whether the sign-in page offers it.
router.get("/options", async (_req, res) => {
  res.json({ success: true, data: { forgotPassword: await forgotPasswordOn().catch(() => false) } });
});
router.post("/forgot", (req, res) => {
  const b = z.object({ email: z.string().trim().email().max(200) }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Type your email address" });
  void requestReset(req, b.data.email).catch((e) => console.error("Failed to make a password link", e));
  return res.json({ success: true });
});
router.post("/reset", async (req, res) => {
  const b = z.object({ code: z.string().min(20).max(200), next: z.string().min(1).max(1000) }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Type a new password" });
  try {
    await useReset(req, b.data.code, b.data.next);
    return res.json({ success: true });
  } catch (error) {
    if (error instanceof ResetRefused) return res.status(400).json({ success: false, message: error.message });
    console.error("Failed to reset the password", error);
    return res.status(500).json({ success: false, message: "Failed to save the new password" });
  }
});

// Sign out (the sidebar button): the browser drops its session either way; this records it for Activity, so the
// person stops showing as "On now" at once.
router.post("/logout", requireAuth, async (req, res) => {
  try {
    await ensureActivityTables();
    await recordSignIn(req, { kind: "signed_out", userId: req.user!.sub, email: req.user!.email });
    await db("app_user").where({ id: req.user!.sub }).update({ last_seen_at: null });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to record the sign-out", error);
    return res.status(500).json({ success: false, message: "Failed to sign out" });
  }
});

export default router;
