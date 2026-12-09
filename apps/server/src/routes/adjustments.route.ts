import { Router } from "express";
import multer from "multer";
import { requirePermission } from "../middleware/requireAuth";
import { adjRulesView, carAdjustments, ingestAdjRulesCsv } from "../lib/adjustments";

// The dashboard-d2d package (2026-12-04): the standing adjustments (ADJ_RULES). Mounted at /api/adjustments
// behind requireAuth only; each route names its own permission.
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Rules & Data Check: each standing rule and the cars it hits
router.get("/rules", requirePermission("rules.view"), async (_req, res) => {
  try {
    return res.json({ success: true, data: await adjRulesView() });
  } catch (error) {
    console.error("Failed to load the standing adjustments", error);
    return res.status(500).json({ success: false, message: "Failed to load the standing adjustments" });
  }
});

router.post("/rules/import", requirePermission("rules.upload_adj_rules"), upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: "Choose the ADJ_RULES CSV file" });
    return res.json({ success: true, data: await ingestAdjRulesCsv(req.file.buffer.toString("utf8"), req.user?.email ?? null) });
  } catch (error) {
    console.error("Failed to import ADJ_RULES", error);
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : "Failed to import the ADJ_RULES sheet" });
  }
});

// One car's Adjustments band (the car page, with its money)
router.get("/vehicle/:id", requirePermission("vehicles.money"), async (req, res) => {
  try {
    const data = await carAdjustments(req.params.id);
    if (!data) return res.status(404).json({ success: false, message: "Vehicle not found" });
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Failed to load the car's adjustments", error);
    return res.status(500).json({ success: false, message: "Failed to load the car's adjustments" });
  }
});

export default router;
