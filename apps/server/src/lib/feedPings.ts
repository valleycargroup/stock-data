import crypto from "crypto";
import { pullAuction } from "./auctionFeed";
import { pullCrm } from "./crmFeed";
import { pullFleetCommand } from "./fleetCommandFeed";

// "Something changed" from an app (VB-811). Stock Data still PULLS everything it knows; a ping only
// says "pull now instead of waiting for the timer". It carries no data, so a lost, repeated or
// forged-but-keyed ping can at worst cause one extra pull, never a wrong value in the book.
//
//   POST /api/feeds/:source/changed   (source: crm | fleet_command | auction)
//   header x-stock-data-api-key: the key for THAT app's direction into Stock Data
//     CRM_TO_STOCKDATA_API_KEY, FLEETCOMMAND_TO_STOCKDATA_API_KEY, AUCTION_TO_STOCKDATA_API_KEY
//
// Pings are gathered: the first one starts a short wait (FEED_PING_DELAY_SECONDS, default 30), and
// every ping during the wait is folded into the one pull at its end, so an afternoon of edits is a
// pull every half minute at most, not one per edit. A ping during a pull queues one more pull after
// it. The timers (CRM_PULL_MINUTES etc.) stay on as the safety net for any ping that never arrived.

export type FeedSource = "crm" | "fleet_command" | "auction";
export const FEED_SOURCES: FeedSource[] = ["crm", "fleet_command", "auction"];

const KEY_ENV: Record<FeedSource, string> = {
  crm: "CRM_TO_STOCKDATA_API_KEY",
  fleet_command: "FLEETCOMMAND_TO_STOCKDATA_API_KEY",
  auction: "AUCTION_TO_STOCKDATA_API_KEY",
};

const PULL: Record<FeedSource, (by: string) => Promise<unknown>> = {
  crm: pullCrm,
  fleet_command: pullFleetCommand,
  auction: pullAuction,
};

export const isFeedSource = (s: string): s is FeedSource => (FEED_SOURCES as string[]).includes(s);

export function pingKeyStatus(source: FeedSource, sent: unknown): "ok" | "wrong" | "not-configured" {
  const expected = (process.env[KEY_ENV[source]] || "").trim();
  if (!expected) return "not-configured";
  if (typeof sent !== "string" || !sent.trim()) return "wrong";
  // hashing first makes the two buffers the same length, which timingSafeEqual needs
  const a = crypto.createHash("sha256").update(sent.trim()).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b) ? "ok" : "wrong";
}

export const pingDelaySeconds = (): number => {
  const n = Number(process.env.FEED_PING_DELAY_SECONDS);
  return Number.isFinite(n) && n >= 0 ? Math.min(600, n) : 30;
};

interface PingState {
  timer: NodeJS.Timeout | null;
  running: boolean;
  again: boolean;
  pings: number; // folded into the next pull
  lastPingAt: string | null;
  lastPingReason: string | null;
  lastPulledFromPingAt: string | null;
}

const state: Record<FeedSource, PingState> = {
  crm: { timer: null, running: false, again: false, pings: 0, lastPingAt: null, lastPingReason: null, lastPulledFromPingAt: null },
  fleet_command: { timer: null, running: false, again: false, pings: 0, lastPingAt: null, lastPingReason: null, lastPulledFromPingAt: null },
  auction: { timer: null, running: false, again: false, pings: 0, lastPingAt: null, lastPingReason: null, lastPulledFromPingAt: null },
};

async function runPull(source: FeedSource): Promise<void> {
  const s = state[source];
  s.timer = null;
  s.running = true;
  const folded = s.pings;
  s.pings = 0;
  try {
    await PULL[source](`ping (${folded})`);
    s.lastPulledFromPingAt = new Date().toISOString();
  } catch (error) {
    // recorded in feed_run by the pull itself; "already running" (a button or the timer got there
    // first) is fine, that pull sees the change too
    console.error(`[feed-ping] ${source} pull failed:`, error instanceof Error ? error.message : error);
  } finally {
    s.running = false;
    if (s.again) {
      s.again = false;
      schedule(source);
    }
  }
}

function schedule(source: FeedSource): void {
  const s = state[source];
  if (s.timer) return; // a pull is already waiting; this ping rides on it
  s.timer = setTimeout(() => void runPull(source), pingDelaySeconds() * 1000);
  s.timer.unref?.();
}

// Returns what will happen, for the caller's answer.
export function receivePing(source: FeedSource, reason: string | null): "scheduled" | "joined" | "after-current" {
  const s = state[source];
  s.pings += 1;
  s.lastPingAt = new Date().toISOString();
  s.lastPingReason = reason ? reason.slice(0, 200) : null;
  if (s.running) {
    s.again = true;
    return "after-current";
  }
  if (s.timer) return "joined";
  schedule(source);
  return "scheduled";
}

export interface PingStatus {
  keyConfigured: boolean;
  delaySeconds: number;
  waiting: boolean;
  lastPingAt: string | null;
  lastPingReason: string | null;
  lastPulledFromPingAt: string | null;
}

export function pingStatus(source: FeedSource): PingStatus {
  const s = state[source];
  return {
    keyConfigured: !!(process.env[KEY_ENV[source]] || "").trim(),
    delaySeconds: pingDelaySeconds(),
    waiting: !!s.timer || s.running,
    lastPingAt: s.lastPingAt,
    lastPingReason: s.lastPingReason,
    lastPulledFromPingAt: s.lastPulledFromPingAt,
  };
}
