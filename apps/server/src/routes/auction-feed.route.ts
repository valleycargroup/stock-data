import { Router, type Request } from "express";
import { auctionFeedStatus, compareAuctionWithBook, pullAuction, resaleWasKick } from "../lib/auctionFeed";
import { pingStatus } from "../lib/feedPings";
import { feedPauseState } from "../lib/feedPause";
import { markResaleChecked, resalesToCheck } from "../lib/carResale";
import { loadUserAccess } from "../lib/access";
import { carLabel, diffFields, noteChange } from "../lib/activityLog";
import db from "../lib/db";
import { addPauseRoute } from "./feedPauseRoute";

// The Auction feed, for a full admin (the mount gate in app.ts): the last pull, what it wrote into
// the book, and where the two still disagree. All the rules are in lib/auctionFeed.ts.
import { requirePermission } from "../middleware/requireAuth";
const router = Router();

const techSupport = async (req: Request): Promise<boolean> => !!req.user && (await loadUserAccess(req.user.sub)).isTechSupport;

router.get("/summary", async (req, res) => {
  try {
    const tech = await techSupport(req);
    const [status, comparison, pause, resales] = await Promise.all([auctionFeedStatus(), compareAuctionWithBook(), feedPauseState("auction"), tech ? resalesToCheck() : []]);
    return res.json({ success: true, data: { status, comparison, ping: pingStatus("auction"), pause, resales } });
  } catch (error) {
    console.error("Failed to build Auction feed summary", error);
    return res.status(500).json({ success: false, message: "Failed to build Auction feed summary" });
  }
});

router.post("/pull", requirePermission("feeds.pull"), async (req, res) => {
  try {
    const result = await pullAuction(req.user?.email || "full_admin");
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Auction pull failed", error);
    return res.status(502).json({ success: false, message: error instanceof Error ? error.message : "Auction pull failed" });
  }
});

// Cars sold again after coming back (lib/carResale.ts): POST /resale/:id/checked (looked at) or /was-kick (a held car was a
// kick, so its new sale goes on its own record). Tech Support only, like the list.
router.post("/resale/:id/:action(checked|was-kick)", async (req, res) => {
  try {
    if (!(await techSupport(req))) return res.status(403).json({ success: false, message: "Only Tech Support can do this" });
    const by = req.user?.email || "tech_support";
    const kick = req.params.action === "was-kick";
    const hit = kick ? await resaleWasKick(req.params.id, by) : await markResaleChecked(req.params.id, by);
    if (!hit) return res.status(404).json({ success: false, message: "That car is no longer on the list" });
    const car = await db("vehicle").where({ id: hit.vehicleId }).first("id", "vin", "stock_number");
    noteChange(req, { recordType: "vehicle", recordId: car.id, recordLabel: carLabel(car), changes: diffFields({ "sold again": "to check" }, { "sold again": kick ? "it was a kick" : "checked" }) });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to save the car sold again", error);
    return res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Not saved" });
  }
});

addPauseRoute(router, "auction");

export default router;
