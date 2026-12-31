import { Router } from "express";
import multer from "multer";
import { requirePermission } from "../middleware/requireAuth";
import { adjRulesView, carAdjustments, ingestAdjRulesCsv, readSheet } from "../lib/adjustments";
import { costLinesView, costSheet, ingestD2dCostCsv, ingestGoodwillCsv, registerView } from "../lib/d2dExtras";
import { getSetting } from "../lib/appSettings";
import { reportImport } from "../lib/importReport";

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
    const { report, ...result } = await ingestAdjRulesCsv(req.file.buffer.toString("utf8"), req.user?.email ?? null);
    const kept = await reportImport(req, { sheet: "ADJ_RULES", page: "Rules & Data Check", permission: "rules.upload_adj_rules" }, result.rows, result.loaded, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to import ADJ_RULES", error);
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : "Failed to import the ADJ_RULES sheet" });
  }
});

// The goodwill and assistance register (GOODWILL_TP_ASSISTANCE), on the D2D page
router.get("/goodwill", requirePermission("d2d.view"), async (_req, res) => {
  try {
    return res.json({ success: true, data: await registerView() });
  } catch (error) {
    console.error("Failed to load the goodwill register", error);
    return res.status(500).json({ success: false, message: "Failed to load the goodwill and assistance list" });
  }
});

router.post("/goodwill/import", requirePermission("d2d.upload_goodwill"), upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: "Choose the GOODWILL_TP_ASSISTANCE CSV file" });
    const { report, ...result } = await ingestGoodwillCsv(readSheet(req.file.buffer.toString("utf8")), req.user?.email ?? null);
    const kept = await reportImport(req, { sheet: "GOODWILL_TP_ASSISTANCE", page: "Dealer to Dealer", permission: "d2d.upload_goodwill" }, result.rows, result.loaded, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to import GOODWILL_TP_ASSISTANCE", error);
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : "Failed to import the goodwill sheet" });
  }
});

// The D2D deals' own transport and PDI (the four AUCTION_ tabs), on the D2D page
router.get("/d2d-costs", requirePermission("d2d.view"), async (_req, res) => {
  try {
    return res.json({ success: true, data: { ...(await costLinesView()), counted: !!(await getSetting("d2dAuctionCostsAgainstGross")) } });
  } catch (error) {
    console.error("Failed to load the D2D transport and PDI", error);
    return res.status(500).json({ success: false, message: "Failed to load the D2D transport and PDI" });
  }
});

router.post("/d2d-costs/:kind/import", requirePermission("d2d.upload_costs"), upload.single("file"), async (req, res) => {
  const sheet = costSheet(req.params.kind);
  if (!sheet) return res.status(404).json({ success: false, message: "Unknown sheet" });
  try {
    if (!req.file) return res.status(400).json({ success: false, message: `Choose the ${sheet.tab} CSV file` });
    const { report, ...result } = await ingestD2dCostCsv(sheet.kind, readSheet(req.file.buffer.toString("utf8")), req.user?.email ?? null);
    const kept = await reportImport(req, { sheet: sheet.tab, page: "Dealer to Dealer", permission: "d2d.upload_costs" }, result.rows, result.loaded, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error(`Failed to import ${sheet.tab}`, error);
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : `Failed to import the ${sheet.tab} sheet` });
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
