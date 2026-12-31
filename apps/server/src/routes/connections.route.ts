import { Router } from "express";
import { crmFeedStatus } from "../lib/crmFeed";
import { feedStatus as fleetCommandFeedStatus } from "../lib/fleetCommandFeed";
import { auctionFeedStatus } from "../lib/auctionFeed";
import { feedPauseState, type PausableFeed } from "../lib/feedPause";
import { pingStatus } from "../lib/feedPings";

// GET /api/connections: how each app's feed is doing, for the Connections strip on every page
// (any signed-in user; it holds no data, only health). One entry per feed:
//   state: "ok" (last pull worked and is recent), "stale" (worked, but not for over three timer
//   periods), "failing" (the last pull failed), "paused", "off" (no address / key set), "waiting"
//   (set up, never pulled yet).
const router = Router();

type Status = {
  configured: boolean;
  pullMinutes: number;
  lastRun: { startedAt: string; finishedAt: string | null; ok: boolean | null; error: string | null; triggeredBy: string | null; bookChanges: number | null } | null;
  lastGoodRun: string | null;
};

const FEEDS: { source: PausableFeed; label: string; page: string; status: () => Promise<Status> }[] = [
  { source: "crm", label: "CRM", page: "/crm-feed", status: crmFeedStatus },
  { source: "fleet_command", label: "Fleet Command", page: "/fleet-command", status: fleetCommandFeedStatus },
  { source: "auction", label: "Auction", page: "/auction-feed", status: auctionFeedStatus },
];

export function connectionState(status: Status, paused: boolean, now = Date.now()): string {
  if (!status.configured) return "off";
  if (paused) return "paused";
  if (!status.lastRun) return "waiting";
  if (status.lastRun.ok === false) return "failing";
  const last = status.lastGoodRun ? Date.parse(status.lastGoodRun) : 0;
  // three missed timer periods (or a day without a timer) counts as stale
  const allowedMs = (status.pullMinutes ? status.pullMinutes * 3 : 24 * 60) * 60 * 1000;
  return last && now - last > allowedMs ? "stale" : "ok";
}

router.get("/", async (_req, res) => {
  try {
    const feeds = await Promise.all(
      FEEDS.map(async (f) => {
        const [status, pause] = await Promise.all([f.status(), feedPauseState(f.source)]);
        return {
          source: f.source,
          label: f.label,
          page: f.page,
          state: connectionState(status, pause.paused),
          pullMinutes: status.pullMinutes,
          lastGoodRun: status.lastGoodRun,
          lastRun: status.lastRun
            ? { at: status.lastRun.finishedAt || status.lastRun.startedAt, ok: status.lastRun.ok, error: status.lastRun.error, triggeredBy: status.lastRun.triggeredBy, bookChanges: status.lastRun.bookChanges }
            : null,
          paused: pause.paused,
          ping: pingStatus(f.source),
        };
      })
    );
    return res.json({ success: true, data: feeds });
  } catch (error) {
    console.error("Failed to read the connections", error);
    return res.status(500).json({ success: false, message: "Failed to read the connections" });
  }
});

export default router;
