import type { Knex } from "knex";
import db from "./db";
import { ensureAppSettingTables } from "./appSettings";

// Book setup (Settings > Book setup, Tech Support only; Michael 2026-11-10): the channels, the markets, the
// pack, how the STOCK_DATA upload picks a car's channel, the fleet accounts and the channel the apps add cars
// on. Until then all of this was written into the code. The tables are created here and filled on first use
// with exactly what the code did (SEED below), so a new server behaves as before until someone changes a value.
//
// Reading: loadBookConfig() (cached for 15 seconds, cleared on every save) at the top of a request, then the
// small helpers below. bookConfigNow() is the last loaded copy for code that cannot wait (laneOf); before the
// first load it is the seed itself.
//
// A channel is stored on each car by NAME (vehicle.channel), so renaming a channel renames it on the cars that
// use it, in the same transaction. Everything else points at channels by id.

export const COUNTS_AS = ["wholesale", "buy_center", "trade", "d2d"] as const;
export type CountsAs = (typeof COUNTS_AS)[number];
export const BC_KINDS = ["regular", "fleet", "driveway"] as const;
export type BcKind = (typeof BC_KINDS)[number];
export const MATCH_TYPES = ["equals", "contains", "fleet_account"] as const;
export type MatchType = (typeof MATCH_TYPES)[number];
export const COLORS = ["series-1", "series-2", "series-3", "series-4", "series-neutral"] as const;

export interface BookChannel {
  id: string;
  seed_key: string | null;
  name: string;
  counts_as: CountsAs;
  bc_kind: BcKind | null;
  sort_order: number;
  active: boolean;
  color: string;
}
export interface BookMarket {
  id: string;
  seed_key: string | null;
  name: string; // as written in vehicle.location (upper case)
  label: string; // shown on screen (set up as the name, PHOENIX); reports that write it in words use marketWord()
  spellings: string[]; // other ways a car's location is written that mean this market (upper case, exact)
  state: string | null; // home state, for the "hauled here, no inbound transport" check
  sort_order: number;
  active: boolean;
}
export interface PackCell {
  channel_id: string;
  market_id: string | null; // null = the channel's amount in every other market
  amount: number;
}
export interface ChannelRule {
  id: string;
  sort_order: number;
  column_name: string;
  match: MatchType;
  value: string | null;
  channel_id: string;
}
export interface FleetAccount {
  id: string;
  name: string;
  spellings: string[]; // exact other spellings (upper case) that mean this account
  loose: string[]; // Rules & Data Check only: letters-only beginnings ("UNITEDRENTAL*") or whole words ("HERC")
  sort_order: number;
}
export interface BookConfig {
  channels: BookChannel[];
  markets: BookMarket[];
  pack: PackCell[];
  packOther: number;
  rules: ChannelRule[];
  uploadDefaultId: string;
  fleetAccounts: FleetAccount[];
  crmChannelId: string;
  buybackChannelId: string;
}

// ---------------------------------------------------------------- the seed: exactly what the code did

