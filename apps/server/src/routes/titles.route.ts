import { Router } from "express";
import multer from "multer";
import db from "../lib/db";
import { findCars } from "../lib/findCars";
import { ensureVehicleTitleColumns } from "../lib/schema";
import { titleUpdateSchema } from "../schemas/title.schema";
import { ingestTitlePresentCsv, ingestTitlesInHouseCsv, ingestTitlesShippedCsv } from "../lib/ingestTitles";
import { buildTitleBook, titleBookNoMoney, titleCarNoMoney, titleCarsByIds, titleMoneyShown } from "../lib/titleBook";
import { ingestTitleNotesCsv, titleNotesFor } from "../lib/titleNotes";
import { reportImport } from "../lib/importReport";

import { can, requirePermission } from "../middleware/requireAuth";
import { carLabel, diffFields, noteChange } from "../lib/activityLog";
import { sheetErrorMessage } from "../lib/csvSheet";
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const TITLE_FIELDS = [
  "id",
  "vin",
  "stock_number",
  "sale_date",
  "title_status",
  "title_shipped_at",
  "title_sent_at",
  "title_present_at",
  "title_number",
  "title_state",
  "title_notes",
];

// Title state across the book - what's owed and who owes us. A vehicle is
// "title owed" once it's sold and nothing shows the title has left (no
// shipped/present date and title_status isn't In House/Clear).
//
// Bug fix 2026-09-29: this used to check title_status !== "Sent" - "Sent"
// was never a real status (see title.schema.ts's TITLE_STATUSES, confirmed
// with Darren) and never appeared in the data, while 9 real vehicles with
// title_status = "In House" but no title_present_at date were being counted
// as owed even though the status says we already have the title.
router.get("/summary", async (_req, res) => {
  try {
    await ensureVehicleTitleColumns();

    const sold = await db("vehicle")
      .whereNotNull("sale_date")
      .select(
        "id",
        "vin",
        "stock_number",
        "sale_date",
        "title_status",
        "title_shipped_at",
        "title_present_at",
        "title_number",
        "title_state",
      );

    const owed = sold.filter(
      (v) =>
        !v.title_shipped_at &&
        !v.title_present_at &&
        v.title_status !== "In House" &&
        v.title_status !== "Clear",
    );

    const counts = {
      shipped: sold.filter((v) => v.title_shipped_at).length,
      present: sold.filter((v) => v.title_present_at).length,
      inHouse: sold.filter((v) => v.title_number).length,
      owed: owed.length,
    };

    return res.json({
      success: true,
      data: {
        counts,
        totalSold: sold.length,
        owed: owed.slice(0, 5000).map((v) => ({ // every one, paged on the page (was the first 200 until 2026-12-15)
          id: v.id,
          vin: v.vin,
          stock_number: v.stock_number,
          sale_date: v.sale_date,
          title_status: v.title_status,
        })),
      },
    });
  } catch (error) {
    console.error("Failed to build titles summary", error);
    return res.status(500).json({ success: false, message: "Failed to build titles summary" });
  }
});

// Darren's 17 Sept Titles tab worked out from the book (lib/titleBook.ts): paid for with no title in house,
// inbound by stage and by holder with the money waiting, in the post (shipped, from, to, tracking), and the
// certificates of title held / numbers to query.
router.get("/book", async (req, res) => {
  try {
    const book = await buildTitleBook();
    // Title staff without "See a car's money" get the book with every money figure blanked, unless Settings >
    // Decisions says title staff see money (the same rule as the Driveway register)
    const data = (await titleMoneyShown(can(req, "vehicles.money"))) ? { ...book, showMoney: true } : titleBookNoMoney(book);
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Failed to build the titles book", error);
    return res.status(500).json({ success: false, message: "Failed to build the titles book" });
  }
});

// The cars behind a number on the Titles tab (a tile or a row): body { ids: string[] }
router.post("/cars", async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x: unknown) => typeof x === "string").slice(0, 5000) : [];
  try {
    const cars = findCars(await titleCarsByIds(ids), req.body?.q, (c) => [c.vin, c.stock_number, c.bought_from, c.sold_to]);
    const showMoney = await titleMoneyShown(can(req, "vehicles.money"));
    const page = cars.slice(0, 500);
    return res.json({ success: true, data: { total: cars.length, showMoney, cars: showMoney ? page : page.map(titleCarNoMoney) } });
  } catch (error) {
    console.error("Failed to list title cars", error);
    return res.status(500).json({ success: false, message: "Failed to list the cars" });
  }
});

