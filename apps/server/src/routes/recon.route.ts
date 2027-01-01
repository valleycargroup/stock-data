import { Router } from "express";
import multer from "multer";
import db from "../lib/db";
import { ingestCostLinesCsv } from "../lib/ingestCostLines";
import { costLines, filtersFrom, reconCars, reconReport, unmatchedLines } from "../lib/costReports";

import { requirePermission } from "../middleware/requireAuth";
import { sheetErrorMessage } from "../lib/csvSheet";
import { reportImport } from "../lib/importReport";
import { addCostSheetRoutes } from "./costSheetRoutes";
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Real ingestion path for PDI/RETAIL_PDI (see lib/ingestCostLines.ts),
// replacing scripts/import-cost-lines.js's manual run. The mount gate in
// app.ts already limits this whole router to full_admin.
router.post("/import/:feed", requirePermission("recon.upload"), upload.single("file"), async (req, res) => {
  if (req.params.feed !== "pdi" && req.params.feed !== "retail_pdi") {
    return res.status(404).json({ success: false, message: "Unknown feed" });
  }
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const { report, ...result } = await ingestCostLinesCsv(req.params.feed, req.file.buffer.toString("utf8"));
    const sheet = req.params.feed === "pdi" ? "PDI" : "RETAIL_PDI";
    const kept = await reportImport(req, { sheet, page: "Recon", permission: "recon.upload" }, result.rawRows, result.inserted, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest cost line CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

// titles-dealers-reps package (2026-12-04): the lines of the last PDI / RETAIL PDI uploads that match no car in the
// book (lib/costReports.ts unmatchedLines). ?feed=pdi|retail_pdi, ?q= finds a stock #, VIN, vendor or invoice.
router.get("/unmatched", async (req, res) => {
  try {
    const data = await unmatchedLines("recon", typeof req.query.feed === "string" ? req.query.feed : undefined, typeof req.query.q === "string" ? req.query.q.trim() : "");
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Failed to list unmatched recon lines", error);
    return res.status(500).json({ success: false, message: "Failed to list the lines" });
  }
});

// Recon = PDI + retail PDI cost lines. See VB-819: reconciling against the
// main sheet's own RECON column (a per-car total Darren's export carries)
// and surfacing the "unattributable" lines (stock # named in the feed but
// not found in the book - 1,154/16,242 PDI lines and 21/216 retail PDI
// lines this pass, per the import script's own console output) are both
// deferred - this is spend reporting on what matched only.
router.get("/summary", async (_req, res) => {
  try {
    const costTypes = ["pdi", "retail_pdi"];

    const totals = await db("vehicle_cost_line")
      .whereIn("cost_type", costTypes)
      .select("cost_type")
      .sum("amount as total")
      .count("* as count")
      .groupBy("cost_type");

    const byVendor = await db("vehicle_cost_line")
      .whereIn("cost_type", costTypes)
      .whereNotNull("vendor")
      .select("vendor")
      .sum("amount as total")
      .count("* as count")
      .groupBy("vendor")
      .orderByRaw("sum(amount) desc")
      .limit(15);

    const rows = await db("vehicle_cost_line").whereIn("cost_type", costTypes).whereNotNull("line_date");
    const monthBuckets = new Map<string, number>();
    rows.forEach((r) => {
      const d = new Date(r.line_date);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      monthBuckets.set(key, (monthBuckets.get(key) || 0) + Number(r.amount));
    });
    const monthly = Array.from(monthBuckets.entries())
      .map(([month, total]) => ({ month, total }))
      .sort((a, b) => a.month.localeCompare(b.month));

    const heaviest = await db("vehicle_cost_line")
      .whereIn("vehicle_cost_line.cost_type", costTypes)
      .join("vehicle", "vehicle.id", "vehicle_cost_line.vehicle_id")
      .select("vehicle.id as vehicle_id", "vehicle.vin", "vehicle.stock_number")
      .sum("vehicle_cost_line.amount as total")
      .count("vehicle_cost_line.id as count")
      .groupBy("vehicle.id", "vehicle.vin", "vehicle.stock_number")
      .orderByRaw("sum(vehicle_cost_line.amount) desc")
      .limit(20);

    return res.json({
      success: true,
      data: {
        totals: totals.map((t) => ({ cost_type: t.cost_type, total: Number(t.total), count: Number(t.count) })),
        byVendor: byVendor.map((v) => ({ vendor: v.vendor, total: Number(v.total), count: Number(v.count) })),
        monthly,
        heaviest: heaviest.map((h) => ({
          vehicle_id: h.vehicle_id,
          vin: h.vin,
          stock_number: h.stock_number,
          total: Number(h.total),
          count: Number(h.count),
        })),
      },
    });
  } catch (error) {
    console.error("Failed to build recon summary", error);
    return res.status(500).json({ success: false, message: "Failed to build recon summary" });
  }
});

// Darren's Recon face in full (lib/costReports.ts). ?market=phoenix|dallas|other narrows every number.
router.get("/report", async (req, res) => {
  try {
    return res.json({ success: true, data: await reconReport(filtersFrom(req.query as Record<string, unknown>)) });
  } catch (error) {
    console.error("Failed to build recon report", error);
    return res.status(500).json({ success: false, message: "Failed to build recon report" });
  }
});

// The recon line table, filterable (market, book, month, vendor, what, paid, paidRun, source, vehicleId, q)
router.get("/lines", async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 300, 1), 1000);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    return res.json({ success: true, data: await costLines("recon", filtersFrom(req.query as Record<string, unknown>), limit, offset) });
  } catch (error) {
    console.error("Failed to list recon lines", error);
    return res.status(500).json({ success: false, message: "Failed to list recon lines" });
  }
});

// The cars behind "Cars touched"
router.get("/cars", async (req, res) => {
  try {
    return res.json({ success: true, data: await reconCars(filtersFrom(req.query as Record<string, unknown>), String(req.query.q || "")) });
  } catch (error) {
    console.error("Failed to list recon cars", error);
    return res.status(500).json({ success: false, message: "Failed to list the cars" });
  }
});

addCostSheetRoutes(router, "recon");

export default router;
