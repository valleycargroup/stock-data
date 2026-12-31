import { Router } from "express";
import { compareCrmWithBook, crmFeedStatus, pullCrm } from "../lib/crmFeed";
import { pingStatus } from "../lib/feedPings";
import { feedPauseState } from "../lib/feedPause";
import { addPauseRoute } from "./feedPauseRoute";
import { channelsToCheck, confirmChannel, crmAutoAddState, crmGoneCars, keepGoneCar, recentlyAddedFromCrm, removeGoneCar, setCrmAutoAdd } from "../lib/crmAutoAdd";
import { loadBookConfig } from "../lib/bookConfig";
import db from "../lib/db";
import { carLabel, diffFields, noteChange } from "../lib/activityLog";

// The CRM feed, for a full admin (the mount gate in app.ts): what the last pull brought in and how
// it compares with the book. All the rules are in lib/crmFeed.ts.
import { requirePermission } from "../middleware/requireAuth";
const router = Router();

router.get("/summary", async (_req, res) => {
  try {
    const [status, comparison, pause, autoAdd, recentlyAdded, toCheck, noLongerPurchased] = await Promise.all([crmFeedStatus(), compareCrmWithBook(), feedPauseState("crm"), crmAutoAddState(), recentlyAddedFromCrm(), channelsToCheck(), crmGoneCars()]);
    return res.json({ success: true, data: { status, comparison, ping: pingStatus("crm"), pause, autoAdd, recentlyAdded, channelsToCheck: toCheck, noLongerPurchased } });
  } catch (error) {
    console.error("Failed to build CRM feed summary", error);
    return res.status(500).json({ success: false, message: "Failed to build CRM feed summary" });
  }
});

router.post("/pull", requirePermission("feeds.pull"), async (req, res) => {
  try {
    const result = await pullCrm(req.user?.email || "full_admin");
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("CRM pull failed", error);
    return res.status(502).json({ success: false, message: error instanceof Error ? error.message : "CRM pull failed" });
  }
});

addPauseRoute(router, "crm");

// POST /auto-add { enabled: boolean, fromDate?: "YYYY-MM-DD" }: add the CRM's new purchases to the book by themselves
router.post("/auto-add", requirePermission("crm_feed.auto_add"), async (req, res) => {
  if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ success: false, message: "enabled must be true or false" });
  try {
    const state = await setCrmAutoAdd(req.body.enabled, req.user?.email || "full_admin", req.body.fromDate ?? null);
    return res.json({ success: true, data: state });
  } catch (error) {
    console.error("Failed to change the CRM auto-add switch", error);
    return res.status(500).json({ success: false, message: "Failed to change the setting" });
  }
});

// titles-dealers-reps package (2026-12-04): POST /channel/:id/confirm { channel }: confirm (or correct) the channel of a
// car an app added; it is the person's from then on and leaves the "check channel" list
router.post("/channel/:id/confirm", requirePermission("crm_feed.confirm_channel"), async (req, res) => {
  const channel = typeof req.body?.channel === "string" ? req.body.channel.trim() : "";
  try {
    const cfg = await loadBookConfig();
    if (!channel || !cfg.channels.some((c) => c.active && c.name === channel)) return res.status(400).json({ success: false, message: "Pick one of the channels in Settings > Book setup" });
    const before = await db("vehicle").where({ id: req.params.id }).first("id", "vin", "stock_number", "channel");
    if (!before) return res.status(404).json({ success: false, message: "Vehicle not found" });
    await confirmChannel(req.params.id, channel, req.user?.email || "full_admin");
    noteChange(req, { recordType: "vehicle", recordId: before.id, recordLabel: carLabel(before), changes: diffFields({ channel: before.channel, confirmed: "no" }, { channel, confirmed: "yes" }) });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to confirm the channel", error);
    return res.status(500).json({ success: false, message: "Failed to confirm the channel" });
  }
});

// Cars the CRM added that the CRM no longer has as Purchased (lib/crmAutoAdd.ts): keep one, or remove it from the book
router.post("/no-longer-purchased/:id/keep", requirePermission("crm_feed.no_longer_purchased"), async (req, res) => {
  try {
    const car = await db("vehicle").where({ id: req.params.id }).first("id", "vin", "stock_number");
    if (!car) return res.status(404).json({ success: false, message: "Vehicle not found" });
    await keepGoneCar(car.id, req.user?.email || "full_admin");
    noteChange(req, { recordType: "vehicle", recordId: car.id, recordLabel: carLabel(car), changes: diffFields({ "no longer Purchased in the CRM": "listed" }, { "no longer Purchased in the CRM": "kept in the book" }) });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to keep the car", error);
    return res.status(500).json({ success: false, message: "Failed to keep the car" });
  }
});

router.post("/no-longer-purchased/:id/remove", requirePermission("crm_feed.no_longer_purchased"), async (req, res) => {
  try {
    const car = await db("vehicle").where({ id: req.params.id }).first("id", "vin", "stock_number", "purchase_price", "purchase_date");
    if (!car) return res.status(404).json({ success: false, message: "Vehicle not found" });
    const why = await removeGoneCar(car.id, req.user?.email || "full_admin");
    if (why) return res.status(409).json({ success: false, message: why });
    noteChange(req, { recordType: "vehicle", recordId: car.id, recordLabel: carLabel(car), changes: diffFields({ "in the book": "yes" }, { "in the book": "removed (no longer Purchased in the CRM)" }) });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to remove the car", error);
    return res.status(500).json({ success: false, message: "Failed to remove the car" });
  }
});

export default router;
