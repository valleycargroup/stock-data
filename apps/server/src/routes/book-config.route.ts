import { Router, type Request, type Response } from "express";
import { z } from "zod";
import db from "../lib/db";
import { BC_KINDS, BookConfigError, COLORS, COUNTS_AS, MATCH_TYPES, SECTIONS, channelById, ensureBookConfigTables, loadBookConfig, type BookConfig, type Section } from "../lib/bookConfig";
import { GuardRefused, SECTION_WORD, loadChange, newId, planReset, planRestore, runPlan, type Plan } from "../lib/bookConfigChanges";

// Settings > Book setup (Tech Support only: mounted under /api/settings, see app.ts).
//
// Every change goes through lib/bookConfigChanges.ts: the setup after the change is built in memory, its effect
// on the cars in the book is worked out, and a change that affects any car is refused (409, with the impact)
// unless the body also carries `confirm` (the word shown: the channel / market name, or the section's name) and
// a `reason` (5+ characters). Every save is logged in app_setting_change with the reason, the impact and what
// was there before, and can be put back from the change log (POST /restore/:changeId, guarded the same way).
//
//   POST /preview  { action, id?, body? } -> { impact: {cars, owed, lines}, guarded, word }, nothing saved.
//   action: channel_add | channel_update | channel_delete | channel_order | market_add | market_update |
//           market_delete | market_order | pack | rules | fleet | apps | reset | restore
const router = Router();

const by = (req: Request) => (req as { user?: { email?: string } }).user?.email ?? "tech_support";
const fail = (res: Response, error: unknown, what: string) => {
  if (error instanceof GuardRefused) return res.status(409).json({ success: false, message: error.message, data: { impact: error.impact, word: error.word, guarded: true } });
  if (error instanceof BookConfigError) return res.status(400).json({ success: false, message: error.message });
  console.error(`Failed to ${what}`, error);
  return res.status(500).json({ success: false, message: `Could not ${what}` });
};
const bad = (message: string) => new BookConfigError(message);

// What the page shows: the whole setup, and how many cars each channel / market covers today.
router.get("/", async (_req, res) => {
  try {
    const cfg = await loadBookConfig();
    const [channelRows, locationRows] = await Promise.all([
      db("vehicle").select("channel").count({ n: "*" }).groupBy("channel"),
      db("vehicle").select("location").count({ n: "*" }).groupBy("location"),
    ]);
    const channelCars: Record<string, number> = {};
    const unknownChannels: { name: string; cars: number }[] = [];
    for (const r of channelRows as { channel: string | null; n: string }[]) {
      if (r.channel === null) continue;
      channelCars[r.channel] = Number(r.n);
      if (!cfg.channels.some((c) => c.name === r.channel)) unknownChannels.push({ name: r.channel, cars: Number(r.n) });
    }
    const locations = (locationRows as { location: string | null; n: string }[]).map((r) => ({ location: r.location, cars: Number(r.n) })).sort((a, b) => b.cars - a.cars);
    return res.json({ success: true, data: { config: cfg, channelCars, unknownChannels, locations } });
  } catch (error) {
    return fail(res, error, "load the book setup");
  }
});

// ---------------------------------------------------------------- what each change does to the setup

const channelBody = z.object({
  name: z.string().trim().min(1).max(40),
  counts_as: z.enum(COUNTS_AS),
  bc_kind: z.enum(BC_KINDS).nullable(),
  color: z.enum(COLORS),
  active: z.boolean(),
});
const orderBody = z.object({ ids: z.array(z.string().uuid()).min(1) });
const marketBody = z.object({
  name: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9 .,&'()/-]+$/).transform((s) => s.toUpperCase()),
  label: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9 .,&'()/-]+$/),
  spellings: z.array(z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9 .,&'()/-]+$/).transform((s) => s.toUpperCase())).max(50).default([]),
  state: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .refine((s) => s === "" || /^[A-Z]{2}$/.test(s), "two letters")
    .nullable()
    .transform((s) => (s ? s : null)),
  active: z.boolean(),
});
const amount = z.number().min(0).max(100000);
const packBody = z.object({
  packOther: amount,
  cells: z.array(z.object({ channel_id: z.string().uuid(), market_id: z.string().uuid().nullable(), amount })),
});
const rulesBody = z.object({
  uploadDefaultId: z.string().uuid(),
  rules: z.array(
    z.object({
      column_name: z.string().trim().min(1).max(60).transform((s) => s.toUpperCase()),
      match: z.enum(MATCH_TYPES),
      value: z.string().trim().max(120).nullable(),
      channel_id: z.string().uuid(),
    }),
  ),
});
const words = z.array(z.string().trim().min(1).max(80).transform((s) => s.toUpperCase())).max(50);
const fleetBody = z.object({ accounts: z.array(z.object({ name: z.string().trim().min(1).max(80).transform((s) => s.toUpperCase()), spellings: words, loose: words })) });
const appsBody = z.object({ crmChannelId: z.string().uuid(), buybackChannelId: z.string().uuid() });

function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown, message: string): T {
  const p = schema.safeParse(body);
  if (!p.success) throw bad(message);
  return p.data;
}
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

