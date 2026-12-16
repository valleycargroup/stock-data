import { Router } from "express";
import multer from "multer";
import db from "../lib/db";
import { ensureDrivewayRegisterTable, ensureVehiclePayrollColumns } from "../lib/schema";
import { ingestDrivewayCsv } from "../lib/ingestDriveway";
import { buildDrivewayRegister, drivewayNoMoney, titleMoneyShown } from "../lib/titleBook";
import { can, requirePermission } from "../middleware/requireAuth";
import { sheetErrorMessage } from "../lib/csvSheet";
import { reportImport } from "../lib/importReport";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Real ingestion path for the DRIVEWAY feed (see lib/ingestDriveway.ts),
// replacing scripts/import-driveway.js's manual run. The mount gate in
// app.ts already limits this whole router to full_admin + admin_title.
router.post("/import", requirePermission("titles.upload_driveway"), upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const { report, ...result } = await ingestDrivewayCsv(req.file.buffer.toString("utf8"));
    const kept = await reportImport(req, { sheet: "DRIVEWAY", page: "Titles", permission: "titles.upload_driveway" }, result.rawRows, result.inserted + result.updated, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest DRIVEWAY CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

// Reconciliation rule from the handoff doc: "the book CLOSES a row; a
// hand-kept register only RAISES one." A delivery date in vehicle.delivered_at
// beats an unticked register checkbox - it does NOT work in reverse. A
// register row marked delivered with no book date stays open, because a
// missing date in the book is precisely what the chase list exists to find.
router.get("/summary", async (_req, res) => {
  try {
    await ensureDrivewayRegisterTable();
    await ensureVehiclePayrollColumns();

    const register = await db("driveway_register").select("*");
    const vins = register.map((r) => r.vin);
    const vehicles = vins.length
      ? await db("vehicle").whereIn("vin", vins).select("vin", "delivered_at")
      : [];
    const deliveredByVin = new Map(vehicles.map((v) => [v.vin, v.delivered_at]));

    const rows = register.map((r) => {
      const bookDelivered = deliveredByVin.get(r.vin) ?? null;
      // Open only if the book has no delivery date - the register's own tick
      // never closes a row by itself.
      const open = !bookDelivered;
      return { ...r, book_delivered_at: bookDelivered, open };
    });

    const chaseList = rows.filter((r) => r.open);
    const falsePositives = rows.filter((r) => !r.marked_delivered && !r.open);

    return res.json({
      success: true,
      data: {
        totalRegisterRows: rows.length,
        chaseListCount: chaseList.length,
        chaseList: chaseList.slice(0, 200),
        falsePositiveCount: falsePositives.length,
      },
    });
  } catch (error) {
    console.error("Failed to build driveway summary", error);
    return res.status(500).json({ success: false, message: "Failed to build driveway summary" });
  }
});

// Darren's Driveway tab (lib/titleBook.ts): the register's own tiles, the register against the book, and
// "who sells driveway, and how fast they move". Gross per seller is shown to full admins only.
router.get("/register", async (req, res) => {
  try {
    const reg = await buildDrivewayRegister(can(req, "titles.driveway_gross"));
    // titles-dealers-reps package (2026-12-04): sale prices blanked for title staff unless Settings > Book Rules says so
    const data = (await titleMoneyShown(can(req, "vehicles.money"))) ? { ...reg, showMoney: true } : drivewayNoMoney(reg);
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Failed to build the driveway register", error);
    return res.status(500).json({ success: false, message: "Failed to build the driveway register" });
  }
});

export default router;
