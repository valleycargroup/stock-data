import { Router } from "express";
import multer from "multer";
import db from "../lib/db";
import { findCars } from "../lib/findCars";
import { foldName } from "../lib/nameFold";
import { can, requirePermission } from "../middleware/requireAuth";
import { ingestWholesaleCommCsv } from "../lib/ingestWholesaleComm";
import { reportImport } from "../lib/importReport";
import { carRow, pickYear, repBoard, repCars, repPage, salesYears } from "../lib/reps";
import { repAtCostWithPack } from "../lib/openCars";
import { sheetErrorMessage } from "../lib/csvSheet";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Real ingestion path for wholesale buyer/seller commissions (see
// lib/ingestWholesaleComm.ts), replacing scripts/import-wholesale-comm.js's
// manual run. full_admin only - the mount gate in app.ts lets wholesale_rep
// reach this router for its own scoped GETs, but bulk commission import is
// a company-wide write, same reasoning as vehicle.route.ts blocking
// wholesale_rep from POST/PUT despite sharing the GET routes.
router.post("/import", requirePermission("reps.upload_comm"), upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const { report, ...result } = await ingestWholesaleCommCsv(req.file.buffer.toString("utf8"));
    const kept = await reportImport(req, { sheet: "Wholesale commission (STOCK_DATA)", page: "Buyers & Sellers", permission: "reps.upload_comm" }, result.rawRows, result.inserted + result.updated, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest wholesale commission CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

// Leaderboard: every staff_id that appears as a wholesale buyer or seller,
// with unit counts and commission totals split by role. Names are folded
// (see VB-814/nameFold.ts, ported from the 17 Sept handoff's own NAME_FOLD
// table) before aggregating, so "NICOLE" and "NICOLE LOMBARDO" land in one
// row instead of splitting a person's numbers across two. staff_id is still
// a raw typed name underneath, folded at read time - no staff master table
// yet (see VB-817 notes).
// A wholesale_rep gets no leaderboard access at all - "no other reps" per
// the 8 Sept handoff. See VB-829.
router.get("/", async (req, res) => {
  if (can(req, "vehicles.own_only")) {
    return res.status(403).json({ success: false, message: "Not permitted" });
  }
  try {
    const rows = await db("vehicle_commission")
      .whereIn("commission_type", ["wholesale_buyer", "wholesale_seller"])
      .select("staff_id", "commission_type")
      .sum("amount as total")
      .count("* as count")
      .groupBy("staff_id", "commission_type");

    const byStaff = new Map<
      string,
      { staff_id: string; buyerCount: number; buyerTotal: number; sellerCount: number; sellerTotal: number }
    >();

    for (const row of rows) {
      const staffId = foldName(row.staff_id as string);
      const entry = byStaff.get(staffId) || {
        staff_id: staffId,
        buyerCount: 0,
        buyerTotal: 0,
        sellerCount: 0,
        sellerTotal: 0,
      };
      if (row.commission_type === "wholesale_buyer") {
        entry.buyerCount += Number(row.count);
        entry.buyerTotal += Number(row.total);
      } else {
        entry.sellerCount += Number(row.count);
        entry.sellerTotal += Number(row.total);
      }
      byStaff.set(staffId, entry);
    }

    const leaderboard = Array.from(byStaff.values())
      .map((entry) => ({
        ...entry,
        totalCommission: entry.buyerTotal + entry.sellerTotal,
        totalUnits: entry.buyerCount + entry.sellerCount,
      }))
      .sort((a, b) => b.totalCommission - a.totalCommission);

    return res.json({ success: true, data: leaderboard });
  } catch (error) {
    console.error("Failed to build rep leaderboard", error);
    return res.status(500).json({ success: false, message: "Failed to build rep leaderboard" });
  }
});

// ---------- Darren's board and rep page (lib/reps.ts) ----------

// Which rep a request is about. A wholesale_rep is only ever about themself, whatever the address says
// (Darren, 8 Sept: a rep sees their own page, never other reps).
function whoFor(req: import("express").Request, raw: string): string | null {
  if (can(req, "vehicles.own_only")) return req.user!.staffId || null;
  if (!raw || raw === "me") return req.user!.staffId || null;
  return foldName(raw);
}

// The board: admins only (a rep never gets other reps' numbers). Pack columns are admin-only by
// construction, since only admins reach this.
router.get("/board", async (req, res) => {
  if (can(req, "vehicles.own_only")) {
    return res.status(403).json({ success: false, message: "Not permitted" });
  }
  try {
    const years = await salesYears();
    const year = pickYear(years, req.query.year);
    return res.json({ success: true, data: { years, ...(await repBoard(year)) } });
  } catch (error) {
    console.error("Failed to build the reps board", error);
    return res.status(500).json({ success: false, message: "Failed to build the board" });
  }
});

// The cars behind a number. A rep may only open sets about their own cars.
router.get("/cars", async (req, res) => {
  try {
    const isRep = can(req, "vehicles.own_only");
    const set = String(req.query.set || "");
    const boardWide = /^(boardopen|att|mkt|mktb)(:|$)/.test(set);
    if (isRep && boardWide) return res.status(403).json({ success: false, message: "Not permitted" });
    const who = boardWide ? "" : whoFor(req, String(req.query.who || ""));
    if (!boardWide && !who) return res.status(403).json({ success: false, message: "Not permitted" });
    const years = await salesYears();
    const year = pickYear(years, req.query.year);
    const cars = findCars(await repCars(who || "", set, year), req.query.q, (c) => [c.vin, c.stock_number, c.sold_to]);
    // titles-dealers-reps package (2026-12-04): Settings > Book Rules "A rep's own at cost includes pack"
    const repWithPack = isRep && (await repAtCostWithPack());
    return res.json({ success: true, data: { total: cars.length, cars: cars.slice(0, 1000).map((c) => carRow(c, isRep, repWithPack)) } });
  } catch (error) {
    console.error("Failed to list a rep's cars", error);
    return res.status(500).json({ success: false, message: "Failed to list the cars" });
  }
});

// One rep's page: tiles, his cars by stage, commission, still coming in, by market / month, kicks.
router.get("/:staffId/page", async (req, res) => {
  try {
    const isRep = can(req, "vehicles.own_only");
    const who = whoFor(req, req.params.staffId);
    if (!who) return res.status(403).json({ success: false, message: "Not permitted" });
    const years = await salesYears();
    const year = pickYear(years, req.query.year);
    return res.json({ success: true, data: { years, ...(await repPage(who, year, isRep)) } });
  } catch (error) {
    console.error("Failed to build a rep page", error);
    return res.status(500).json({ success: false, message: "Failed to build the rep page" });
  }
});

// A single rep's own vehicles (as buyer or seller) - the shape a future
// rep login would filter down to just their own staff_id, per the 8 Sept
// handoff's role spec (wholesale buyer/seller sees only their own cars).
router.get("/:staffId", async (req, res) => {
  try {
    // "me" = the signed-in rep's own page (a rep's Buyers & Sellers tab opens straight onto it)
    const requestedFolded = req.params.staffId === "me" && req.user!.staffId ? req.user!.staffId : foldName(req.params.staffId);

    // A wholesale_rep may only pull their own detail row - not anyone
    // else's, even by guessing/typing another staff_id. See VB-829.
    if (can(req, "vehicles.own_only") && requestedFolded !== req.user!.staffId) {
      return res.status(403).json({ success: false, message: "Not permitted" });
    }

    const rows = await db("vehicle_commission")
      .whereIn("commission_type", ["wholesale_buyer", "wholesale_seller"])
      .join("vehicle", "vehicle.id", "vehicle_commission.vehicle_id")
      .select(
        "vehicle_commission.id",
        "vehicle_commission.staff_id",
        "vehicle_commission.commission_type",
        "vehicle_commission.amount",
        "vehicle_commission.paid_at",
        "vehicle.id as vehicle_id",
        "vehicle.vin",
        "vehicle.stock_number",
        "vehicle.sale_price",
        "vehicle.sale_date",
      )
      .orderBy("vehicle.sale_date", "desc");

    const lines = rows.filter((r) => foldName(r.staff_id) === requestedFolded);

    if (lines.length === 0) {
      return res.status(404).json({ success: false, message: "No commission lines found for this staff ID" });
    }

    return res.json({ success: true, data: { staff_id: requestedFolded, lines } });
  } catch (error) {
    console.error("Failed to load rep detail", error);
    return res.status(500).json({ success: false, message: "Failed to load rep detail" });
  }
});

export default router;
