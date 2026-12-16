import { Router } from "express";
import { z } from "zod";
import db from "../lib/db";
import { clearSetting, getSetting, setSetting, settingChanges, whoWinsOrder, type SettingName } from "../lib/appSettings";
import { appsBeatSheet as appsAboveSheet } from "../lib/vehicleChanges";
import { envPullMinutes, pullMinutesFor, type FeedName } from "../lib/pullMinutes";
import { feedPauseState, setFeedPaused } from "../lib/feedPause";
import { buyCenterFromList, crmAutoAddState, setBuyCenterFrom, setCrmAutoAdd } from "../lib/crmAutoAdd";
import { crmConfig } from "../lib/crmFeed";
import { auctionConfig } from "../lib/auctionFeed";
import { fleetCommandConfig } from "../lib/fleetCommandFeed";
import { costLineSummary, ensureCostSetAsideTable } from "../lib/fleetCommandCosts";
import { ensureD2dAuctionColumns } from "../lib/auctionD2d";
import { ensureFleetCommandTables } from "../lib/schema";
import bookConfigRouter from "./book-config.route";
import payrollSettingsRouter from "./payroll-settings.route";
import { diffFields, noteChange } from "../lib/activityLog";
import { BC_KINDS, BC_ROLES, bcRates, setBcOverride, setBcRates } from "../lib/bcRates";
import { setPersonBcCommission } from "../lib/people";
import { setWsRates, wsRatesView } from "../lib/wholesaleRates";
import { DECISION_GROUPS, decisionsNow, findDecision, setDecision } from "../lib/decisions";

// Settings (full admin, the mount gate in app.ts): everything about how Stock Data gets its data, in one
// place. Each feed's page still has its own pause button and pull button; these are the same switches.
const router = Router();

// Settings > Book setup: channels, markets, pack, the upload's channel rules, fleet accounts (lib/bookConfig.ts)
router.use("/book", bookConfigRouter);
// the next paydays, shown under Payroll on Settings > Book Rules (routes/payroll-settings.route.ts)
router.use("/payroll", payrollSettingsRouter);

// Settings > Book setup > Buy Center commission: the rate table (lib/bcRates.ts)
router.get("/bc-rates", async (_req, res) => {
  try {
    return res.json({ success: true, data: await bcRates() });
  } catch (error) {
    console.error("Failed to load the Buy Center rates", error);
    return res.status(500).json({ success: false, message: "Failed to load the Buy Center commission amounts" });
  }
});
// Settings > Book setup > Wholesale commission (lib/wholesaleRates.ts)
router.get("/ws-rates", async (_req, res) => {
  try {
    return res.json({ success: true, data: await wsRatesView() });
  } catch (error) {
    console.error("Failed to load the wholesale rates", error);
    return res.status(500).json({ success: false, message: "Failed to load the wholesale commission amounts" });
  }
});
router.put("/ws-rates", async (req, res) => {
  const body = z.object({ sellerFlat: z.number().optional(), buyerPercent: z.number().optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Send the seller's amount and the buyer's percent" });
  try {
    const changed = await setWsRates(body.data, req.user?.email ?? "tech support");
    return res.json({ success: true, data: { changed, ...(await wsRatesView()) } });
  } catch (error) {
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : "Could not save" });
  }
});

// "Mark these as not paid": the people the book never paid (bcRates().suggestNotPaid), unticked on People at once
router.post("/bc-rates/not-paid", async (req, res) => {
  const body = z.object({ personIds: z.array(z.string().uuid()).min(1).max(200) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Pick the people" });
  try {
    const changed = await setPersonBcCommission(body.data.personIds, false, req.user?.email ?? "tech support", "from Settings > Book setup > Buy Center commission: the book never paid them");
    return res.json({ success: true, data: { changed, ...(await bcRates()) } });
  } catch (error) {
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : "Could not save" });
  }
});
router.put("/bc-rates", async (req, res) => {
  const body = z
    .object({
      rates: z.array(z.object({ role: z.enum(BC_ROLES), kind: z.enum(BC_KINDS), amount: z.number() })).max(50),
      override: z.string().trim().max(120).nullish(),
    })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Send each role, kind and amount" });
  try {
    const by = req.user?.email ?? "tech support";
    let changed = await setBcRates(body.data.rates, by);
    if (body.data.override !== undefined && (await setBcOverride(body.data.override ?? null, by))) changed += 1;
    return res.json({ success: true, data: { changed, ...(await bcRates()) } });
  } catch (error) {
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : "Could not save" });
  }
});