const SEED_CHANNELS: Omit<BookChannel, "id">[] = [
  { seed_key: "wholesale", name: "Wholesale", counts_as: "wholesale", bc_kind: null, sort_order: 1, active: true, color: "series-1" },
  { seed_key: "bc_regular", name: "BC regular", counts_as: "buy_center", bc_kind: "regular", sort_order: 2, active: true, color: "series-2" },
  { seed_key: "bc_fleet", name: "BC fleet", counts_as: "buy_center", bc_kind: "fleet", sort_order: 3, active: true, color: "series-3" },
  { seed_key: "bc_driveway", name: "BC driveway", counts_as: "buy_center", bc_kind: "driveway", sort_order: 4, active: true, color: "series-4" },
  { seed_key: "trade", name: "Trade", counts_as: "trade", bc_kind: null, sort_order: 5, active: true, color: "series-neutral" },
  // The client's pack check has always given "D2D" $0. No car carries it (D2D deals live in their own book),
  // so it is kept switched off: it gives the $0 and is not offered on the car form.
  { seed_key: "d2d", name: "D2D", counts_as: "d2d", bc_kind: null, sort_order: 6, active: false, color: "series-neutral" },
];
const SEED_MARKETS: Omit<BookMarket, "id">[] = [
  { seed_key: "phoenix", name: "PHOENIX", label: "PHOENIX", spellings: [], state: "AZ", sort_order: 1, active: true },
  { seed_key: "dallas", name: "DALLAS", label: "DALLAS", spellings: [], state: "TX", sort_order: 2, active: true },
];
// $250 Phoenix wholesale, $350 everywhere else, $0 on D2D (client utils/packRule.ts until now)
const SEED_PACK: { channel: string; market: string | null; amount: number }[] = [
  { channel: "wholesale", market: null, amount: 350 },
  { channel: "wholesale", market: "phoenix", amount: 250 },
  { channel: "bc_regular", market: null, amount: 350 },
  { channel: "bc_fleet", market: null, amount: 350 },
  { channel: "bc_driveway", market: null, amount: 350 },
  { channel: "trade", market: null, amount: 350 },
  { channel: "d2d", market: null, amount: 0 },
];
const SEED_PACK_OTHER = 350;
// classifyChannel() in lib/ingestStockData.ts until now
const SEED_RULES: { column_name: string; match: MatchType; value: string | null; channel: string }[] = [
  { column_name: "FLEET BC", match: "equals", value: "DRIVEWAY", channel: "bc_driveway" },
  { column_name: "FLEET BC", match: "fleet_account", value: null, channel: "bc_fleet" },
  { column_name: "FROM", match: "contains", value: "BUY CENTER", channel: "bc_regular" },
  { column_name: "FROM", match: "equals", value: "TRADE", channel: "trade" },
];
const SEED_UPLOAD_DEFAULT = "wholesale";
// FLEET_ACCOUNTS / FLEET_NAME_FOLDS (lib/ingestStockData.ts) and foldFleetAccount() (lib/rulesBook.ts) until now
const SEED_FLEET: Omit<FleetAccount, "id">[] = [
  { name: "UNITED RENTALS", spellings: ["UNTIED RENTALS"], loose: ["UNITEDRENTAL*", "UNTIEDRENTAL*", "UNIIEDRENTAL*", "UNTTEDRENTAL*"], sort_order: 1 },
  { name: "EZ K LIQUIDATORS", spellings: ["EZK LIQUIDATOR", "EZK LIQUIDATORS"], loose: ["EZKLIQUIDAT*"], sort_order: 2 },
  { name: "HERC RENTALS", spellings: ["HERCRENTALS"], loose: ["HERCRENTAL*", "HERC"], sort_order: 3 },
  { name: "GOLF CART FARM", spellings: [], loose: ["GOLFCARTFARM*"], sort_order: 4 },
];
const SEED_CRM = "bc_regular"; // lib/crmAutoAdd.ts
const SEED_BUYBACK = "wholesale"; // lib/fleetCommandFeed.ts buyback record

function seedConfig(): BookConfig {
  const id = (k: string) => `seed:${k}`;
  return {
    channels: SEED_CHANNELS.map((c) => ({ ...c, id: id(c.seed_key as string) })),
    markets: SEED_MARKETS.map((m) => ({ ...m, id: id(m.seed_key as string) })),
    pack: SEED_PACK.map((p) => ({ channel_id: id(p.channel), market_id: p.market ? id(p.market) : null, amount: p.amount })),
    packOther: SEED_PACK_OTHER,
    rules: SEED_RULES.map((r, i) => ({ id: `seed:rule${i}`, sort_order: i + 1, column_name: r.column_name, match: r.match, value: r.value, channel_id: id(r.channel) })),
    uploadDefaultId: id(SEED_UPLOAD_DEFAULT),
    fleetAccounts: SEED_FLEET.map((f, i) => ({ ...f, id: `seed:fleet${i}` })),
    crmChannelId: id(SEED_CRM),
    buybackChannelId: id(SEED_BUYBACK),
  };
}

// ---------------------------------------------------------------- tables

