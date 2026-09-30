import { Router } from "express";
import multer from "multer";
import db from "../lib/db";
import { foldName, BC_EXCLUDE } from "../lib/nameFold";
import { ingestBuyCenterCommCsv } from "../lib/ingestBuyCenterComm";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Real ingestion path for the BUY_CENTER_COMM feed (see
// lib/ingestBuyCenterComm.ts), replacing scripts/import-buy-center-comm.js's
// manual run. The mount gate in app.ts already limits this whole router to
// full_admin.
router.post("/import", upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const result = await ingestBuyCenterCommCsv(req.file.buffer.toString("utf8"));
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Failed to ingest BUY_CENTER_COMM CSV", error);
    return res.status(500).json({ success: false, message: "Failed to ingest CSV" });
  }
});

// Grouped BC commission lines by person. See VB-817: the hand-entry form for
// new BC commission lines (per the handoff doc - this is entirely manual,
// "Michelle keys it in the sheet") is deliberately not built in this pass,
// read-only grouping only.
//
// Names are folded (see VB-814/nameFold.ts) before grouping, and JAMES ONKEN
// is excluded per Darren's own ruling - he's on ~98% of BC cars as an
// override/approval role, not a real buyer, and including him swamps the
// leaderboard (905 lines vs. the next person's low hundreds, in the 09-17
// data).
router.get("/", async (_req, res) => {
  try {
    const rows = await db("vehicle_commission")
      .where({ commission_type: "bc_buyer" })
      .select("staff_id", "amount");

    const byPerson = new Map<string, { staff_id: string; count: number; total: number }>();
    for (const row of rows) {
      const folded = foldName(row.staff_id);
      if (BC_EXCLUDE.has(folded)) continue;
      const entry = byPerson.get(folded) || { staff_id: folded, count: 0, total: 0 };
      entry.count += 1;
      entry.total += Number(row.amount);
      byPerson.set(folded, entry);
    }

    const grouped = Array.from(byPerson.values()).sort((a, b) => b.total - a.total);

    return res.json({ success: true, data: grouped });
  } catch (error) {
    console.error("Failed to load buy center commissions", error);
    return res.status(500).json({ success: false, message: "Failed to load buy center commissions" });
  }
});

router.get("/:staffId", async (req, res) => {
  try {
    const requestedFolded = foldName(req.params.staffId);
    const rows = await db("vehicle_commission")
      .where({ commission_type: "bc_buyer" })
      .join("vehicle", "vehicle.id", "vehicle_commission.vehicle_id")
      .select(
        "vehicle_commission.id",
        "vehicle_commission.staff_id",
        "vehicle_commission.amount",
        "vehicle_commission.paid_at",
        "vehicle.id as vehicle_id",
        "vehicle.vin",
        "vehicle.stock_number",
        "vehicle.purchase_date",
      )
      .orderBy("vehicle_commission.paid_at", "desc");

    const lines = rows.filter((r) => foldName(r.staff_id) === requestedFolded);

    if (lines.length === 0) {
      return res.status(404).json({ success: false, message: "No BC commission lines found for this staff ID" });
    }

    return res.json({ success: true, data: { staff_id: requestedFolded, lines } });
  } catch (error) {
    console.error("Failed to load buy center rep detail", error);
    return res.status(500).json({ success: false, message: "Failed to load buy center rep detail" });
  }
});

export default router;
