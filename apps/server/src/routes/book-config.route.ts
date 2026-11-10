import { Router, type Response } from "express";
import { z } from "zod";
import db from "../lib/db";
import {
  BC_KINDS,
  BookConfigError,
  COLORS,
  COUNTS_AS,
  MATCH_TYPES,
  SECTIONS,
  channelById,
  clearBookConfigCache,
  ensureBookConfigTables,
  loadBookConfig,
  logBookChange,
  resetSection,
  type BookConfig,
  type ChannelRule,
  type Section,
  marketWord,
} from "../lib/bookConfig";

// Settings > Book setup (Tech Support only: mounted under /api/settings, see app.ts). Every save is logged in
// app_setting_change (the Settings change log) and clears the cached config.
const router = Router();

const by = (req: { user?: { email?: string } }) => req.user?.email ?? "tech_support";
const fail = (res: Response, error: unknown, what: string) => {
  if (error instanceof BookConfigError) return res.status(400).json({ success: false, message: error.message });
  console.error(`Failed to ${what}`, error);
  return res.status(500).json({ success: false, message: `Could not ${what}` });
};
const money = (n: number) => `$${n.toLocaleString("en-US")}`;
const ruleText = (cfg: BookConfig, r: Pick<ChannelRule, "column_name" | "match" | "value" | "channel_id">) =>
  `${r.column_name} ${r.match === "fleet_account" ? "is a fleet account" : `${r.match} ${r.value}`} → ${channelById(cfg, r.channel_id)?.name ?? "?"}`;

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

// ---------------------------------------------------------------- channels

const channelBody = z.object({
  name: z.string().trim().min(1).max(40),
  counts_as: z.enum(COUNTS_AS),
  bc_kind: z.enum(BC_KINDS).nullable(),
  color: z.enum(COLORS),
  active: z.boolean(),
});
function checkChannel(b: z.infer<typeof channelBody>) {
  if (b.counts_as === "buy_center" && !b.bc_kind) throw new BookConfigError("A Buy Center channel needs its Buy Center column: regular, fleet or driveway.");
  if (b.counts_as !== "buy_center") b.bc_kind = null;
}
async function nameTaken(name: string, exceptId?: string) {
  const q = db("book_channel").whereRaw("lower(name) = lower(?)", [name]);
  if (exceptId) q.whereNot({ id: exceptId });
  return !!(await q.first());
}
async function usedBy(cfg: BookConfig, id: string): Promise<string | null> {
  if (cfg.uploadDefaultId === id) return "the upload's \"anything else\" channel";
  if (cfg.crmChannelId === id) return "the channel CRM purchases are added on";
  if (cfg.buybackChannelId === id) return "the channel buyback records are added on";
  if (cfg.rules.some((r) => r.channel_id === id)) return "a channel rule for the upload";
  return null;
}

