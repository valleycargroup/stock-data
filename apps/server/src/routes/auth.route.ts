import { Router } from "express";
import { z } from "zod";
import db from "../lib/db";
import { ensureUserTable } from "../lib/schema";
import { signToken, verifyPassword } from "../lib/auth";
import { requireAuth } from "../middleware/requireAuth";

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

    const user = await db("app_user").where({ email: parsed.data.email.toLowerCase(), active: true }).first();
    if (!user) {
      return res.status(401).json({ success: false, message: "Invalid email or password" });
    }

    const valid = await verifyPassword(parsed.data.password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ success: false, message: "Invalid email or password" });
    }

    const token = signToken({ sub: user.id, email: user.email, role: user.role, staffId: user.staff_id ?? null });
    return res.json({
      success: true,
      data: {
        token,
        user: { id: user.id, email: user.email, full_name: user.full_name, role: user.role, staff_id: user.staff_id },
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
      data: { id: user.id, email: user.email, full_name: user.full_name, role: user.role, staff_id: user.staff_id },
    });
  } catch (error) {
    console.error("Failed to load current user", error);
    return res.status(500).json({ success: false, message: "Failed to load current user" });
  }
});

export default router;