// Real ingestion paths for the three title side-feeds (see
// lib/ingestTitles.ts), replacing scripts/import-titles.js's manual runs.
// Each is an UPDATE-only match against existing vehicle rows by VIN - safe
// to re-run any time a fresh export comes in.
router.post("/import/shipped", requirePermission("titles.upload"), upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    await ensureVehicleTitleColumns();
    const { report, ...result } = await ingestTitlesShippedCsv(req.file.buffer.toString("utf8"));
    const kept = await reportImport(req, { sheet: "TITLES_SHIPPED", page: "Titles", permission: "titles.upload" }, result.rawRows, result.matched, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest TITLES_SHIPPED CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

router.post("/import/present", requirePermission("titles.upload"), upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    await ensureVehicleTitleColumns();
    const { report, ...result } = await ingestTitlePresentCsv(req.file.buffer.toString("utf8"));
    const kept = await reportImport(req, { sheet: "TITLE_PRESENT", page: "Titles", permission: "titles.upload" }, result.rawRows, result.matched, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest TITLE_PRESENT CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

router.post("/import/in-house", requirePermission("titles.upload"), upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    await ensureVehicleTitleColumns();
    const { report, ...result } = await ingestTitlesInHouseCsv(req.file.buffer.toString("utf8"));
    const kept = await reportImport(req, { sheet: "TITLES_IN_HOUSE", page: "Titles", permission: "titles.upload" }, result.rawRows, result.matched, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest TITLES_IN_HOUSE CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

// titles-dealers-reps package (2026-12-04): TITLE_NOTES, kept as a dated history per car (lib/titleNotes.ts).
// Only adds; the same row uploaded again is not added twice; the title notes typed on a car are never touched.
router.post("/import/notes", requirePermission("titles.upload"), upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const { report, ...result } = await ingestTitleNotesCsv(req.file.buffer.toString("utf8"), { by: req.user?.email ?? null, fileName: req.file.originalname });
    const kept = await reportImport(req, { sheet: "TITLE_NOTES", page: "Titles", permission: "titles.upload" }, result.rawRows, result.added, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest TITLE_NOTES CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

// One car's title notes, newest first (the first is the live one)
router.get("/:id/notes", async (req, res) => {
  try {
    const car = await db("vehicle").select("vin").where({ id: req.params.id }).first();
    if (!car) return res.status(404).json({ success: false, message: "Vehicle not found" });
    return res.json({ success: true, data: await titleNotesFor(car.vin) });
  } catch (error) {
    console.error("Failed to load title notes", error);
    return res.status(500).json({ success: false, message: "Failed to load title notes" });
  }
});

// admin_title has no access to /api/vehicles/lookup either (that's under
// the /api/vehicles mount, full_admin+wholesale_rep only) - this is their
// own equivalent, same restricted title-only field set.
router.get("/search/:query", async (req, res) => {
  try {
    await ensureVehicleTitleColumns();
    const q = req.params.query;
    const results = await db("vehicle")
      .select(TITLE_FIELDS)
      .where((builder) => {
        builder.whereILike("vin", `%${q}%`).orWhereILike("stock_number", `%${q}%`);
      })
      .limit(20);
    return res.json({ success: true, data: results });
  } catch (error) {
    console.error("Failed to search vehicles by title info", error);
    return res.status(500).json({ success: false, message: "Failed to search vehicles" });
  }
});

// A single vehicle's title-relevant fields only - admin_title has no access
// to /api/vehicles at all (VB-830), so this is also how they look one up,
// not just how they edit it. Deliberately the same restricted shape as the
// wholesale_rep lookup carve-out: no prices, no pack, no commissions.
router.get("/:id", async (req, res) => {
  try {
    await ensureVehicleTitleColumns();
    const vehicle = await db("vehicle").select(TITLE_FIELDS).where({ id: req.params.id }).first();
    if (!vehicle) {
      return res.status(404).json({ success: false, message: "Vehicle not found" });
    }
    return res.json({ success: true, data: vehicle });
  } catch (error) {
    console.error("Failed to load vehicle title info", error);
    return res.status(500).json({ success: false, message: "Failed to load vehicle title info" });
  }
});

// "Edits only title information on a vehicle" - titleUpdateSchema's field
// list IS the enforcement here: it strips anything outside title_status/
// title_shipped_at/title_present_at/title_number/title_state/title_notes
// before it ever reaches the query, so this can't become a side door into
// editing price/channel/pack the way a raw PUT /api/vehicles/:id would.
router.put("/:id", requirePermission("titles.edit"), async (req, res) => {
  const parsed = titleUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.message });
  }

  try {
    await ensureVehicleTitleColumns();
    const before = await db("vehicle").select(TITLE_FIELDS).where({ id: req.params.id }).first();
    const [vehicle] = await db("vehicle")
      .where({ id: req.params.id })
      .update({ ...parsed.data, updated_at: db.fn.now() })
      .returning(TITLE_FIELDS);

    if (!vehicle) {
      return res.status(404).json({ success: false, message: "Vehicle not found" });
    }
    // Activity > Change log: each title field before and after
    noteChange(req, { recordType: "title", recordId: vehicle.id, recordLabel: carLabel(vehicle), changes: diffFields(before, vehicle, Object.keys(parsed.data)) });

    return res.json({ success: true, data: vehicle });
  } catch (error) {
    console.error("Failed to update vehicle title info", error);
    return res.status(500).json({ success: false, message: "Failed to update vehicle title info" });
  }
});

export default router;
