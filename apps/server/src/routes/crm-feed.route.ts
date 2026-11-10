import { Router } from "express";
import { compareCrmWithBook, crmFeedStatus, pullCrm } from "../lib/crmFeed";
import { pingStatus } from "../lib/feedPings";
import { feedPauseState } from "../lib/feedPause";
import { addPauseRoute } from "./feedPauseRoute";
import { crmAutoAddState, recentlyAddedFromCrm, setCrmAutoAdd } from "../lib/crmAutoAdd";

// The CRM feed, for a full admin (the mount gate in app.ts): what the last pull brought in and how
// it compares with the book. All the rules are in lib/crmFeed.ts.
import { requirePermission } from "../middleware/requireAuth";
const router = Router();

router.get("/summary", async (_req, res) => {
  try {
    const [status, comparison, pause, autoAdd, recentlyAdded] = await Promise.all([crmFeedStatus(), compareCrmWithBook(), feedPauseState("crm"), crmAutoAddState(), recentlyAddedFromCrm()]);
    return res.json({ success: true, data: { status, comparison, ping: pingStatus("crm"), pause, autoAdd, recentlyAdded } });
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

export default router;
