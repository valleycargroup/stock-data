import { Router } from "express";
import { auctionFeedStatus, compareAuctionWithBook, pullAuction } from "../lib/auctionFeed";

// The Auction feed, for a full admin (the mount gate in app.ts): the last pull, what it wrote into
// the book, and where the two still disagree. All the rules are in lib/auctionFeed.ts.
const router = Router();

router.get("/summary", async (_req, res) => {
  try {
    const [status, comparison] = await Promise.all([auctionFeedStatus(), compareAuctionWithBook()]);
    return res.json({ success: true, data: { status, comparison } });
  } catch (error) {
    console.error("Failed to build Auction feed summary", error);
    return res.status(500).json({ success: false, message: "Failed to build Auction feed summary" });
  }
});

router.post("/pull", async (req, res) => {
  try {
    const result = await pullAuction(req.user?.email || "full_admin");
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Auction pull failed", error);
    return res.status(502).json({ success: false, message: error instanceof Error ? error.message : "Auction pull failed" });
  }
});

export default router;
