import db from "./db";
import { logSettingChange } from "./appSettings";

// The pause switch per feed (VB-811), for an emergency or a feed not trusted yet. Stock Data is
// the only side that pulls, so pausing a feed here stops that sync at once, with no restart: no
// pull from the button, the timer or a ping runs, and so nothing is written to the book from it.
// The copy and the comparisons stay as the last pull left them. Each app also has its own switch
// (STOCK_DATA_SYNC_ENABLED=false in its .env) that closes its side, if Stock Data cannot be reached.
export type PausableFeed = "crm" | "fleet_command" | "auction";

let ensured = false;
export async function ensureFeedSettingTable(): Promise<void> {
  if (ensured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS feed_setting (
      source text PRIMARY KEY,
      paused boolean NOT NULL DEFAULT false,
      changed_by text,
      changed_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  ensured = true;
}

export interface PauseState {
  paused: boolean;
  changedBy: string | null;
  changedAt: string | null;
}

export async function feedPauseState(source: PausableFeed): Promise<PauseState> {
  await ensureFeedSettingTable();
  const row = await db("feed_setting").where({ source }).first();
  return {
    paused: !!row?.paused,
    changedBy: row?.changed_by ?? null,
    changedAt: row?.changed_at ? new Date(row.changed_at).toISOString() : null,
  };
}

export async function setFeedPaused(source: PausableFeed, paused: boolean, by: string): Promise<PauseState> {
  await ensureFeedSettingTable();
  const was = await feedPauseState(source);
  await db("feed_setting")
    .insert({ source, paused, changed_by: by, changed_at: db.fn.now() })
    .onConflict("source")
    .merge(["paused", "changed_by", "changed_at"]);
  // Settings > Change log: "<feed>: sync paused" off -> on (pause) or on -> off (resume)
  if (was.paused !== paused) await logSettingChange(`${source}_paused`, was.paused, paused, by);
  return feedPauseState(source);
}

export class FeedPausedError extends Error {
  constructor(label: string) {
    super(`The ${label} feed is paused in Stock Data. Resume it on its page or in Settings to pull again.`);
  }
}

// Called first thing in every pull.
export async function assertFeedNotPaused(source: PausableFeed, label: string): Promise<void> {
  if ((await feedPauseState(source)).paused) throw new FeedPausedError(label);
}