let ensured: Promise<void> | null = null;
export function ensureBookConfigTables(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await ensureAppSettingTables();
      await db.raw(`
        CREATE TABLE IF NOT EXISTS book_channel (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          seed_key text UNIQUE,
          name text NOT NULL UNIQUE,
          counts_as text NOT NULL CHECK (counts_as IN ('wholesale', 'buy_center', 'trade', 'd2d')),
          bc_kind text CHECK (bc_kind IN ('regular', 'fleet', 'driveway')),
          sort_order integer NOT NULL DEFAULT 0,
          active boolean NOT NULL DEFAULT true,
          color text NOT NULL DEFAULT 'series-neutral',
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS book_market (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          seed_key text UNIQUE,
          name text NOT NULL UNIQUE,
          label text NOT NULL,
          spellings text[] NOT NULL DEFAULT '{}',
          state text,
          sort_order integer NOT NULL DEFAULT 0,
          active boolean NOT NULL DEFAULT true,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        ALTER TABLE book_market ADD COLUMN IF NOT EXISTS spellings text[] NOT NULL DEFAULT '{}';
        CREATE TABLE IF NOT EXISTS book_pack (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          channel_id uuid NOT NULL REFERENCES book_channel(id) ON DELETE CASCADE,
          market_id uuid REFERENCES book_market(id) ON DELETE CASCADE,
          amount numeric(12, 2) NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS book_pack_cell ON book_pack (channel_id, coalesce(market_id, '00000000-0000-0000-0000-000000000000'::uuid));
        CREATE TABLE IF NOT EXISTS book_channel_rule (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          sort_order integer NOT NULL,
          column_name text NOT NULL,
          match text NOT NULL CHECK (match IN ('equals', 'contains', 'fleet_account')),
          value text,
          channel_id uuid NOT NULL REFERENCES book_channel(id)
        );
        CREATE TABLE IF NOT EXISTS book_fleet_account (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          name text NOT NULL UNIQUE,
          spellings text[] NOT NULL DEFAULT '{}',
          loose text[] NOT NULL DEFAULT '{}',
          sort_order integer NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS book_setting (
          key text PRIMARY KEY,
          value jsonb NOT NULL
        );
      `);
      await db.transaction(async (trx) => {
        await trx.raw("SELECT pg_advisory_xact_lock(hashtext('book_config_seed'))");
        const seeded = await trx("book_setting").where({ key: "seeded" }).first();
        if (seeded) return;
        await seedChannels(trx);
        await seedMarkets(trx);
        await seedPack(trx);
        await seedRules(trx);
        await seedFleet(trx);
        await seedApps(trx);
        await trx("book_setting").insert({ key: "seeded", value: JSON.stringify(new Date().toISOString()) });
      });
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

async function seedId(trx: Knex.Transaction, table: "book_channel" | "book_market", key: string): Promise<string> {
  const row = await trx(table).where({ seed_key: key }).first("id");
  if (!row) throw new BookConfigError(`The ${table === "book_channel" ? "channel" : "market"} it was set up with ("${key}") is gone. Put the channels back first.`);
  return row.id;
}

async function seedChannels(trx: Knex.Transaction) {
  for (const c of SEED_CHANNELS) {
    const existing = await trx("book_channel").where({ seed_key: c.seed_key }).first();
    if (!existing) {
      // a channel already holding the seed name (added by hand) becomes the seed one
      const byName = await trx("book_channel").where({ name: c.name }).first();
      if (byName) await trx("book_channel").where({ id: byName.id }).update({ ...c, updated_at: trx.fn.now() });
      else await trx("book_channel").insert(c);
    }
  }
}
async function seedMarkets(trx: Knex.Transaction) {
  for (const m of SEED_MARKETS) {
    const existing = await trx("book_market").where({ seed_key: m.seed_key }).first();
    if (existing) continue;
    const byName = await trx("book_market").where({ name: m.name }).first();
    if (byName) await trx("book_market").where({ id: byName.id }).update({ ...m, updated_at: trx.fn.now() });
    else await trx("book_market").insert(m);
  }
}
async function seedPack(trx: Knex.Transaction) {
  await trx("book_pack").del();
  for (const p of SEED_PACK) {
    await trx("book_pack").insert({ channel_id: await seedId(trx, "book_channel", p.channel), market_id: p.market ? await seedId(trx, "book_market", p.market) : null, amount: p.amount });
  }
  await putSetting(trx, "pack_other", SEED_PACK_OTHER);
}
async function seedRules(trx: Knex.Transaction) {
  await trx("book_channel_rule").del();
  let i = 0;
  for (const r of SEED_RULES) {
    i++;
    await trx("book_channel_rule").insert({ sort_order: i, column_name: r.column_name, match: r.match, value: r.value, channel_id: await seedId(trx, "book_channel", r.channel) });
  }
  await putSetting(trx, "upload_default_channel", await seedId(trx, "book_channel", SEED_UPLOAD_DEFAULT));
}
async function seedFleet(trx: Knex.Transaction) {
  await trx("book_fleet_account").del();
  for (const f of SEED_FLEET) await trx("book_fleet_account").insert(f);
}
async function seedApps(trx: Knex.Transaction) {
  await putSetting(trx, "crm_channel", await seedId(trx, "book_channel", SEED_CRM));
  await putSetting(trx, "buyback_channel", await seedId(trx, "book_channel", SEED_BUYBACK));
}
async function putSetting(trx: Knex.Transaction, key: string, value: unknown) {
  await trx("book_setting").insert({ key, value: JSON.stringify(value) }).onConflict("key").merge();
}

export class BookConfigError extends Error {}

// ---------------------------------------------------------------- loading (cached)

let cache: { at: number; config: BookConfig } | null = null;
let last: BookConfig = seedConfig();
const CACHE_MS = 15000;

const byOrder = <T extends { sort_order: number; name?: string }>(a: T, b: T) => a.sort_order - b.sort_order || String(a.name ?? "").localeCompare(String(b.name ?? ""));

export async function loadBookConfig(): Promise<BookConfig> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.config;
  await ensureBookConfigTables();
  const [channels, markets, pack, rules, fleet, settings] = await Promise.all([
    db("book_channel").select("id", "seed_key", "name", "counts_as", "bc_kind", "sort_order", "active", "color"),
    db("book_market").select("id", "seed_key", "name", "label", "spellings", "state", "sort_order", "active"),
    db("book_pack").select("channel_id", "market_id", "amount"),
    db("book_channel_rule").select("id", "sort_order", "column_name", "match", "value", "channel_id").orderBy("sort_order"),
    db("book_fleet_account").select("id", "name", "spellings", "loose", "sort_order"),
    db("book_setting").select("key", "value"),
  ]);
  const s = new Map(settings.map((r: { key: string; value: unknown }) => [r.key, r.value]));
  const config: BookConfig = {
    channels: (channels as BookChannel[]).sort(byOrder),
    markets: (markets as BookMarket[]).sort(byOrder),
    pack: (pack as PackCell[]).map((p) => ({ ...p, amount: Number(p.amount) })),
    packOther: Number(s.get("pack_other") ?? SEED_PACK_OTHER),
    rules: rules as ChannelRule[],
    uploadDefaultId: String(s.get("upload_default_channel") ?? ""),
    fleetAccounts: (fleet as FleetAccount[]).sort(byOrder),
    crmChannelId: String(s.get("crm_channel") ?? ""),
    buybackChannelId: String(s.get("buyback_channel") ?? ""),
  };
  cache = { at: Date.now(), config };
  last = config;
  return config;
}

