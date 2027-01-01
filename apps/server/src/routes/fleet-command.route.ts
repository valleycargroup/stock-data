import { Router } from "express";
import { compareWithBook, createBuybackRecord, feedStatus, pullFleetCommand } from "../lib/fleetCommandFeed";
import { pingStatus } from "../lib/feedPings";
import { feedPauseState } from "../lib/feedPause";
import { addPauseRoute } from "./feedPauseRoute";
import db from "../lib/db";
import { ensureFleetCommandTables } from "../lib/schema";
import { expectedPack, loadBookConfig, marketContaining } from "../lib/bookConfig";
import { carLabel, diffFields, noteChange } from "../lib/activityLog";
import { getSetting } from "../lib/appSettings";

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
    // Settings > "Cars in Fleet Command waiting for purchase details": hidden = an empty list (the card shows nothing)
    if (!(await getSetting("showFcWaiting"))) return res.json({ success: true, data: [] });
    await ensureFleetCommandTables();
    const rows = await db("fleet_command_vehicle as f")
      .whereNotNull("f.base_vin")
      .whereNotExists(db("vehicle as v").whereRaw("regexp_replace(upper(trim(v.vin)), '(BB[2-9]{0,1})+$', '') = f.base_vin").select(1))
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

// POST /waiting/add { vins }: add the ticked waiting cars to the book in one go, each filled in the way its own
// "Add" button fills the Add Vehicle form (VIN, stock #, Bought from, origin, date, the wholesale channel), plus
// the market from Fleet Command's location and the pack Book setup gives it. Fleet Command has no purchase price,
// so the price is left blank for the sheet or a person to fill. A car that is no longer waiting is skipped.
router.post("/waiting/add", requirePermission("vehicles.add"), async (req, res) => {
  const vins: string[] = Array.isArray(req.body?.vins) ? req.body.vins.filter((v: unknown) => typeof v === "string" && v.trim()).map((v: string) => v.trim().toUpperCase()) : [];
  if (!vins.length) return res.status(400).json({ success: false, message: "No cars picked" });
  if (vins.length > 1000) return res.status(400).json({ success: false, message: "At most 1,000 cars at a time" });
  try {
    await ensureFleetCommandTables();
    const cfg = await loadBookConfig();
    const channel = cfg.channels.find((c) => c.active && c.counts_as === "wholesale")?.name ?? "Wholesale";
    const by = req.user?.email ?? "hand";
    const added = await db.transaction(async (trx) => {
      const rows = await trx("fleet_command_vehicle as f")
        .whereRaw("upper(trim(f.vin)) = any(?)", [vins])
        .whereNotNull("f.base_vin")
        .whereNotExists(trx("vehicle as v").whereRaw("regexp_replace(upper(trim(v.vin)), '(BB[2-9]{0,1})+$', '') = f.base_vin").select(1))
        .select("f.vin", "f.base_vin", "f.stock_number", "f.source", "f.origin", "f.location",
          trx.raw("to_char(coalesce(f.purchase_date, f.enter_date), 'YYYY-MM-DD') as day"));
      const seen = new Set<string>();
      const made: { id: string; vin: string; stock_number: string | null }[] = [];
      for (const f of rows) {
        if (seen.has(f.base_vin)) continue; // the same car twice in Fleet Command: added once
        seen.add(f.base_vin);
        const location = marketContaining(cfg, f.location)?.name ?? null;
        const [car] = await trx("vehicle")
          .insert({
            vin: String(f.vin).trim().toUpperCase(),
            stock_number: f.stock_number?.trim() || null,
            from_raw: f.source ? String(f.source).toUpperCase() : null,
            origin: f.origin || null,
            purchase_date: f.day || null,
            channel,
            location,
            pack_amount: expectedPack(cfg, location, channel),
            created_by: by,
          })
          .returning(["id", "vin", "stock_number", "from_raw", "origin", "purchase_date", "channel", "location", "pack_amount"]);
        made.push(car);
        noteChange(req, { recordType: "vehicle", recordId: car.id, recordLabel: carLabel(car), changes: diffFields(null, car, ["vin", "stock_number", "from_raw", "origin", "purchase_date", "channel", "location", "pack_amount"]) });
      }
      return made;
    });
    return res.json({ success: true, data: { added: added.length, skipped: vins.length - added.length } });
  } catch (error) {
    console.error("Failed to add the waiting cars", error);
    return res.status(500).json({ success: false, message: "Failed to add the cars" });
  }
});

export default router;
