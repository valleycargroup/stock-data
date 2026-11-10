import { Router } from "express";
import multer from "multer";
import { ensureVehiclePayrollColumns, ensureVehicleSoldToColumn, ensureVehicleTitleColumns } from "../lib/schema";
import { dealerCarsBehind, dealerDetail, dealersSummary, ingestCheckStatusCsv } from "../lib/dealerStatements";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// The rules (owed, over 30 days, fully exposed, dealers in the book, chase notes) are in
// lib/dealerStatements.ts, ported from Darren's 17 Sept dealer face.
//
// Bug fix 2026-09-29 kept: "fully exposed" checks the title shipped date (or status Clear), not the
// title_status "Sent" that never existed (see title.schema.ts's TITLE_STATUSES).

async function ensureColumns() {
  await ensureVehiclePayrollColumns();
  await ensureVehicleSoldToColumn();
  await ensureVehicleTitleColumns();
}

router.get("/summary", async (_req, res) => {
  try {
    await ensureColumns();
    return res.json({ success: true, data: await dealersSummary() });
  } catch (error) {
    console.error("Failed to build dealers summary", error);
    return res.status(500).json({ success: false, message: "Failed to build dealers summary" });
  }
});

// The cars behind a tile: ?set=owed | exposed | over30
router.get("/cars", async (req, res) => {
  try {
    await ensureColumns();
    return res.json({ success: true, data: await dealerCarsBehind(String(req.query.set || "")) });
  } catch (error) {
    console.error("Failed to list dealer cars", error);
    return res.status(500).json({ success: false, message: "Failed to list the cars" });
  }
});

// Michelle's CHECK_STATUS sheet: only the CHECK STATUS note is kept, by VIN. Each upload replaces the last.
router.post("/import/check-status", upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const result = await ingestCheckStatusCsv(req.file.buffer.toString("utf8"), req.user?.email || "full_admin");
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Failed to ingest CHECK_STATUS CSV", error);
    if (error instanceof Error && /CHECK STATUS column/.test(error.message)) {
      return res.status(400).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: "Failed to ingest CSV" });
  }
});

// A dealer's whole position: every car they owe on (with the chase note), all-time figures, and the
// cars behind each tile. A dealer with nothing owed still opens (Darren's search reaches every dealer).
router.get("/:dealer", async (req, res) => {
  try {
    await ensureColumns();
    const data = await dealerDetail(req.params.dealer);
    if (!data) return res.status(404).json({ success: false, message: "No cars sold to this dealer" });
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Failed to load dealer detail", error);
    return res.status(500).json({ success: false, message: "Failed to load dealer detail" });
  }
});

export default router;
