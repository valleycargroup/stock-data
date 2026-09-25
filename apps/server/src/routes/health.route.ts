import { Router } from "express";
import db from "../lib/db";

const router = Router();

router.get("/", async (_req, res) => {
  try {
    await db.raw("select 1");
    return res.json({ success: true, status: "ok" });
  } catch (error) {
    console.error("Health check failed", error);
    return res.status(503).json({ success: false, status: "db_unavailable" });
  }
});

export default router;
