import { Router } from "express";
import { compareCrmWithBook, crmFeedStatus, pullCrm } from "../lib/crmFeed";
import { pingStatus } from "../lib/feedPings";
import { feedPauseState } from "../lib/feedPause";
import { addPauseRoute } from "./feedPauseRoute";

// The CRM feed, for a full admin (the mount gate in app.ts): what the last pull brought in and how
// it compares with the book. All the rules are in lib/crmFeed.ts.
const router = Router();

router.get("/summary", async (_req, res) => {
  try {
    const [status, comparison, pause] = await Promise.all([crmFeedStatus(), compareCrmWithBook(), feedPauseState("crm")]);
    return res.json({ success: true, data: { status, comparison, ping: pingStatus("crm"), pause } });
  } catch (error) {
    console.error("Failed to build CRM feed summary", error);
    return res.status(500).json({ success: false, message: "Failed to build CRM feed summary" });
  }
});

router.post("/pull", async (req, res) => {
  try {
    const result = await pullCrm(req.user?.email || "full_admin");
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("CRM pull failed", error);
    return res.status(502).json({ success: false, message: error instanceof Error ? error.message : "CRM pull failed" });
  }
});

addPauseRoute(router, "crm");

export default router;
