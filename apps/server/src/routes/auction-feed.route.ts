import { Router } from "express";
import { auctionFeedStatus, compareAuctionWithBook, pullAuction } from "../lib/auctionFeed";
import { pingStatus } from "../lib/feedPings";
import { feedPauseState } from "../lib/feedPause";
import { addPauseRoute } from "./feedPauseRoute";

// The Auction feed, for a full admin (the mount gate in app.ts): the last pull, what it wrote into
// the book, and where the two still disagree. All the rules are in lib/auctionFeed.ts.
import { requirePermission } from "../middleware/requireAuth";
const router = Router();

router.get("/summary", async (_req, res) => {
  try {
    const [status, comparison, pause] = await Promise.all([auctionFeedStatus(), compareAuctionWithBook(), feedPauseState("auction")]);
    return res.json({ success: true, data: { status, comparison, ping: pingStatus("auction"), pause } });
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

addPauseRoute(router, "auction");

export default router;
