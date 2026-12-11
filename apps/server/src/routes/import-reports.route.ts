import { Router } from "express";
import { getImportReport, importReportCsv, listImportReports, setLineFixed } from "../lib/importReport";
import { diffFields, noteChange } from "../lib/activityLog";

// Vehicles > Import reports: each STOCK_DATA upload's list of what it did not take and why, to come back to,
// download and send on, and mark fixed once the sheet is corrected. Same permission as uploading.
const router = Router();

router.get("/", async (_req, res) => {
  try {
    return res.json({ success: true, data: await listImportReports() });
  } catch (error) {
    console.error("Failed to list import reports", error);
    return res.status(500).json({ success: false, message: "Failed to load the import reports" });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const found = await getImportReport(req.params.id);
    if (!found) return res.status(404).json({ success: false, message: "Report not found" });
    return res.json({ success: true, data: found });
  } catch (error) {
    console.error("Failed to load an import report", error);
    return res.status(500).json({ success: false, message: "Failed to load the report" });
  }
});

// ?kinds=skipped,kept&open=1 : only those kinds, only lines not marked fixed
router.get("/:id/csv", async (req, res) => {
  try {
    const found = await getImportReport(req.params.id);
    if (!found) return res.status(404).json({ success: false, message: "Report not found" });
    const kinds = String(req.query.kinds ?? "").split(",").filter(Boolean);
    const lines = found.lines.filter((l: { kind: string; fixed_at: Date | null }) => (!kinds.length || kinds.includes(l.kind)) && (req.query.open !== "1" || !l.fixed_at));
    const day = new Date(found.report.uploaded_at).toISOString().slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="STOCK_DATA import ${day} - not taken.csv"`);
    return res.send("﻿" + importReportCsv(lines));
  } catch (error) {
    console.error("Failed to export an import report", error);
    return res.status(500).json({ success: false, message: "Failed to export the report" });
  }
});

// POST /:id/lines/:lineId { fixed: boolean }
router.post("/:id/lines/:lineId", async (req, res) => {
  const lineId = Number(req.params.lineId);
  if (!Number.isInteger(lineId) || typeof req.body?.fixed !== "boolean") {
    return res.status(400).json({ success: false, message: "Expected { fixed: true | false }" });
  }
  try {
    const [line] = await setLineFixed(req.params.id, lineId, req.body.fixed, req.user?.email ?? null);
    if (!line) return res.status(404).json({ success: false, message: "Line not found" });
    noteChange(req, {
      recordType: "import_report",
      recordId: req.params.id,
      recordLabel: [line.vin, line.sheet_column].filter(Boolean).join(" · ") || null,
      changes: diffFields({ fixed: !req.body.fixed }, { fixed: req.body.fixed }),
    });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to mark an import report line", error);
    return res.status(500).json({ success: false, message: "Failed to save" });
  }
});

export default router;
