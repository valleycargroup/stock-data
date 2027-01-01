import { Router } from "express";
import { z } from "zod";
import { apReport, markSeen } from "../lib/apReport";
import { can } from "../middleware/requireAuth";

const router = Router();

// GET /api/ap-report?days=7|30 (without days: since the person last pressed "Mark as seen")
router.get("/", async (req, res) => {
  const days = z.enum(["7", "30"]).safeParse(req.query.days);
  try {
    const data = await apReport({
      userId: req.user!.sub, email: req.user?.email ?? null, days: days.success ? Number(days.data) : null,
      commission: can(req, "payroll.view") && !can(req, "payroll.own_row_only"),
    });
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Failed to load the Accounts Payable Report", error);
    return res.status(500).json({ success: false, message: "Failed to load the report" });
  }
});

router.post("/seen", async (req, res) => {
  const body = z.object({ upTo: z.string().datetime() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Refresh the page and try again" });
  req.skipChangeLog = true; // only what this person has looked at
  try {
    await markSeen(req.user!.sub, new Date(body.data.upTo));
    return res.json({ success: true, data: null });
  } catch (error) {
    console.error("Failed to mark the Accounts Payable Report as seen", error);
    return res.status(500).json({ success: false, message: "Could not mark it as seen" });
  }
});

export default router;
