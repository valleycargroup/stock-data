import type { Router } from "express";
import { setFeedPaused, type PausableFeed } from "../lib/feedPause";
import { requirePermission } from "../middleware/requireAuth";

// POST <feed>/pause { paused: boolean } on each feed's router (full admin, the mount gate in
// app.ts). See lib/feedPause.ts.
export function addPauseRoute(router: Router, source: PausableFeed): void {
  router.post("/pause", requirePermission("feeds.pause"), async (req, res) => {
    if (typeof req.body?.paused !== "boolean") return res.status(400).json({ success: false, message: "paused must be true or false" });
    try {
      const state = await setFeedPaused(source, req.body.paused, req.user?.email || "full_admin");
      return res.json({ success: true, data: state });
    } catch (error) {
      console.error(`Failed to change the ${source} pause switch`, error);
      return res.status(500).json({ success: false, message: "Failed to change the pause switch" });
    }
  });
}