const FEEDS: { feed: FeedName; label: string; page: string; configured: () => boolean; minutesSetting: SettingName }[] = [
  { feed: "crm", label: "CRM", page: "/crm-feed", configured: () => !!crmConfig(), minutesSetting: "crmPullMinutes" },
  { feed: "fleet_command", label: "Fleet Command", page: "/fleet-command", configured: () => !!fleetCommandConfig(), minutesSetting: "fleetCommandPullMinutes" },
  { feed: "auction", label: "Auction", page: "/auction-feed", configured: () => !!auctionConfig(), minutesSetting: "auctionPullMinutes" },
];

router.get("/", async (_req, res) => {
  try {
    await ensureFleetCommandTables();
    await ensureD2dAuctionColumns();
    const feeds = await Promise.all(
      FEEDS.map(async (f) => {
        const [timing, pause] = await Promise.all([pullMinutesFor(f.feed), feedPauseState(f.feed)]);
        return { feed: f.feed, label: f.label, page: f.page, configured: f.configured(), minutes: timing.minutes, minutesFrom: timing.from, serverMinutes: envPullMinutes(f.feed), pause };
      }),
    );
    await ensureCostSetAsideTable();
    const [fcCostLines, auctionD2d, helpTipsEveryone, appsBeatSheet, setAside, crmAutoAdd, costs, d2d, changes, buyCenterFrom] = await Promise.all([
      getSetting("fcCostLines"),
      getSetting("auctionD2d"),
      getSetting("helpTipsEveryone"),
      whoWinsOrder().then(appsAboveSheet), // Book Rules "Who wins" (2026-12-15); the old switch is no longer shown
      db("vehicle_cost_line_set_aside").first(db.raw("count(*)::int as lines"), db.raw("count(distinct vehicle_id)::int as cars"), db.raw("coalesce(sum(amount),0)::float as total")),
      crmAutoAddState(),
      costLineSummary(),
      db("d2d_deal").first(
        db.raw("count(*) filter (where cardinality(auction_fields) > 0)::int as from_auction"),
        db.raw("count(*) filter (where cardinality(auction_fields) > 0 and sale_fee is null)::int as missing_fee"),
      ),
      settingChanges(30),
      buyCenterFromList(),
    ]);
    // a Book setup row's snapshot (what was there before) stays on the server; the page only needs to know Restore is possible
    const log = changes.map(({ snapshot, ...c }: { snapshot?: unknown }) => ({ ...c, can_restore: !!snapshot }));
    // titles-dealers-reps package (2026-12-04): Settings > Book Rules
    const decisions = await decisionsNow();
    return res.json({ success: true, data: { feeds, fcCostLines, auctionD2d, helpTipsEveryone, appsBeatSheet, setAside, crmAutoAdd, buyCenterFrom, costs, d2d, changes: log, decisions, decisionGroups: DECISION_GROUPS } });
  } catch (error) {
    console.error("Failed to load settings", error);
    return res.status(500).json({ success: false, message: "Failed to load settings" });
  }
});

const body = z.discriminatedUnion("setting", [
  z.object({ setting: z.literal("pullMinutes"), feed: z.enum(["crm", "fleet_command", "auction"]), minutes: z.number().int().min(0).max(1440).nullable() }),
  z.object({ setting: z.literal("paused"), feed: z.enum(["crm", "fleet_command", "auction"]), paused: z.boolean() }),
  z.object({ setting: z.literal("fcCostLines"), enabled: z.boolean() }),
  z.object({ setting: z.literal("auctionD2d"), enabled: z.boolean() }),
  z.object({ setting: z.literal("helpTipsEveryone"), enabled: z.boolean() }),
  z.object({ setting: z.literal("appsBeatSheet"), enabled: z.boolean() }),
  z.object({ setting: z.literal("crmAutoAdd"), enabled: z.boolean(), fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish() }),
  // the book's "Bought from" name for one CRM buy center (lib/crmAutoAdd.ts)
  z.object({ setting: z.literal("buyCenterFrom"), crmName: z.string().min(1).max(200), bookName: z.string().trim().min(1).max(100) }),
  // titles-dealers-reps package (2026-12-04): one of Settings > Book Rules (lib/decisions.ts)
  z.object({ setting: z.literal("decision"), name: z.string(), value: z.union([z.boolean(), z.number().int()]) }),
]);

