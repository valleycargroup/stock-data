import { Router } from "express";
import { isFeedSource, pingKeyStatus, receivePing } from "../lib/feedPings";

// POST /api/feeds/:source/changed - an app saying "a car changed, pull me" (lib/feedPings.ts).
// No user session: each app has its own key into Stock Data. The body is optional
// ({ reason?: string }) and never trusted for data.
const router = Router();

router.post("/:source/changed", (req, res) => {
  const source = req.params.source;
  if (!isFeedSource(source)) return res.status(404).json({ success: false, message: "Unknown feed" });
  const key = pingKeyStatus(source, req.header("x-stock-data-api-key"));
  if (key === "not-configured") return res.status(503).json({ success: false, message: "Pings from this app are not set up on this server" });
  if (key !== "ok") return res.status(401).json({ success: false, message: "Unauthorized" });

  const reason = typeof req.body?.reason === "string" ? req.body.reason : null;
  const next = receivePing(source, reason);
  // 202: accepted, the pull happens shortly; the app never waits for it
  return res.status(202).json({ success: true, next });
});

export default router;
