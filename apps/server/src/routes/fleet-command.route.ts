import { Router } from "express";
import { compareWithBook, createBuybackRecord, feedStatus, pullFleetCommand } from "../lib/fleetCommandFeed";

// The Fleet Command feed, for a full admin (the mount gate in app.ts): what
// the last pull brought in, how it compares with the book, and which cars
// came back. All the rules are in lib/fleetCommandFeed.ts.
const router = Router();

router.get("/summary", async (_req, res) => {
  try {
    const [status, comparison] = await Promise.all([feedStatus(), compareWithBook()]);
    return res.json({ success: true, data: { status, comparison } });
  } catch (error) {
    console.error("Failed to build Fleet Command feed summary", error);
    return res.status(500).json({ success: false, message: "Failed to build Fleet Command feed summary" });
  }
});

router.post("/pull", async (req, res) => {
  try {
    const result = await pullFleetCommand(req.user?.email || "full_admin");
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Fleet Command pull failed", error);
    return res.status(502).json({ success: false, message: error instanceof Error ? error.message : "Fleet Command pull failed" });
  }
});

router.post("/buybacks", async (req, res) => {
  const vin = typeof req.body?.vin === "string" ? req.body.vin.trim() : "";
  if (!vin) return res.status(400).json({ success: false, message: "vin is required" });
  try {
    const created = await createBuybackRecord(vin, req.user?.email || "full_admin");
    return res.json({ success: true, data: created });
  } catch (error) {
    return res.status(409).json({ success: false, message: error instanceof Error ? error.message : "Could not create the buyback record" });
  }
});

export default router;
