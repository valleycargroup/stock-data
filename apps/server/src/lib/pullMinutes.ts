import { getSetting, type SettingName } from "./appSettings";

// How often each feed pulls by itself. The Settings page can set it per feed (0 = off); with nothing
// set there it is the server's .env value (CRM_PULL_MINUTES etc.), and with nothing there 15 minutes.
// A pull also happens straight away when an app pings to say something changed (lib/feedPings.ts).
export const DEFAULT_PULL_MINUTES = 15;

export function pullMinutesFrom(value: string | undefined): number {
  const raw = (value ?? "").trim().toLowerCase();
  if (raw === "") return DEFAULT_PULL_MINUTES;
  if (raw === "0" || raw === "off" || raw === "false") return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.max(5, Math.round(n)) : DEFAULT_PULL_MINUTES;
}

export type FeedName = "crm" | "auction" | "fleet_command";

const SETTING: Record<FeedName, SettingName> = {
  crm: "crmPullMinutes",
  auction: "auctionPullMinutes",
  fleet_command: "fleetCommandPullMinutes",
};
const ENV: Record<FeedName, string> = {
  crm: "CRM_PULL_MINUTES",
  auction: "AUCTION_PULL_MINUTES",
  fleet_command: "FLEET_COMMAND_PULL_MINUTES",
};

export const envPullMinutes = (feed: FeedName): number => pullMinutesFrom(process.env[ENV[feed]]);

// the minutes in force now, and where they come from
export async function pullMinutesFor(feed: FeedName): Promise<{ minutes: number; from: "settings" | "server" }> {
  const set = Number(await getSetting(SETTING[feed]));
  if (Number.isFinite(set) && set >= 0) return { minutes: set === 0 ? 0 : Math.max(5, Math.round(set)), from: "settings" };
  return { minutes: envPullMinutes(feed), from: "server" };
}

// The scheduled pull: checks once a minute, so a change on the Settings page takes effect without a
// restart. A failed pull is recorded in feed_run and tried again next time; it never stops the server.
export function startFeedSchedule(feed: FeedName, label: string, configured: () => boolean, pull: (by: string) => Promise<unknown>): void {
  let lastStarted = Date.now();
  let running = false;
  const tick = async () => {
    if (running || !configured()) return;
    const { minutes } = await pullMinutesFor(feed).catch(() => ({ minutes: envPullMinutes(feed) }));
    if (!minutes || Date.now() - lastStarted < minutes * 60 * 1000) return;
    lastStarted = Date.now();
    running = true;
    try {
      await pull("schedule");
    } catch (error) {
      console.error(`[${label}] pull failed:`, error instanceof Error ? error.message : error);
    } finally {
      running = false;
    }
  };
  if (configured()) console.log(`[${label}] scheduled pulls on (checked every minute, timing from Settings or .env)`);
  setInterval(() => void tick(), 60 * 1000).unref();
}
