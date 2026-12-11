import { Router, type Request, type Response } from "express";
import { getImportReport, importReportCsv, listImportReports, reportPermission, setLineFixed } from "../lib/importReport";
import { diffFields, noteChange } from "../lib/activityLog";
import { can } from "../middleware/requireAuth";

// Import Reports: each upload's list of what it did not take and why, to come back to, download and send on, and
// mark fixed once the sheet is corrected. A report is seen by whoever has that sheet's upload permission.
const router = Router();

// the report, or null after answering 404 / 403
async function reportFor(req: Request, res: Response) {
  const found = await getImportReport(req.params.id);
  if (!found) {
    res.status(404).json({ success: false, message: "Report not found" });
    return null;
  }
  if (!can(req, reportPermission(found.report))) {
    res.status(403).json({ success: false, message: "Not permitted" });
    return null;
  }
  return found;
}

router.get("/", async (req, res) => {
  try {
    return res.json({ success: true, data: await listImportReports(req) });
  } catch (error) {
    console.error("Failed to list import reports", error);
    return res.status(500).json({ success: false, message: "Failed to load the import reports" });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const found = await reportFor(req, res);
    if (!found) return;
    return res.json({ success: true, data: found });
  } catch (error) {
    console.error("Failed to load an import report", error);
    return res.status(500).json({ success: false, message: "Failed to load the report" });
  }
});

// ?kinds=skipped,kept&open=1 : only those kinds, only lines not marked fixed
router.get("/:id/csv", async (req, res) => {
  try {
    const found = await reportFor(req, res);
    if (!found) return;
    const kinds = String(req.query.kinds ?? "").split(",").filter(Boolean);
    const lines = found.lines.filter((l: { kind: string; fixed_at: Date | null }) => (!kinds.length || kinds.includes(l.kind)) && (req.query.open !== "1" || !l.fixed_at));
    const day = new Date(found.report.uploaded_at).toISOString().slice(0, 10);
    const sheet = String(found.report.sheet || "upload").replace(/[^\w ()-]/g, "");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${sheet} import ${day} - not taken.csv"`);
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
    const found = await reportFor(req, res);
    if (!found) return;
    const [line] = await setLineFixed(req.params.id, lineId, req.body.fixed, req.user?.email ?? null);
    if (!line) return res.status(404).json({ success: false, message: "Line not found" });
    noteChange(req, {
      recordType: "import_report",
      recordId: req.params.id,
      recordLabel: [found.report.sheet, line.vin, line.sheet_column].filter(Boolean).join(" · ") || null,
      changes: diffFields({ fixed: !req.body.fixed }, { fixed: req.body.fixed }),
    });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to mark an import report line", error);
    return res.status(500).json({ success: false, message: "Failed to save" });
  }
});

export default router;
