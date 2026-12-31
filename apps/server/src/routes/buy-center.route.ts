import { Router } from "express";
import multer from "multer";
import db from "../lib/db";
import { findCars } from "../lib/findCars";
import { foldName, BC_EXCLUDE } from "../lib/nameFold";
import { ingestBuyCenterCommCsv } from "../lib/ingestBuyCenterComm";
import { reportImport } from "../lib/importReport";
import { z } from "zod";
import { requirePermission } from "../middleware/requireAuth";
import { carLabel, diffFields, noteChange } from "../lib/activityLog";
import { carRow, pickYear, salesYears } from "../lib/reps";
import { addBcEntry, bcBoard, bcCars, bcPerson, findCarForEntry, knownBcNames, removeBcEntry, unsoldBcLines } from "../lib/buyCenter";
import { sheetErrorMessage } from "../lib/csvSheet";
import { ratePlanForCars } from "../lib/bcRates";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Real ingestion path for the BUY_CENTER_COMM feed (see
// lib/ingestBuyCenterComm.ts), replacing scripts/import-buy-center-comm.js's
// manual run. The mount gate in app.ts already limits this whole router to
// full_admin.
router.post("/import", requirePermission("buy_center.upload"), upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const { report, ...result } = await ingestBuyCenterCommCsv(req.file.buffer.toString("utf8"));
    const kept = await reportImport(req, { sheet: "BUY_CENTER_COMM", page: "Buy Center", permission: "buy_center.upload" }, result.rawRows, result.inserted, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest BUY_CENTER_COMM CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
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

// ---------- Darren's board, person page and hand entry (lib/buyCenter.ts) ----------

router.get("/board", async (req, res) => {
  try {
    const years = await salesYears();
    const year = pickYear(years, req.query.year);
    return res.json({ success: true, data: { years, ...(await bcBoard(year)) } });
  } catch (error) {
    console.error("Failed to build the Buy Center board", error);
    return res.status(500).json({ success: false, message: "Failed to build the Buy Center board" });
  }
});

router.get("/cars", async (req, res) => {
  try {
    const years = await salesYears();
    const year = pickYear(years, req.query.year);
    const who = req.query.who ? foldName(String(req.query.who)) : "";
    const cars = findCars(await bcCars(who, String(req.query.set || ""), year), req.query.q, (c) => [c.vin, c.stock_number, c.sold_to]);
    return res.json({ success: true, data: { total: cars.length, cars: cars.slice(0, 1000).map((c) => carRow(c, false)) } });
  } catch (error) {
    console.error("Failed to list Buy Center cars", error);
    return res.status(500).json({ success: false, message: "Failed to list the cars" });
  }
});

// Hand entry: find the car, the names already used, add a line, remove a line typed in by hand.
router.get("/entry/car", async (req, res) => {
  try {
    const cars = await findCarForEntry(String(req.query.q || ""));
    // what Settings > Book setup > Buy Center commission pays on each car: the dialog fills the amount from it
    const plans = await ratePlanForCars(cars).catch(() => new Map());
    return res.json({ success: true, data: cars.map((c) => ({ ...c, rate_kind: plans.get(c.id)?.kind ?? null, rate_lines: plans.get(c.id)?.lines ?? [] })) });
  } catch (error) {
    console.error("Failed to find a car for a Buy Center entry", error);
    return res.status(500).json({ success: false, message: "Failed to find the car" });
  }
});

router.get("/unsold-lines", async (_req, res) => {
  try {
    return res.json({ success: true, data: await unsoldBcLines() });
  } catch (error) {
    console.error("Failed to list Buy Center lines on unsold cars", error);
    return res.status(500).json({ success: false, message: "Failed to load the lines" });
  }
});

router.get("/entry/names", async (_req, res) => {
  try {
    return res.json({ success: true, data: await knownBcNames() });
  } catch (error) {
    console.error("Failed to list Buy Center names", error);
    return res.status(500).json({ success: false, message: "Failed to list names" });
  }
});

const entrySchema = z.object({
  vehicleId: z.string().uuid(),
  person: z.string().trim().min(2).max(80),
  amount: z.coerce.number().refine((n) => Number.isFinite(n) && n !== 0 && Math.abs(n) < 100000, "Enter an amount other than zero"),
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  addAnother: z.boolean().optional(), // an extra line on top instead of updating the person's unpaid typed line
});

router.post("/entry", requirePermission("buy_center.hand_entry"), async (req, res) => {
  const parsed = entrySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the entry" });
  }
  try {
    const car = await db("vehicle").where({ id: parsed.data.vehicleId }).first("id");
    if (!car) return res.status(404).json({ success: false, message: "That car is not in the book" });
    const person = foldName(parsed.data.person);
    // the override (Settings > Book setup > Buy Center commission) may be typed in; anyone else held off the board may not
    const override = foldName((await db("bc_rate_override").where({ id: 1 }).first("name").catch(() => null))?.name || "");
    if (BC_EXCLUDE.has(person) && person !== override) {
      return res.status(400).json({ success: false, message: `${person} is left off the Buy Center board (an override, not a buyer)` });
    }
    const me = await db("app_user").where({ id: req.user!.sub }).first("full_name", "email");
    const { id, updated } = await addBcEntry(
      { vehicleId: car.id, person, amount: parsed.data.amount, paidAt: parsed.data.paidAt || null, note: parsed.data.note || null, addAnother: parsed.data.addAnother },
      { name: me?.full_name || me?.email || req.user!.email, email: me?.email || req.user!.email },
    );
    const v = await db("vehicle").where({ id: car.id }).first("vin", "stock_number");
    noteChange(req, {
      recordType: "vehicle",
      recordId: car.id,
      recordLabel: carLabel(v),
      summary: updated
        ? `Buy Center commission changed: ${person} ${updated.from} → ${parsed.data.amount}`
        : `Buy Center commission typed in: ${person} ${parsed.data.amount}`,
      changes: updated
        ? diffFields({ person, amount: updated.from }, { person, amount: parsed.data.amount })
        : diffFields(null, { person, amount: parsed.data.amount, paid_at: parsed.data.paidAt || null, note: parsed.data.note || null }),
    });
    return res.json({ success: true, data: { id, person, updated: updated ? { from: updated.from } : null } });
  } catch (error) {
    console.error("Failed to add a Buy Center commission", error);
    return res.status(500).json({ success: false, message: "Failed to save the commission" });
  }
});

router.delete("/entry/:id", requirePermission("buy_center.hand_entry"), async (req, res) => {
  try {
    // what is being removed, for Activity > Change log
    const line = await db("vehicle_commission as c")
      .leftJoin("vehicle as v", "v.id", "c.vehicle_id")
      .where("c.id", req.params.id)
      .first("c.staff_id as person", "c.amount", "v.id as vehicle_id", "v.vin", "v.stock_number");
    const ok = await removeBcEntry(req.params.id);
    if (!ok) return res.status(404).json({ success: false, message: "Only a line typed in by hand, not yet in a payment, can be removed here" });
    if (line) {
      noteChange(req, {
        recordType: "vehicle",
        recordId: line.vehicle_id,
        recordLabel: carLabel(line),
        summary: `Buy Center commission removed: ${line.person} ${line.amount}`,
        changes: diffFields({ person: line.person, amount: line.amount }, null),
      });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to remove a Buy Center commission", error);
    return res.status(500).json({ success: false, message: "Failed to remove the commission" });
  }
});

router.get("/:staffId/page", async (req, res) => {
  try {
    const years = await salesYears();
    const year = pickYear(years, req.query.year);
    return res.json({ success: true, data: { years, ...(await bcPerson(foldName(req.params.staffId), year)) } });
  } catch (error) {
    console.error("Failed to build a Buy Center person page", error);
    return res.status(500).json({ success: false, message: "Failed to build the page" });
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
