import { Router } from "express";
import { z } from "zod";
import { can } from "../middleware/requireAuth";
import { PAYMENT_AREAS, enteringPayments, saveEnteringPayments, type PaymentArea } from "../lib/enteringPayments";

const router = Router();

// The signed-in person's own page settings. GET /api/my-settings/entering-payments: the Sheet views they left on
router.get("/entering-payments", async (req, res) => {
  try {
    return res.json({ success: true, data: await enteringPayments(req.user!.sub) });
  } catch (error) {
    console.error("Failed to load the Enter payments settings", error);
    return res.status(500).json({ success: false, message: "Failed to load your settings" });
  }
});

router.put("/entering-payments/:area", async (req, res) => {
  const area = req.params.area as PaymentArea;
  const parsed = z.object({ on: z.boolean() }).safeParse(req.body);
  if (!PAYMENT_AREAS.includes(area) || !parsed.success) return res.status(400).json({ success: false, message: "That setting can't be saved" });
  if (!can(req, `${area}.payments`)) return res.status(403).json({ success: false, message: "Not permitted" });
  req.skipChangeLog = true; // how a page looks for one person, not a change to the book
  try {
    await saveEnteringPayments(req.user!.sub, area, parsed.data.on);
    return res.json({ success: true, data: null });
  } catch (error) {
    console.error("Failed to save the Enter payments setting", error);
    return res.status(500).json({ success: false, message: "Failed to save your setting" });
  }
});

export default router;
