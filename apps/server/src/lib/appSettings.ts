import db from "./db";
import { isLiveSite } from "./site";
import { WHO_WINS_ORDERS, type WhoWins } from "./vehicleChanges";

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
  // 2026-12-15: replaced by whoWins (Book Rules "Who wins when they disagree"); kept only so a site that had it off
  // starts on the matching order (see ensureAppSettingTables)
  // 2 = a person, then the spreadsheet, then the apps: a new book is loaded from the sheet first, and with the apps above it
  // the first Auction pull replaced about 2,000 sheet values (rehearsal 2026-12-31). Michael picked 2 on 2026-12-16.
  whoWins: { key: "who_wins", default: 2 },
  // Buy Center commission lines from the CRM at the rate table's amounts (lib/bcRates.ts); off at first
  bcAutoCommission: { key: "bc_auto_commission", default: false },
  // one person in two roles on a car: 1 paid for both (added up), 2 only the larger amount
  bcSamePerson: { key: "bc_same_person", default: 1 },
  // wholesale buyer / seller commission lines from the Auction rep and Fleet Command buyer (lib/wholesaleRates.ts); off at first
  wsAutoCommission: { key: "ws_auto_commission", default: false },
  // hover explanations on labels (GPU, pack …) for everyone; Tech Support always sees them
  helpTipsEveryone: { key: "help_tips_everyone", default: false },
  // minutes between automatic pulls per feed; 0 = off. No row = the server's .env / 10 minutes.
  crmPullMinutes: { key: "crm_pull_minutes", default: -1 },
  auctionPullMinutes: { key: "auction_pull_minutes", default: -1 },
  fleetCommandPullMinutes: { key: "fleet_command_pull_minutes", default: -1 },
  // payroll package (2026-12-04): Darren's open questions on Payroll, each answered the practical way for now and
  // switchable here (Settings > Book Rules (Payroll); lib/payroll/settings.ts reads them at the time a run is built).
  // a payday on a Saturday or Sunday: 0 = paid the Monday after (default), 1 = paid the Friday before
  payWeekendRule: { key: "pay_weekend_rule", default: 0 },
  // a payday on a US bank holiday moves the same way as a weekend one (off by default: holidays are not moved)
  payHolidaysMove: { key: "pay_holidays_move", default: false },
  // a negative buyer commission (a car that lost money) comes off the buyer's pay, as in Darren's code (default on);
  // off = shown at $0 and listed apart, left unpaid until this is turned back on
  payNegativeBuyerComm: { key: "pay_negative_buyer_comm", default: true },
  // a car with RETAIL GROSS pays its buyer / seller commission in the Retail lane (gate: funded), not Wholesale
  payRetailLane: { key: "pay_retail_lane", default: true },
  // with no funded date typed on a retail car, its SALE PAID DATE counts as funded (Darren's code does this)
  payRetailSalePaidFunded: { key: "pay_retail_sale_paid_funded", default: true },
  // the seller's wholesale commission on a Buy Center car waits for delivered + the dealer paid (as on a wholesale car),
  // not just for us paying for the car; off = as before (Michael 2026-12-16: "make this a setting")
  payBcSellerWaits: { key: "pay_bc_seller_waits", default: false },
  // a car page's Commissions card shows how each line was worked out (Michael 2026-12-16: "make the formula visible for
  // now, maybe with a hide setting"); on at first
  showCommissionHow: { key: "show_commission_how", default: true },
  // the Vehicles page card "N cars in Fleet Command waiting for purchase details" (Michael 2026-12-16: hide it for
  // the demo); shown at first, as before
  showFcWaiting: { key: "show_fc_waiting", default: true },
  // dashboard-d2d package (2026-12-04): how the book reads what Darren has not settled yet (shown on Settings >
  // Connections > "How the book decides", routes/decision-settings.route.ts)
  // the four AUCTION_ tabs are the D2D deals' own transport and PDI: IN / OUT lines stand in for a blank IN / OUT TRANS,
  // PDI and kicked-transport lines come off the deal's gross (lib/d2dExtras.ts, lib/d2dBook.ts)
  d2dAuctionCostsAgainstGross: { key: "d2d_auction_costs_against_gross", default: true },
  // a D2D deal's blank TRANS PROFIT worked as CHARGED - IN - OUT, and a blank commission on one side as 10% of its fee
  // when that side has a rep; typed values are never replaced, and worked ones are marked on the page (lib/d2dBook.ts)
  d2dFillBlanks: { key: "d2d_fill_blanks", default: true },
  // a D2D unwind: off = Darren's 17 Sept rule, only the BB leg is held out of the figures; on = the original too
  d2dUnwindBothHalves: { key: "d2d_unwind_both_halves", default: false },
  // titles-dealers-reps package (2026-12-04). Labels and help for each are in lib/decisions.ts (Settings > Book Rules).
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
  // a car the CRM adds goes on the CRM page's "check channel" list for a person to confirm (off = it keeps the channel
  // the settings give it and is not listed; the list is hidden while off). Michael 2026-12-15: set it once, not per car.
  crmChannelCheck: { key: "crm_channel_check", default: false },
  // where a CRM-added car's driveway answer comes from: 1 the CRM buyer's answer, 2 the Auction's Driveway Vehicles location,
  // 3 either (CRM first); the DRIVEWAY register when neither says (Michael 2026-12-15, default as it was)
  drivewaySource: { key: "driveway_source", default: 1 },
  // an inbound transport from Fleet Command means the car was brought in, so it is not a driveway car
  drivewayFcInbound: { key: "driveway_fc_inbound", default: false },
  // the auction fee paid is counted in a car's total cost
  auctionFeeInCost: { key: "auction_fee_in_cost", default: true },
  // RETAIL PDI lines with no paid date count as unpaid (off = "paid date not on the sheet", not counted)
  retailPdiNoPaidDateUnpaid: { key: "retail_pdi_no_paid_date_unpaid", default: false },
  // a car delivered with no date (DELIVERED upload) passes the pay-run delivery gate (off = it waits for a date)
  datelessDeliveryPays: { key: "dateless_delivery_pays", default: false },
  // People directory (2026-12-09): every spelling linked to a person on People counts as that person in every total
  // (lib/nameDirectory.ts); off = each spelling on its own, as before
  peopleDirectoryCounts: { key: "people_directory_counts", default: true },
  // what "BC fleet" means (asked Darren 2026-12-09): 1 = a car bought from a fleet account (Book setup), 2 = our
  // standard car inventory, so a car the CRM adds (not on the DRIVEWAY register) comes in as BC fleet (lib/crmAutoAdd.ts)
  fleetMeaning: { key: "fleet_meaning", default: 1 },
  // the CRM's "Paid the seller now" (a buyer paid on the spot: company card, check, wire…): off = shown on Seller Payments for accounts
  // payable to confirm; on = it sets the date we paid for the car (a hand edit still wins; lib/crmFeed.ts)
  crmSellerPaidSetsPaid: { key: "crm_seller_paid_sets_paid", default: false },
  // 16 Dec review meeting (VB-906): a car is only set to Purchased in the CRM once the money has gone out, so on = the
  // CRM purchase date is the date we paid for the car (a hand edit, QuickBooks or the sheet still win; lib/crmFeed.ts)
  crmPurchasedMeansPaid: { key: "crm_purchased_means_paid", default: true },
  // 16 Dec review meeting (VB-906): the Auction's PO comes first for the sale price, date, buy fee and sold to, above a
  // person's edit and the sheet (lib/vehicleChanges.ts PO_FIRST); only an override stays. Off = Who wins decides. Off at
  // first and only for cars sold from the day it is turned on (poWinsSince): turned on for the whole book on 17 Dec it
  // replaced 1,425 values on 935 cars, many of them cars kicked and sold again, where the PO is not the sale that stood.
  poWins: { key: "po_wins", default: false },
  // QuickBooks (read-only, lib/quickbooks/payments.ts): write the payment dates it finds into the book (off at first:
  // the QuickBooks page still shows what it would do), minutes between pulls (0 = off) and how many days back to read
  qbWriteDates: { key: "qb_write_dates", default: false },
  qbPullMinutes: { key: "qb_pull_minutes", default: 30 },
  qbLookbackDays: { key: "qb_lookback_days", default: 90 },
  // Settings > Access (lib/accessLocks.ts): only Tech Support has the page, whatever a group or person is ticked for
  testingTechOnly: { key: "tech_only_testing", default: true },
  proposalsTechOnly: { key: "tech_only_proposals", default: true },
  quickbooksTechOnly: { key: "tech_only_quickbooks", default: true },
  // the Testing tab on this server, for anyone at all: starts off on the live site, on everywhere else
  testingTab: { key: "testing_tab", default: !isLiveSite() },
  // "Forgot your password?" on the sign-in page (lib/passwordReset.ts)
  forgotPassword: { key: "forgot_password", default: true },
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
  // a site that had "The apps win over the spreadsheet" off starts on the matching order (a person, the sheet, the app)
  await db.raw(`
    INSERT INTO app_setting (key, value, changed_by)
    SELECT 'who_wins', '2'::jsonb, 'from "The apps win over the spreadsheet" (off)'
     WHERE EXISTS (SELECT 1 FROM app_setting WHERE key = 'apps_beat_sheet' AND value = 'false'::jsonb)
    ON CONFLICT (key) DO NOTHING
  `);
  ensured = true;
}

