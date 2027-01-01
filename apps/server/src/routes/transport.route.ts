import { Router } from "express";
import multer from "multer";
import db from "../lib/db";
import { ingestCostLinesCsv } from "../lib/ingestCostLines";
import { costLines, filtersFrom, transportReport, unmatchedLines } from "../lib/costReports";
import { loadBookConfig, marketContaining, marketWord } from "../lib/bookConfig";

import { requirePermission } from "../middleware/requireAuth";
import { sheetErrorMessage } from "../lib/csvSheet";
import { reportImport } from "../lib/importReport";
import { addCostSheetRoutes } from "./costSheetRoutes";
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Real ingestion path for IN_TRANS/OUT_TRANS/KICKED_TRANS (see
// lib/ingestCostLines.ts), replacing scripts/import-cost-lines.js's manual
// run. The mount gate in app.ts already limits this router to full_admin +
// transportation - bulk transport-line entry is squarely "transport fields"
// per the 8 Sept handoff's edit permission for that role.
router.post("/import/:feed", requirePermission("transport.upload"), upload.single("file"), async (req, res) => {
  if (!["transport_in", "transport_out", "kicked_trans"].includes(req.params.feed)) {
    return res.status(404).json({ success: false, message: "Unknown feed" });
  }
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const feed = req.params.feed as "transport_in" | "transport_out" | "kicked_trans";
    const { report, ...result } = await ingestCostLinesCsv(feed, req.file.buffer.toString("utf8"));
    const sheet = { transport_in: "IN_TRANS", transport_out: "OUT_TRANS", kicked_trans: "KICKED_TRANS" }[feed];
    const kept = await reportImport(req, { sheet, page: "Transport", permission: "transport.upload" }, result.rawRows, result.inserted, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest cost line CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

// Transport: in/out (real cost_type values) + kicked (stored as 'other'
// with a "[KICKED]" description prefix - see the import script for why).
// The handoff doc asks for PHX and DAL as separate TABS, not a filter - this
// first cut gives a location breakdown within one summary instead
// (see VB-819); splitting into genuinely separate views is a follow-up.
router.get("/summary", async (_req, res) => {
  try {
    const cfg = await loadBookConfig();
    const rows = await db("vehicle_cost_line")
      .join("vehicle", "vehicle.id", "vehicle_cost_line.vehicle_id")
      .whereIn("vehicle_cost_line.cost_type", ["transport_in", "transport_out", "other"])
      .select(
        "vehicle_cost_line.cost_type",
        "vehicle_cost_line.description",
        "vehicle_cost_line.amount",
        "vehicle.location",
      );

    const kicked = rows.filter((r) => (r.description || "").startsWith("[KICKED]"));
    const inTrans = rows.filter((r) => r.cost_type === "transport_in");
    const outTrans = rows.filter((r) => r.cost_type === "transport_out");

    function summarize(list: typeof rows) {
      const total = list.reduce((s, r) => s + Number(r.amount), 0);
      const byLocation = new Map<string, { total: number; count: number }>();
      list.forEach((r) => {
        // the market whose name the location contains (Settings > Book setup), else Other
        const mk = marketContaining(cfg, r.location || "Unknown");
        const loc = mk ? marketWord(mk) : "Other";
        const entry = byLocation.get(loc) || { total: 0, count: 0 };
        entry.total += Number(r.amount);
        entry.count += 1;
        byLocation.set(loc, entry);
      });
      return {
        total,
        count: list.length,
        byLocation: Array.from(byLocation.entries()).map(([location, v]) => ({ location, ...v })),
      };
    }

    return res.json({
      success: true,
      data: {
        in: summarize(inTrans),
        out: summarize(outTrans),
        kicked: summarize(kicked),
      },
    });
  } catch (error) {
    console.error("Failed to build transport summary", error);
    return res.status(500).json({ success: false, message: "Failed to build transport summary" });
  }
});

// Darren's Transport face in full (lib/costReports.ts). ?market=phoenix|dallas|other narrows every number.
router.get("/report", async (req, res) => {
  try {
    return res.json({ success: true, data: await transportReport(filtersFrom(req.query as Record<string, unknown>)) });
  } catch (error) {
    console.error("Failed to build transport report", error);
    return res.status(500).json({ success: false, message: "Failed to build transport report" });
  }
});

// titles-dealers-reps package (2026-12-04): the lines of the last transport uploads that match no car in the book
// (lib/costReports.ts unmatchedLines). ?feed=transport_in|transport_out|kicked_trans, ?q= finds a stock #, VIN, hauler.
router.get("/unmatched", async (req, res) => {
  try {
    const data = await unmatchedLines("transport", typeof req.query.feed === "string" ? req.query.feed : undefined, typeof req.query.q === "string" ? req.query.q.trim() : "");
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Failed to list unmatched transport lines", error);
    return res.status(500).json({ success: false, message: "Failed to list the lines" });
  }
});

// The transport line table, filterable (market, leg, month, vendor, what = lane, paid, paidRun, source, vehicleId, q)
router.get("/lines", async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 300, 1), 1000);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    return res.json({ success: true, data: await costLines("transport", filtersFrom(req.query as Record<string, unknown>), limit, offset) });
  } catch (error) {
    console.error("Failed to list transport lines", error);
    return res.status(500).json({ success: false, message: "Failed to list transport lines" });
  }
});

addCostSheetRoutes(router, "transport");

export default router;