// the last loaded copy (the seed before the first load) - for code that cannot wait
export function bookConfigNow(): BookConfig {
  return last;
}

export function clearBookConfigCache() {
  cache = null;
}

// ---------------------------------------------------------------- helpers

export function channelByName(cfg: BookConfig, name: string | null | undefined): BookChannel | undefined {
  if (!name) return undefined;
  return cfg.channels.find((c) => c.name === name);
}
export function channelById(cfg: BookConfig, id: string): BookChannel | undefined {
  return cfg.channels.find((c) => c.id === id);
}
export const channelName = (cfg: BookConfig, id: string, fallback: string): string => channelById(cfg, id)?.name ?? fallback;

// What a channel counts as. A name on a car that is not in the list (typed by hand) counts as Buy Center
// when it starts "BC", as the code always treated it, and as nothing else.
export function countsAs(cfg: BookConfig, name: string | null | undefined, opts: { anyCase?: boolean } = {}): CountsAs | null {
  const c = channelByName(cfg, name);
  if (c) return c.counts_as;
  const n = String(name ?? "");
  return (opts.anyCase ? n.toUpperCase() : n).startsWith("BC") ? "buy_center" : null;
}
export const isWholesale = (cfg: BookConfig, name: string | null | undefined) => channelByName(cfg, name)?.counts_as === "wholesale";
export const isTrade = (cfg: BookConfig, name: string | null | undefined) => channelByName(cfg, name)?.counts_as === "trade";
export const isBuyCenter = (cfg: BookConfig, name: string | null | undefined, opts: { anyCase?: boolean } = {}) => countsAs(cfg, name, opts) === "buy_center";
export function bcKindOf(cfg: BookConfig, name: string | null | undefined): BcKind | null {
  const c = channelByName(cfg, name);
  return c && c.counts_as === "buy_center" ? c.bc_kind : null;
}
export const isFleet = (cfg: BookConfig, name: string | null | undefined) => bcKindOf(cfg, name) === "fleet";
export const isDriveway = (cfg: BookConfig, name: string | null | undefined) => bcKindOf(cfg, name) === "driveway";