/** Book Rules "The Auction's PO": the day it was turned on (YYYY-MM-DD), or null while it is off. Only cars sold
 *  (PO dated) on or after that day follow it. */
export async function poWinsSince(): Promise<string | null> {
  if (!(await getSetting("poWins"))) return null;
  try {
    const row = await db("app_setting").where({ key: SETTINGS.poWins.key }).first(db.raw("to_char(changed_at, 'YYYY-MM-DD') as day"));
    return row?.day ?? null;
  } catch {
    return null;
  }
}

/** Settings > Book Rules "Who wins when they disagree" (lib/vehicleChanges.ts WHO_WINS_ORDERS). */
export async function whoWinsOrder(): Promise<WhoWins> {
  return WHO_WINS_ORDERS[Number(await getSetting("whoWins"))] ?? WHO_WINS_ORDERS[2];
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

// A switch kept in its own table rather than app_setting (the CRM's "Add new purchases", each feed's pause) still
// writes its change here, so Settings > Change log lists it with the others (2026-12-11).
export async function logSettingChange(key: string, oldValue: unknown, newValue: unknown, by: string | null) {
  await ensureAppSettingTables();
  await db("app_setting_change").insert({
    key,
    old_value: oldValue === undefined ? null : JSON.stringify(oldValue),
    new_value: newValue === undefined ? null : JSON.stringify(newValue),
    changed_by: by,
  });
}

export async function settingChanges(limit = 50) {
  await ensureAppSettingTables();
  return db("app_setting_change").orderBy("changed_at", "desc").limit(limit);
}
