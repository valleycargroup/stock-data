import { Router } from "express";
import { can } from "../middleware/requireAuth";
import { noteChange } from "../lib/activityLog";
import { SHEETS, exportSheet, sheetByKey } from "../lib/sheetExports";

const router = Router();

// Exports (lib/sheetExports.ts): each of Darren's sheets in the shape its upload reads. Each sheet has its own
// permission ("Export …" in Settings > Access).

// GET /api/exports - the sheets this person may export, and the tab each button sits on
router.get("/", (req, res) => {
  const data = SHEETS.filter((s) => can(req, s.permission)).map((s) => ({ key: s.key, tab: s.tab, page: s.page }));
  return res.json({ success: true, data });
});

// POST /api/exports/:key - the sheet as a CSV file. A POST so the change log (Activity) records who took which
// sheet and how many rows.
router.post("/:key", async (req, res) => {
  const sheet = sheetByKey(req.params.key);
  if (!sheet) return res.status(404).json({ success: false, message: "No such sheet" });
  if (!can(req, sheet.permission)) return res.status(403).json({ success: false, message: "Not permitted" });
  try {
    const out = await exportSheet(sheet);
    noteChange(req, { recordType: "export", recordLabel: sheet.tab, action: `Exported ${sheet.tab}`, summary: `${out.rows.toLocaleString("en-US")} rows` });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${out.fileName}"`);
    res.setHeader("X-Row-Count", String(out.rows));
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition, X-Row-Count");
    return res.send(out.csv);
  } catch (error) {
    console.error(`Failed to export ${sheet.tab}`, error);
    return res.status(500).json({ success: false, message: `Failed to export ${sheet.tab}` });
  }
});

export default router;
