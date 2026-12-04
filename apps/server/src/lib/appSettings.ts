import db from "./db";

// Stock Data's own settings (the Settings page, full admin only). One row per setting; a setting
// nobody has changed has no row and uses its default here. Changes are kept in app_setting_change.

export interface SettingDef {
  key: string;
  default: boolean | number;
}

export const SETTINGS = {
  // write Fleet Command's recon and transport costs into the book (lib/fleetCommandCosts.ts)
  fcCostLines: { key: "fc_cost_lines", default: true },
  // write the Auction's D2D (dealer to dealer) sales into the D2D book (lib/auctionD2d.ts)
  auctionD2d: { key: "auction_d2d", default: true },
  // when an app (CRM, Fleet Command, Auction) and the spreadsheet upload disagree, the app wins (lib/vehicleChanges.ts).
  // Off = the old rule, where the sheet won: kept as a switch for the move off the spreadsheet, so it can be put
  // back at once without a release if something surprising shows up.
  appsBeatSheet: { key: "apps_beat_sheet", default: true },
  // hover explanations on labels (GPU, pack …) for everyone; Tech Support always sees them
  helpTipsEveryone: { key: "help_tips_everyone", default: false },
  // minutes between automatic pulls per feed; 0 = off. No row = the server's .env / 15 minutes.
  crmPullMinutes: { key: "crm_pull_minutes", default: -1 },
  auctionPullMinutes: { key: "auction_pull_minutes", default: -1 },
  fleetCommandPullMinutes: { key: "fleet_command_pull_minutes", default: -1 },
  // titles-dealers-reps package (2026-12-04). Labels and help for each are in lib/decisions.ts (Settings > Decisions).
  // which cars count as "open": 1 = not sold-and-delivered AND the dealer hasn't paid; 2 = not sold-and-delivered;
  // 3 = the dealer hasn't paid
  openCarDefinition: { key: "open_car_definition", default: 1 },
  // a rep's "at cost" on their own page includes pack (off = without pack, Darren's 7 Sept rule)
  repAtCostWithPack: { key: "rep_at_cost_with_pack", default: false },
  // the title role (Titles without "See money") sees sale prices and money at stake on Titles
  titleRoleSeesMoney: { key: "title_role_sees_money", default: false },
  // dealer names that are the same once spaces, punctuation and case are ignored count as one dealer
  dealerNameAutoMerge: { key: "dealer_name_auto_merge", default: true },
  // cars the CRM feed adds get a channel worked out (BC driveway when the driveway register has the VIN)
  crmAutoChannel: { key: "crm_auto_channel", default: true },
  // the auction fee paid is counted in a car's total cost
  auctionFeeInCost: { key: "auction_fee_in_cost", default: true },
  // RETAIL PDI lines with no paid date count as unpaid (off = "paid date not on the sheet", not counted)
  retailPdiNoPaidDateUnpaid: { key: "retail_pdi_no_paid_date_unpaid", default: false },
  // a car delivered with no date (DELIVERED upload) passes the pay-run delivery gate (off = it waits for a date)
  datelessDeliveryPays: { key: "dateless_delivery_pays", default: false },
} satisfies Record<string, SettingDef>;

export type SettingName = keyof typeof SETTINGS;

let ensured = false;
export async function ensureAppSettingTables() {
  if (ensured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS app_setting (
      key text PRIMARY KEY,
      value jsonb NOT NULL,
      changed_by text,
      changed_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS app_setting_change (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      key text NOT NULL,
      old_value jsonb,
      new_value jsonb,
      changed_by text,
      changed_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  ensured = true;
}

// Cached for a short while: the pull timers read these every minute.
let cache: { at: number; values: Map<string, unknown> } | null = null;
const CACHE_MS = 15000;

async function allValues(): Promise<Map<string, unknown>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.values;
  await ensureAppSettingTables();
  const rows = await db("app_setting").select("key", "value");
  cache = { at: Date.now(), values: new Map(rows.map((r) => [r.key, r.value])) };
  return cache.values;
}

export async function getSetting<N extends SettingName>(name: N): Promise<(typeof SETTINGS)[N]["default"]> {
  const def = SETTINGS[name];
  try {
    const v = (await allValues()).get(def.key);
    return (v === undefined || v === null ? def.default : v) as (typeof SETTINGS)[N]["default"];
  } catch {
    return def.default;
  }
}

export async function setSetting(name: SettingName, value: boolean | number, by: string | null) {
  const def = SETTINGS[name];
  await ensureAppSettingTables();
  await db.transaction(async (trx) => {
    const old = await trx("app_setting").where({ key: def.key }).first();
    await trx("app_setting")
      .insert({ key: def.key, value: JSON.stringify(value), changed_by: by, changed_at: trx.fn.now() })
      .onConflict("key")
      .merge();
    await trx("app_setting_change").insert({ key: def.key, old_value: old ? JSON.stringify(old.value) : null, new_value: JSON.stringify(value), changed_by: by });
  });
  cache = null;
}

export async function clearSetting(name: SettingName, by: string | null) {
  const def = SETTINGS[name];
  await ensureAppSettingTables();
  const old = await db("app_setting").where({ key: def.key }).first();
  if (!old) return;
  await db("app_setting").where({ key: def.key }).del();
  await db("app_setting_change").insert({ key: def.key, old_value: JSON.stringify(old.value), new_value: null, changed_by: by });
  cache = null;
}

export async function settingChanges(limit = 50) {
  await ensureAppSettingTables();
  return db("app_setting_change").orderBy("changed_at", "desc").limit(limit);
}
