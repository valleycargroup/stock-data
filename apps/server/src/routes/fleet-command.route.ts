import { Router } from "express";
import { compareWithBook, createBuybackRecord, feedStatus, pullFleetCommand } from "../lib/fleetCommandFeed";
import { pingStatus } from "../lib/feedPings";
import { feedPauseState } from "../lib/feedPause";
import { addPauseRoute } from "./feedPauseRoute";
import db from "../lib/db";
import { ensureFleetCommandTables } from "../lib/schema";

// The Fleet Command feed, for a full admin (the mount gate in app.ts): what
// the last pull brought in, how it compares with the book, and which cars
// came back. All the rules are in lib/fleetCommandFeed.ts.
import { requirePermission } from "../middleware/requireAuth";
const router = Router();

router.get("/summary", async (_req, res) => {
  try {
    const [status, comparison, pause] = await Promise.all([feedStatus(), compareWithBook(), feedPauseState("fleet_command")]);
    return res.json({ success: true, data: { status, comparison, ping: pingStatus("fleet_command"), pause } });
  } catch (error) {
    console.error("Failed to build Fleet Command feed summary", error);
    return res.status(500).json({ success: false, message: "Failed to build Fleet Command feed summary" });
  }
});

router.post("/pull", requirePermission("feeds.pull"), async (req, res) => {
  try {
    const result = await pullFleetCommand(req.user?.email || "full_admin");
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Fleet Command pull failed", error);
    return res.status(502).json({ success: false, message: error instanceof Error ? error.message : "Fleet Command pull failed" });
  }
});

router.post("/buybacks", requirePermission("fleet_command.buybacks"), async (req, res) => {
  const vin = typeof req.body?.vin === "string" ? req.body.vin.trim() : "";
  if (!vin) return res.status(400).json({ success: false, message: "vin is required" });
  try {
    const created = await createBuybackRecord(vin, req.user?.email || "full_admin");
    return res.json({ success: true, data: created });
  } catch (error) {
    return res.status(409).json({ success: false, message: error instanceof Error ? error.message : "Could not create the buyback record" });
  }
});

addPauseRoute(router, "fleet_command");

// GET /waiting: cars Fleet Command has that the book does not (bought at auction or traded in, not through
// the CRM), waiting for someone to enter the purchase in Stock Data. Each carries what Fleet Command
// knows, to fill in the Add Vehicle form. A car's buyback (BB) row counts as the car being in the book.
router.get("/waiting", async (_req, res) => {
  try {
    await ensureFleetCommandTables();
    const rows = await db("fleet_command_vehicle as f")
      .whereNotNull("f.base_vin")
      .whereNotExists(db("vehicle as v").whereRaw("regexp_replace(upper(trim(v.vin)), '(BB)+$', '') = f.base_vin").select(1))
      .orderByRaw("coalesce(f.purchase_date, f.enter_date, f.grounded_date) desc nulls last")
      .limit(500)
      .select("f.fc_id", "f.vin", "f.stock_number", "f.year", "f.make", "f.model", "f.source", "f.origin", "f.location", "f.status",
        db.raw("to_char(f.purchase_date, 'YYYY-MM-DD') as purchase_date"), db.raw("to_char(f.enter_date, 'YYYY-MM-DD') as enter_date"),
        db.raw("to_char(f.grounded_date, 'YYYY-MM-DD') as grounded_date"));
    return res.json({ success: true, data: rows });
  } catch (error) {
    console.error("Failed to list the cars waiting for purchase details", error);
    return res.status(500).json({ success: false, message: "Failed to list the cars waiting for purchase details" });
  }
});

export default router;