router.post("/channels", async (req, res) => {
  const parsed = channelBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Check the channel's boxes." });
  try {
    await ensureBookConfigTables();
    const b = parsed.data;
    checkChannel(b);
    if (await nameTaken(b.name)) throw new BookConfigError(`There is already a channel called "${b.name}".`);
    const max = await db("book_channel").max({ m: "sort_order" }).first();
    await db.transaction(async (trx) => {
      await trx("book_channel").insert({ ...b, sort_order: Number(max?.m ?? 0) + 1 });
      await logBookChange(trx, "book_channels", null, `added ${b.name} (counts as ${b.counts_as.replace("_", " ")}${b.bc_kind ? `, ${b.bc_kind}` : ""})`, by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "add the channel");
  }
});

router.put("/channels/:id", async (req, res) => {
  const parsed = channelBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Check the channel's boxes." });
  try {
    const cfg = await loadBookConfig();
    const old = channelById(cfg, req.params.id);
    if (!old) return res.status(404).json({ success: false, message: "That channel is gone. Reload the page." });
    const b = parsed.data;
    checkChannel(b);
    if (b.name !== old.name && (await nameTaken(b.name, old.id))) throw new BookConfigError(`There is already a channel called "${b.name}".`);
    if (old.active && !b.active) {
      const use = await usedBy(cfg, old.id);
      if (use) throw new BookConfigError(`${old.name} is ${use}. Pick another channel there first.`);
    }
    let renamed = 0;
    await db.transaction(async (trx) => {
      if (b.name !== old.name) {
        renamed = await trx("vehicle").where({ channel: old.name }).update({ channel: b.name, updated_at: trx.fn.now() });
        await logBookChange(trx, "book_channels", old.name, `${b.name} (renamed on ${renamed.toLocaleString("en-US")} cars)`, by(req));
      }
      const changes: string[] = [];
      if (b.counts_as !== old.counts_as || b.bc_kind !== old.bc_kind) changes.push(`counts as ${b.counts_as.replace("_", " ")}${b.bc_kind ? `, ${b.bc_kind}` : ""} (was ${old.counts_as.replace("_", " ")}${old.bc_kind ? `, ${old.bc_kind}` : ""})`);
      if (b.color !== old.color) changes.push(`colour ${b.color}`);
      if (b.active !== old.active) changes.push(b.active ? "switched on" : "switched off");
      await trx("book_channel").where({ id: old.id }).update({ ...b, updated_at: trx.fn.now() });
      if (changes.length) await logBookChange(trx, "book_channels", old.name, `${b.name}: ${changes.join(", ")}`, by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true, data: { renamedCars: renamed } });
  } catch (error) {
    return fail(res, error, "save the channel");
  }
});

const orderBody = z.object({ ids: z.array(z.string().uuid()).min(1) });
router.post("/channels/order", async (req, res) => {
  const parsed = orderBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Bad order" });
  try {
    await ensureBookConfigTables();
    await db.transaction(async (trx) => {
      for (const [i, id] of parsed.data.ids.entries()) await trx("book_channel").where({ id }).update({ sort_order: i + 1 });
      const names = await trx("book_channel").whereIn("id", parsed.data.ids).select("id", "name");
      await logBookChange(trx, "book_channels", null, `order: ${parsed.data.ids.map((id) => names.find((n) => n.id === id)?.name).join(", ")}`, by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "save the order");
  }
});

router.delete("/channels/:id", async (req, res) => {
  try {
    const cfg = await loadBookConfig();
    const ch = channelById(cfg, req.params.id);
    if (!ch) return res.status(404).json({ success: false, message: "That channel is gone. Reload the page." });
    const cars = await db("vehicle").where({ channel: ch.name }).count({ n: "*" }).first();
    if (Number(cars?.n ?? 0) > 0) throw new BookConfigError(`${Number(cars?.n).toLocaleString("en-US")} cars are on ${ch.name}, so it can't be deleted. Switch it off instead.`);
    const use = await usedBy(cfg, ch.id);
    if (use) throw new BookConfigError(`${ch.name} is ${use}. Pick another channel there first.`);
    await db.transaction(async (trx) => {
      await trx("book_channel").where({ id: ch.id }).del();
      await logBookChange(trx, "book_channels", ch.name, "deleted", by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "delete the channel");
  }
});

// ---------------------------------------------------------------- markets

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
async function marketClash(b: z.infer<typeof marketBody>, exceptId?: string) {
  b.spellings = Array.from(new Set(b.spellings.filter((x) => x !== b.name)));
  const others = (await db("book_market").select("id", "name", "label", "spellings")).filter((m: { id: string }) => m.id !== exceptId);
  for (const sp of b.spellings) {
    const hit = others.find((m: { name: string; spellings: string[] }) => m.name === sp || m.spellings.includes(sp));
    if (hit) throw new BookConfigError(`"${sp}" already means ${hit.label}.`);
  }
  if (b.label.toLowerCase() === "other" || marketWord(b).toLowerCase() === "other") throw new BookConfigError('"Other" is what cars outside every market are called. Pick another label.');
  const q = db("book_market").where((w) => w.whereRaw("upper(name) = ?", [b.name]).orWhereRaw("lower(label) = lower(?)", [b.label]));
  if (exceptId) q.whereNot({ id: exceptId });
  if (await q.first()) throw new BookConfigError("Another market already has that name or label.");
}

router.post("/markets", async (req, res) => {
  const parsed = marketBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Check the market's boxes (state is two letters or blank)." });
  try {
    await ensureBookConfigTables();
    await marketClash(parsed.data);
    const max = await db("book_market").max({ m: "sort_order" }).first();
    await db.transaction(async (trx) => {
      await trx("book_market").insert({ ...parsed.data, sort_order: Number(max?.m ?? 0) + 1 });
      await logBookChange(trx, "book_markets", null, `added ${parsed.data.label} (${parsed.data.name})`, by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "add the market");
  }
});

router.put("/markets/:id", async (req, res) => {
  const parsed = marketBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Check the market's boxes (state is two letters or blank)." });
  try {
    const cfg = await loadBookConfig();
    const old = cfg.markets.find((m) => m.id === req.params.id);
    if (!old) return res.status(404).json({ success: false, message: "That market is gone. Reload the page." });
    await marketClash(parsed.data, old.id);
    const b = parsed.data;
    await db.transaction(async (trx) => {
      await trx("book_market").where({ id: old.id }).update({ ...b, updated_at: trx.fn.now() });
      await logBookChange(trx, "book_markets", `${old.label} (${old.name}${old.state ? `, ${old.state}` : ""}${old.spellings.length ? `; also ${old.spellings.join(", ")}` : ""}${old.active ? "" : ", off"})`, `${b.label} (${b.name}${b.state ? `, ${b.state}` : ""}${b.spellings.length ? `; also ${b.spellings.join(", ")}` : ""}${b.active ? "" : ", off"})`, by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "save the market");
  }
});

router.post("/markets/order", async (req, res) => {
  const parsed = orderBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Bad order" });
  try {
    await ensureBookConfigTables();
    await db.transaction(async (trx) => {
      for (const [i, id] of parsed.data.ids.entries()) await trx("book_market").where({ id }).update({ sort_order: i + 1 });
      const rows = await trx("book_market").whereIn("id", parsed.data.ids).select("id", "label");
      await logBookChange(trx, "book_markets", null, `order: ${parsed.data.ids.map((id) => rows.find((n) => n.id === id)?.label).join(", ")}`, by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "save the order");
  }
});

router.delete("/markets/:id", async (req, res) => {
  try {
    const cfg = await loadBookConfig();
    const m = cfg.markets.find((x) => x.id === req.params.id);
    if (!m) return res.status(404).json({ success: false, message: "That market is gone. Reload the page." });
    await db.transaction(async (trx) => {
      await trx("book_market").where({ id: m.id }).del(); // its pack amounts go with it
      await logBookChange(trx, "book_markets", `${m.label} (${m.name})`, "deleted", by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "delete the market");
  }
});

// ---------------------------------------------------------------- pack

const amount = z.number().min(0).max(100000);
const packBody = z.object({
  packOther: amount,
  cells: z.array(z.object({ channel_id: z.string().uuid(), market_id: z.string().uuid().nullable(), amount })),
});
router.put("/pack", async (req, res) => {
  const parsed = packBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Pack amounts are dollars, 0 or more." });
  try {
    const cfg = await loadBookConfig();
    const label = (c: { channel_id: string; market_id: string | null }) =>
      `${channelById(cfg, c.channel_id)?.name ?? "?"} ${c.market_id ? cfg.markets.find((m) => m.id === c.market_id)?.label ?? "?" : "every other market"}`;
    const key = (c: { channel_id: string; market_id: string | null }) => `${c.channel_id}|${c.market_id ?? ""}`;
    const before = new Map(cfg.pack.map((c) => [key(c), c.amount]));
    const after = new Map(parsed.data.cells.map((c) => [key(c), c.amount]));
    const was: string[] = [];
    const now: string[] = [];
    for (const k of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(k) === after.get(k)) continue;
      const [channel_id, market_id] = k.split("|");
      const l = label({ channel_id, market_id: market_id || null });
      was.push(`${l} ${before.has(k) ? money(before.get(k) as number) : "—"}`);
      now.push(`${l} ${after.has(k) ? money(after.get(k) as number) : "—"}`);
    }
    if (cfg.packOther !== parsed.data.packOther) {
      was.push(`any other channel ${money(cfg.packOther)}`);
      now.push(`any other channel ${money(parsed.data.packOther)}`);
    }
    await db.transaction(async (trx) => {
      await trx("book_pack").del();
      if (parsed.data.cells.length) await trx("book_pack").insert(parsed.data.cells);
      await trx("book_setting").insert({ key: "pack_other", value: JSON.stringify(parsed.data.packOther) }).onConflict("key").merge();
      if (was.length) await logBookChange(trx, "book_pack", was.join("; "), now.join("; "), by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "save the pack");
  }
});

// ---------------------------------------------------------------- the upload's channel rules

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
router.put("/rules", async (req, res) => {
  const parsed = rulesBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Each rule needs a column, how it matches and a channel." });
  try {
    const cfg = await loadBookConfig();
    const b = parsed.data;
    for (const r of b.rules) {
      if (!channelById(cfg, r.channel_id)) throw new BookConfigError("A rule points at a channel that is gone. Reload the page.");
      if (r.match !== "fleet_account" && !r.value) throw new BookConfigError(`The rule on ${r.column_name} needs the words to look for.`);
      if (r.match === "fleet_account") r.value = null;
      else r.value = (r.value as string).toUpperCase();
    }
    if (!channelById(cfg, b.uploadDefaultId)) throw new BookConfigError("Pick the channel for anything else.");
    const oldText = [...cfg.rules.map((r, i) => `${i + 1}. ${ruleText(cfg, r)}`), `else ${channelById(cfg, cfg.uploadDefaultId)?.name}`].join("; ");
    const newText = [...b.rules.map((r, i) => `${i + 1}. ${ruleText(cfg, r)}`), `else ${channelById(cfg, b.uploadDefaultId)?.name}`].join("; ");
    await db.transaction(async (trx) => {
      await trx("book_channel_rule").del();
      for (const [i, r] of b.rules.entries()) await trx("book_channel_rule").insert({ ...r, sort_order: i + 1 });
      await trx("book_setting").insert({ key: "upload_default_channel", value: JSON.stringify(b.uploadDefaultId) }).onConflict("key").merge();
      if (oldText !== newText) await logBookChange(trx, "book_rules", oldText, newText, by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "save the channel rules");
  }
});

// ---------------------------------------------------------------- fleet accounts

const words = z.array(z.string().trim().min(1).max(80).transform((s) => s.toUpperCase())).max(50);
const fleetBody = z.object({ accounts: z.array(z.object({ name: z.string().trim().min(1).max(80).transform((s) => s.toUpperCase()), spellings: words, loose: words })) });
router.put("/fleet", async (req, res) => {
  const parsed = fleetBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Each fleet account needs a name." });
  try {
    const cfg = await loadBookConfig();
    const seen = new Map<string, string>();
    for (const a of parsed.data.accounts) {
      for (const w of [a.name, ...a.spellings]) {
        if (seen.has(w) && seen.get(w) !== a.name) throw new BookConfigError(`"${w}" is listed under both ${seen.get(w)} and ${a.name}.`);
        seen.set(w, a.name);
      }
      if (parsed.data.accounts.filter((x) => x.name === a.name).length > 1) throw new BookConfigError(`${a.name} is listed twice.`);
      a.spellings = Array.from(new Set(a.spellings.filter((s) => s !== a.name)));
      a.loose = Array.from(new Set(a.loose));
    }
    const text = (list: { name: string; spellings: string[]; loose: string[] }[]) =>
      list.map((a) => `${a.name}${a.spellings.length ? ` (also ${a.spellings.join(", ")})` : ""}${a.loose.length ? ` [checks: ${a.loose.join(", ")}]` : ""}`).join("; ");
    const oldText = text(cfg.fleetAccounts);
    const newText = text(parsed.data.accounts);
    await db.transaction(async (trx) => {
      await trx("book_fleet_account").del();
      for (const [i, a] of parsed.data.accounts.entries()) await trx("book_fleet_account").insert({ ...a, sort_order: i + 1 });
      if (oldText !== newText) await logBookChange(trx, "book_fleet", oldText, newText, by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "save the fleet accounts");
  }
});

// ---------------------------------------------------------------- the channel the apps add cars on

const appsBody = z.object({ crmChannelId: z.string().uuid(), buybackChannelId: z.string().uuid() });
router.put("/apps", async (req, res) => {
  const parsed = appsBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Pick a channel for each." });
  try {
    const cfg = await loadBookConfig();
    const crm = channelById(cfg, parsed.data.crmChannelId);
    const bb = channelById(cfg, parsed.data.buybackChannelId);
    if (!crm || !bb) throw new BookConfigError("That channel is gone. Reload the page.");
    if (!crm.active || !bb.active) throw new BookConfigError("Pick a channel that is switched on.");
    const oldText = `CRM purchases ${channelById(cfg, cfg.crmChannelId)?.name}; buybacks ${channelById(cfg, cfg.buybackChannelId)?.name}`;
    const newText = `CRM purchases ${crm.name}; buybacks ${bb.name}`;
    await db.transaction(async (trx) => {
      await trx("book_setting").insert({ key: "crm_channel", value: JSON.stringify(crm.id) }).onConflict("key").merge();
      await trx("book_setting").insert({ key: "buyback_channel", value: JSON.stringify(bb.id) }).onConflict("key").merge();
      if (oldText !== newText) await logBookChange(trx, "book_apps", oldText, newText, by(req));
    });
    clearBookConfigCache();
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "save the channels the apps use");
  }
});

// ---------------------------------------------------------------- reset a section

router.post("/reset/:section", async (req, res) => {
  const section = req.params.section as Section;
  if (!SECTIONS.includes(section)) return res.status(404).json({ success: false, message: "No such section" });
  try {
    await resetSection(section, by(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "reset that section");
  }
});

export default router;