type SettingBody = z.infer<typeof body>;
const feedLabel = (f: string) => FEEDS.find((x) => x.feed === f)?.label ?? f;
const settingKey = (b: SettingBody) =>
  "feed" in b ? `${b.setting}:${b.feed}` : b.setting === "decision" ? `decision:${b.name}` : b.setting === "buyCenterFrom" ? `buyCenterFrom:${b.crmName}` : b.setting;
const SETTING_LABEL = (b: SettingBody): string => {
  switch (b.setting) {
    case "pullMinutes": return `${feedLabel(b.feed)}: minutes between pulls`;
    case "paused": return `${feedLabel(b.feed)}: sync paused`;
    case "fcCostLines": return "Fleet Command costs into the book";
    case "auctionD2d": return "D2D sales from the Auction";
    case "helpTipsEveryone": return "Explanations on labels for everyone";
    case "appsBeatSheet": return "The apps win over the spreadsheet";
    case "crmAutoAdd": return "Add new purchases from the CRM";
    case "buyCenterFrom": return `Bought from for CRM buy center ${b.crmName}`;
    case "decision": { const d = findDecision(b.name); return d ? `${d.group}: ${d.label}` : b.name; }
  }
};
// The setting as it stands, in the words the Settings page uses, for the change log's before / after.
async function settingNow(b: SettingBody): Promise<Record<string, unknown>> {
  switch (b.setting) {
    case "pullMinutes": {
      const t = await pullMinutesFor(b.feed);
      return { minutes: t.minutes, from: t.from };
    }
    case "paused":
      return { paused: (await feedPauseState(b.feed)).paused };
    case "fcCostLines":
    case "auctionD2d":
    case "helpTipsEveryone":
    case "appsBeatSheet":
      return { enabled: await getSetting(b.setting) };
    case "crmAutoAdd": {
      const s = await crmAutoAddState();
      return { enabled: s.enabled, from_date: s.fromDate ?? null };
    }
    case "buyCenterFrom":
      return { book_name: (await buyCenterFromList()).find((x) => x.crmName === b.crmName)?.bookName ?? null };
    case "decision": {
      const d = findDecision(b.name);
      if (!d) return {};
      const v = await getSetting(d.name);
      return { choice: d.choices.find((c) => c.value === v)?.label ?? String(v) };
    }
  }
}

router.put("/", async (req, res) => {
  const parsed = body.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.message });
  const by = req.user?.email ?? "full_admin";
  const b = parsed.data;
  if (b.setting === "decision") {
    const d = findDecision(b.name);
    if (!d || !d.choices.some((c) => c.value === b.value)) return res.status(400).json({ success: false, message: "Not one of the choices" });
  }
  try {
    const before = await settingNow(b);
    switch (b.setting) {
      case "pullMinutes": {
        const name = FEEDS.find((f) => f.feed === b.feed)!.minutesSetting;
        // null = back to the server's own value; otherwise 0 (off) or at least 5 minutes
        if (b.minutes === null) await clearSetting(name, by);
        else await setSetting(name, b.minutes === 0 ? 0 : Math.max(5, b.minutes), by);
        break;
      }
      case "paused":
        await setFeedPaused(b.feed, b.paused, by);
        break;
      case "fcCostLines":
      case "auctionD2d":
      case "helpTipsEveryone":
      case "appsBeatSheet":
        await setSetting(b.setting, b.enabled, by);
        break;
      case "crmAutoAdd":
        await setCrmAutoAdd(b.enabled, by, b.fromDate ?? null);
        break;
      case "buyCenterFrom":
        await setBuyCenterFrom(b.crmName, b.bookName, by);
        break;
      case "decision":
        await setDecision(b.name, b.value, by);
        break;
    }
    // Activity > Change log: the setting before and after
    const after = await settingNow(b);
    noteChange(req, { recordType: "setting", recordId: settingKey(b), recordLabel: SETTING_LABEL(b), changes: diffFields(before, after) });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to save setting", error);
    return res.status(500).json({ success: false, message: "Failed to save the setting" });
  }
});

export default router;