export const activeMarkets = (cfg: BookConfig) => cfg.markets.filter((m) => m.active);

// A market in words for reports and sentences: the label as written, or "Phoenix" when the label is all
// capitals ("PHOENIX"), as the cost reports, the pack rule and Buyers & Sellers have always written it.
export function marketWord(m: Pick<BookMarket, "label">): string {
  const l = m.label.trim();
  return l === l.toUpperCase() ? l.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (_x, a: string, b: string) => a + b.toUpperCase()) : l;
}

// A car's location as the book should read it: one of a market's other spellings becomes the market's name;
// anything else stays exactly as written. Used wherever a location is grouped or compared.
export function foldLocation<T extends string | null | undefined>(cfg: BookConfig, location: T): T | string {
  if (location === null || location === undefined) return location;
  const up = String(location).trim().toUpperCase();
  if (!up) return location;
  const m = activeMarkets(cfg).find((x) => x.spellings.includes(up));
  return m ? m.name : location;
}
// every way the book writes this market's location (the name and its spellings) - for filters
export const marketLocations = (m: BookMarket) => [m.name, ...m.spellings];

// The market a car's location is in: one of its spellings, or the location CONTAINS the market's name (cost
// reports, pack).
export function marketContaining(cfg: BookConfig, location: string | null | undefined): BookMarket | undefined {
  const up = String(location ?? "").trim().toUpperCase();
  const loc = String(location ?? "").toUpperCase();
  return activeMarkets(cfg).find((m) => m.spellings.includes(up) || loc.includes(m.name.toUpperCase()));
}