async function buildPlan(cfg: BookConfig, action: string, id: string | undefined, body: unknown): Promise<Plan> {
  const after = clone(cfg);
  switch (action) {
    case "channel_add": {
      const b = parse(channelBody, body, "Check the channel's boxes.");
      const max = Math.max(0, ...cfg.channels.map((c) => c.sort_order));
      after.channels.push({ id: newId(), seed_key: null, ...b, bc_kind: b.counts_as === "buy_center" ? b.bc_kind : null, sort_order: max + 1 });
      return { section: "channels", after, word: b.name };
    }
    case "channel_update": {
      const b = parse(channelBody, body, "Check the channel's boxes.");
      const c = after.channels.find((x) => x.id === id);
      if (!c) throw bad("That channel is gone. Reload the page.");
      const word = c.name;
      Object.assign(c, b, { bc_kind: b.counts_as === "buy_center" ? b.bc_kind : null });
      if (b.counts_as === "buy_center" && !b.bc_kind) throw bad("A Buy Center channel needs its Buy Center column: regular, fleet or driveway.");
      return { section: "channels", after, word };
    }
    case "channel_delete": {
      const c = channelById(cfg, String(id));
      if (!c) throw bad("That channel is gone. Reload the page.");
      after.channels = after.channels.filter((x) => x.id !== c.id);
      return { section: "channels", after, word: c.name };
    }
    case "channel_order": {
      const b = parse(orderBody, body, "Bad order");
      b.ids.forEach((cid, i) => {
        const c = after.channels.find((x) => x.id === cid);
        if (c) c.sort_order = i + 1;
      });
      return { section: "channels", after, word: SECTION_WORD.channels };
    }
    case "market_add": {
      const b = parse(marketBody, body, "Check the market's boxes (state is two letters or blank).");
      const max = Math.max(0, ...cfg.markets.map((m) => m.sort_order));
      after.markets.push({ id: newId(), seed_key: null, ...b, spellings: [...new Set(b.spellings.filter((s) => s !== b.name))], sort_order: max + 1 });
      return { section: "markets", after, word: b.name };
    }
    case "market_update": {
      const b = parse(marketBody, body, "Check the market's boxes (state is two letters or blank).");
      const m = after.markets.find((x) => x.id === id);
      if (!m) throw bad("That market is gone. Reload the page.");
      const word = m.name;
      Object.assign(m, b, { spellings: [...new Set(b.spellings.filter((s) => s !== b.name))] });
      return { section: "markets", after, word };
    }
    case "market_delete": {
      const m = cfg.markets.find((x) => x.id === id);
      if (!m) throw bad("That market is gone. Reload the page.");
      after.markets = after.markets.filter((x) => x.id !== m.id);
      after.pack = after.pack.filter((p) => p.market_id !== m.id);
      return { section: "markets", after, word: m.name };
    }
    case "market_order": {
      const b = parse(orderBody, body, "Bad order");
      b.ids.forEach((mid, i) => {
        const m = after.markets.find((x) => x.id === mid);
        if (m) m.sort_order = i + 1;
      });
      after.markets.sort((x, y) => x.sort_order - y.sort_order);
      return { section: "markets", after, word: SECTION_WORD.markets };
    }
    case "pack": {
      const b = parse(packBody, body, "Pack amounts are dollars, 0 or more.");
      after.pack = b.cells;
      after.packOther = b.packOther;
      return { section: "pack", after, word: SECTION_WORD.pack };
    }
    case "rules": {
      const b = parse(rulesBody, body, "Each rule needs a column, how it matches and a channel.");
      after.rules = b.rules.map((r, i) => ({
        id: newId(),
        sort_order: i + 1,
        column_name: r.column_name,
        match: r.match,
        value: r.match === "fleet_account" ? null : r.value ? r.value.toUpperCase() : r.value,
        channel_id: r.channel_id,
      }));
      after.uploadDefaultId = b.uploadDefaultId;
      return { section: "rules", after, word: SECTION_WORD.rules };
    }
    case "fleet": {
      const b = parse(fleetBody, body, "Each fleet account needs a name.");
      after.fleetAccounts = b.accounts.map((a, i) => ({ id: newId(), name: a.name, spellings: [...new Set(a.spellings.filter((s) => s !== a.name))], loose: [...new Set(a.loose)], sort_order: i + 1 }));
      return { section: "fleet", after, word: SECTION_WORD.fleet };
    }
    case "apps": {
      const b = parse(appsBody, body, "Pick a channel for each.");
      after.crmChannelId = b.crmChannelId;
      after.buybackChannelId = b.buybackChannelId;
      return { section: "apps", after, word: SECTION_WORD.apps, always: b.crmChannelId !== cfg.crmChannelId || b.buybackChannelId !== cfg.buybackChannelId };
    }
    case "reset": {
      if (!SECTIONS.includes(id as Section)) throw bad("No such section");
      return planReset(cfg, id as Section);
    }
    case "restore": {
      const row = await loadChange(String(id));
      if (!row) throw bad("That change log row is gone.");
      return planRestore(cfg, row);
    }
    default:
      throw bad("Unknown change");
  }
}

