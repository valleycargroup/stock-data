import { Router } from "express";
import { z } from "zod";
import db from "../lib/db";
import { ensureUserTable } from "../lib/schema";
import { hashPassword, passwordProblem, signToken, verifyPassword } from "../lib/auth";
import { requireAuth } from "../middleware/requireAuth";
import { clearAccessCache, ensureAccessTables, sessionUser } from "../lib/access";

const router = Router();

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: "Email and password are required" });
  }

  try {
    await ensureUserTable();

    await ensureAccessTables();
    const user = await db("app_user").whereRaw("lower(email) = ?", [parsed.data.email.toLowerCase()]).first();
    if (!user) {
      return res.status(401).json({ success: false, message: "Invalid email or password" });
    }

    const valid = await verifyPassword(parsed.data.password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ success: false, message: "Invalid email or password" });
    }
    // said only after the right password, so the message never tells a stranger which emails exist
    if (!user.active) {
      return res.status(403).json({ success: false, message: "This account is turned off" });
    }

    await db("app_user").where({ id: user.id }).update({ last_login_at: db.fn.now() });
    const token = signToken({ sub: user.id, email: user.email, role: user.role, staffId: user.staff_id ?? null, tv: Number(user.token_version ?? 0) });
    return res.json({
      success: true,
      data: {
        token,
        user: await sessionUser(user),
      },
    });
  } catch (error) {
    console.error("Login failed", error);
    return res.status(500).json({ success: false, message: "Login failed" });
  }
});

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
    const fresh = await db("app_user").where({ id: user.id }).first();
    const token = signToken({ sub: fresh.id, email: fresh.email, role: fresh.role, staffId: fresh.staff_id ?? null, tv });
    return res.json({ success: true, data: { token, user: await sessionUser(fresh) } });
  } catch (error) {
    console.error("Failed to change the password", error);
    return res.status(500).json({ success: false, message: "Failed to change the password" });
  }
});

export default router;