// SQL for the market label of v.location ("Phoenix", "Dallas" … or "Other"), matched by "contains".
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const likeLit = (s: string) => lit(`%${s.toUpperCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
export function marketLabelSql(cfg: BookConfig, column = "v.location"): string {
  const ms = activeMarkets(cfg);
  if (!ms.length) return "'Other'";
  return `case ${ms
    .map((m) => {
      const spell = m.spellings.length ? `upper(trim(coalesce(${column}, ''))) in (${m.spellings.map(lit).join(", ")}) or ` : "";
      return `when ${spell}upper(coalesce(${column}, '')) like ${likeLit(m.name)} then ${lit(marketWord(m))}`;
    })
    .join(" ")} else 'Other' end`;
}
// "phoenix" / "PHOENIX" / "Phoenix" / "other" -> the label the SQL above gives, or null
export function marketFilterLabel(cfg: BookConfig, param: string | null | undefined): string | null {
  const p = String(param ?? "").trim().toLowerCase();
  if (!p) return null;
  if (p === "other") return "Other";
  const m = activeMarkets(cfg).find((x) => x.name.toLowerCase() === p || x.label.toLowerCase() === p || marketWord(x).toLowerCase() === p);
  return m ? marketWord(m) : null;
}
export const marketLabels = (cfg: BookConfig) => [...activeMarkets(cfg).map(marketWord), "Other"];

// The pack a car should carry (the client's check, and the rules text).
export function expectedPack(cfg: BookConfig, location: string | null, channel: string | null): number {
  const ch = channelByName(cfg, channel);
  if (!ch) return cfg.packOther;
  const mk = marketContaining(cfg, location);
  const cell = mk && cfg.pack.find((p) => p.channel_id === ch.id && p.market_id === mk.id);
  if (cell) return cell.amount;
  const def = cfg.pack.find((p) => p.channel_id === ch.id && p.market_id === null);
  return def ? def.amount : cfg.packOther;
}

// ---- fleet accounts

const upTrim = (s: string | null | undefined) => String(s ?? "").trim().toUpperCase();
const letters = (s: string) => s.replace(/[^A-Z]/g, "");

// STOCK_DATA upload: the account an exact name or spelling means, or "" when it is not a fleet account.
export function fleetAccountExact(cfg: BookConfig, raw: string | null | undefined): string {
  const up = upTrim(raw);
  if (!up) return "";
  const hit = cfg.fleetAccounts.find((f) => f.name === up || f.spellings.includes(up));
  return hit ? hit.name : "";
}
// Rules & Data Check: as above, plus the loose matches; anything else comes back as written (upper case).
export function foldFleetLoose(cfg: BookConfig, raw: string | null | undefined): string {
  const s = upTrim(raw);
  const exact = fleetAccountExact(cfg, s);
  if (exact) return exact;
  const flat = letters(s);
  for (const f of cfg.fleetAccounts) {
    for (const l of f.loose) {
      const pat = letters(l.toUpperCase());
      if (!pat) continue;
      if (l.trim().endsWith("*") ? flat.startsWith(pat) : flat === pat) return f.name;
    }
  }
  return s;
}
export const fleetAccountNames = (cfg: BookConfig) => cfg.fleetAccounts.map((f) => f.name);

// ---- the STOCK_DATA upload's channel rules

export function classifyStockDataRow(cfg: BookConfig, row: Record<string, string>): string {
  for (const r of cfg.rules) {
    const raw = row[r.column_name];
    const v = upTrim(raw);
    const want = upTrim(r.value);
    let hit = false;
    if (r.match === "equals") hit = v === want;
    else if (r.match === "contains") hit = !!want && v.includes(want);
    else if (r.match === "fleet_account") hit = !!fleetAccountExact(cfg, raw);
    if (hit) {
      const ch = channelById(cfg, r.channel_id);
      if (ch) return ch.name;
    }
  }
  return channelName(cfg, cfg.uploadDefaultId, "Wholesale");
}

// ---------------------------------------------------------------- words (glossary-style descriptions)

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const countWord = (n: number) => WORDS[n] ?? String(n);
const dollars = (n: number) => `$${Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// "Wholesale" -> "wholesale", but "D2D" and "BC regular" stay as written
const inSentence = (name: string) => name.replace(/^([A-Z])([a-z]\S*)/, (_m, a: string, b: string) => a.toLowerCase() + b);

// The pack rule in one line, Rules page style: "$250 Phoenix wholesale · $350 everywhere else · never on D2D"
export function packRuleText(cfg: BookConfig): string {
  const parts: string[] = [];
  for (const ch of cfg.channels) {
    const def = cfg.pack.find((p) => p.channel_id === ch.id && p.market_id === null);
    const base = def ? def.amount : cfg.packOther;
    for (const m of cfg.markets.filter((x) => x.active)) {
      const cell = cfg.pack.find((p) => p.channel_id === ch.id && p.market_id === m.id);
      if (cell && cell.amount !== base) parts.push(`${dollars(cell.amount)} ${marketWord(m)} ${inSentence(ch.name)}`);
    }
  }
  parts.push(`${dollars(cfg.packOther)} everywhere else`);
  for (const ch of cfg.channels) {
    const def = cfg.pack.find((p) => p.channel_id === ch.id && p.market_id === null);
    if (def && def.amount !== cfg.packOther) parts.push(def.amount === 0 ? `never on ${ch.name}` : `${dollars(def.amount)} on ${ch.name}`);
  }
  return parts.join(" · ");
}

// "BC fleet is four accounts: UNITED RENTALS · …"
export function fleetRuleText(cfg: BookConfig): string {
  const fleetChannels = cfg.channels.filter((c) => c.counts_as === "buy_center" && c.bc_kind === "fleet").map((c) => c.name);
  const names = fleetAccountNames(cfg);
  return `${fleetChannels.join(" / ") || "Fleet"} is ${countWord(names.length)} account${names.length === 1 ? "" : "s"}: ${names.join(" · ")}. Anything else in that column is wholesale.`;
}

// ---------------------------------------------------------------- saving

export interface ConfigPayloadForClient {
  channels: BookChannel[];
  markets: BookMarket[];
  pack: PackCell[];
  packOther: number;
  fleetAccounts: { name: string; spellings: string[] }[];
  crmChannel: string;
  buybackChannel: string;
}
export async function clientBookConfig(): Promise<ConfigPayloadForClient> {
  const cfg = await loadBookConfig();
  return {
    channels: cfg.channels,
    markets: cfg.markets,
    pack: cfg.pack,
    packOther: cfg.packOther,
    fleetAccounts: cfg.fleetAccounts.map((f) => ({ name: f.name, spellings: f.spellings })),
    crmChannel: channelName(cfg, cfg.crmChannelId, "BC regular"),
    buybackChannel: channelName(cfg, cfg.buybackChannelId, "Wholesale"),
  };
}

export async function logBookChange(q: Knex | Knex.Transaction, key: string, oldValue: string | null, newValue: string | null, by: string | null) {
  await q("app_setting_change").insert({ key, old_value: oldValue === null ? null : JSON.stringify(oldValue), new_value: newValue === null ? null : JSON.stringify(newValue), changed_by: by });
}

export const SECTIONS = ["channels", "markets", "pack", "rules", "fleet", "apps"] as const;
export type Section = (typeof SECTIONS)[number];

// "Reset to how it was set up" for one section.
export async function resetSection(section: Section, by: string | null): Promise<void> {
  await ensureBookConfigTables();
  await db.transaction(async (trx) => {
    switch (section) {
      case "channels": {
        for (const c of SEED_CHANNELS) {
          const row = await trx("book_channel").where({ seed_key: c.seed_key }).first();
          if (!row) {
            if (await trx("book_channel").where({ name: c.name }).first()) throw new BookConfigError(`"${c.name}" is already used by another channel. Rename that one first.`);
            await trx("book_channel").insert(c);
            continue;
          }
          if (row.name !== c.name) {
            if (await trx("book_channel").where({ name: c.name }).whereNot({ id: row.id }).first()) throw new BookConfigError(`"${c.name}" is already used by another channel. Rename that one first.`);
            await trx("vehicle").where({ channel: row.name }).update({ channel: c.name, updated_at: trx.fn.now() });
          }
          await trx("book_channel").where({ id: row.id }).update({ ...c, updated_at: trx.fn.now() });
        }
        await trx("book_channel").whereNull("seed_key").update({ active: false, updated_at: trx.fn.now() });
        break;
      }
      case "markets":
        await seedMarkets(trx);
        for (const m of SEED_MARKETS) await trx("book_market").where({ seed_key: m.seed_key }).update({ ...m, updated_at: trx.fn.now() });
        await trx("book_market").whereNull("seed_key").update({ active: false, updated_at: trx.fn.now() });
        break;
      case "pack":
        await seedPack(trx);
        break;
      case "rules":
        await seedRules(trx);
        break;
      case "fleet":
        await seedFleet(trx);
        break;
      case "apps":
        await seedApps(trx);
        break;
    }
    await logBookChange(trx, `book_${section}`, null, "reset to how it was set up", by);
  });
  clearBookConfigCache();
}