// One handler for every change: build it, then preview it or (guarded) save it.
const change = (action: string, what: string, opts: { id?: (req: Request) => string | undefined; preview?: boolean } = {}) => async (req: Request, res: Response) => {
  try {
    await ensureBookConfigTables();
    const cfg = await loadBookConfig();
    const body = req.body ?? {};
    const plan = await buildPlan(cfg, action, opts.id ? opts.id(req) : undefined, body);
    const r = await runPlan(cfg, plan, { preview: opts.preview, confirm: body.confirm, reason: body.reason, by: by(req) });
    return res.json({ success: true, data: { impact: r.impact, guarded: r.guarded, word: r.word, saved: r.saved } });
  } catch (error) {
    return fail(res, error, what);
  }
};

router.post("/preview", async (req, res) => {
  const p = z.object({ action: z.string(), id: z.string().optional(), body: z.unknown().optional() }).safeParse(req.body);
  if (!p.success) return res.status(400).json({ success: false, message: "Say which change to preview." });
  try {
    await ensureBookConfigTables();
    const cfg = await loadBookConfig();
    const plan = await buildPlan(cfg, p.data.action, p.data.id, p.data.body ?? {});
    const r = await runPlan(cfg, plan, { preview: true, by: by(req) });
    return res.json({ success: true, data: { impact: r.impact, guarded: r.guarded, word: r.word } });
  } catch (error) {
    return fail(res, error, "work out what that change does");
  }
});

const idParam = (req: Request) => req.params.id;
router.post("/channels/order", change("channel_order", "save the order"));
router.post("/channels", change("channel_add", "add the channel"));
router.put("/channels/:id", change("channel_update", "save the channel", { id: idParam }));
router.delete("/channels/:id", change("channel_delete", "delete the channel", { id: idParam }));
router.post("/markets/order", change("market_order", "save the order"));
router.post("/markets", change("market_add", "add the market"));
router.put("/markets/:id", change("market_update", "save the market", { id: idParam }));
router.delete("/markets/:id", change("market_delete", "delete the market", { id: idParam }));
router.put("/pack", change("pack", "save the pack"));
router.put("/rules", change("rules", "save the channel rules"));
router.put("/fleet", change("fleet", "save the fleet accounts"));
router.put("/apps", change("apps", "save the channels the apps use"));
router.post("/reset/:section", change("reset", "reset that section", { id: (req) => req.params.section }));
router.post("/restore/:id", change("restore", "restore that change", { id: idParam }));

export default router;
