import { randomUUID } from "crypto";
import type { Knex } from "knex";
import db from "./db";
import {
  BOOK_SEED,
  BookConfigError,
  bcKindOf,
  channelById,
  channelByName,
  classifyStockDataRow,
  clearBookConfigCache,
  countsAs,
  expectedPack,
  loadBookConfig,
  logBookChange,
  marketContaining,
  marketWord,
  type BookChannel,
  type BookConfig,
  type BookMarket,
  type ChannelRule,
  type FleetAccount,
  type PackCell,
  type Section,
} from "./bookConfig";

// Book setup changes that touch cars are made on purpose, never by accident (Michael 2026-11-10: "be careful if
// cars are already linked; make deletes on these tables very intentional and warn, warn, warn").
//
// Every change - a save, a delete, "Reset to how it was set up", a Restore from the change log - is built here
// as the whole setup AFTER the change, in memory, first. Then:
//   1. impact: every car in the book is run through the setup before and after, and a car counts as affected
//      when its channel name, what its channel counts as, its channel being switched on/off, its market, its
//      expected pack, or the channel the next STOCK_DATA upload would give it changes. The STOCK_DATA upload
//      DOES rewrite the channel on cars already in the book (lib/ingestStockData.ts: channel is in its merge
//      columns, with no hand-edit protection), so upload rules and fleet accounts are checked against the cars
//      that came from the sheet (they keep the sheet's FLEET BC / FROM / ORIGIN / LOCATION / SOLD TO).
//      "Owed" is the sale price of the affected cars that are sold and not yet paid by the dealer (the
//      Dashboard's rule).
//   2. guard: a change that affects at least one car (and every change of the channel the apps add cars on) is
//      refused with 409 and the impact, unless the body carries `confirm` = the word shown (the channel / market
//      name, or the section's name) and a `reason` of 5+ characters.
//   3. apply: one writer turns "before -> after" into table writes, in one transaction. Nothing cars use is hard
//      deleted: a channel or market with cars can only be switched off.
//   4. log: app_setting_change keeps the reason, the impact and what the section looked like before (snapshot),
//      so the change log can put it back (Restore, guarded the same way). Rules and fleet accounts that are
//      removed live on in that snapshot, with who, when and why.

export const SECTION_WORD: Record<Section, string> = {
  channels: "Channels",
  markets: "Markets",
  pack: "Pack",
  rules: "Channel rules",
  fleet: "Fleet accounts",
  apps: "App channels",
};

export interface Impact {
  cars: number;
  owed: number;
  lines: string[];
}
export interface Plan {
  section: Section;
  after: BookConfig;
  word: string; // what must be typed to confirm
  always?: boolean; // guarded even with no car affected
  restoredFrom?: string;
  what?: string; // log prefix, e.g. "reset to how it was set up"
}

export class GuardRefused extends Error {
  constructor(public impact: Impact, public word: string, message: string) {
    super(message);
  }
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const plural = (n: number, w: string) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;

// ---------------------------------------------------------------- cars

interface Car {
  id: string;
  channel: string | null;
  location: string | null;
  pack_amount: string | null;
  pack_override: boolean;
  origin: string | null;
  sold_to: string | null;
  fleet_bc_raw: string | null;
  from_raw: string | null;
  created_by: string | null;
  sale_price: string | null;
  sale_date: string | null;
  dealer_paid_at: string | null;
}
async function loadCars(): Promise<Car[]> {
  return db("vehicle").select("id", "channel", "location", "pack_amount", "pack_override", "origin", "sold_to", "fleet_bc_raw", "from_raw", "created_by", "sale_price", "sale_date", "dealer_paid_at");
}
// came from the sheet: it carries the sheet's FLEET BC / FROM, and was not added by the CRM
const fromSheet = (c: Car) => (c.fleet_bc_raw !== null || c.from_raw !== null) && c.created_by !== "crm feed";
// the STOCK_DATA columns the book keeps on each car
const SHEET_COLUMNS: Record<string, (c: Car) => string> = {
  "FLEET BC": (c) => c.fleet_bc_raw ?? "",
  FROM: (c) => c.from_raw ?? "",
  ORIGIN: (c) => c.origin ?? "",
  LOCATION: (c) => c.location ?? "",
  "SOLD TO": (c) => c.sold_to ?? "",
};
const sheetRow = (c: Car) => Object.fromEntries(Object.entries(SHEET_COLUMNS).map(([k, f]) => [k, f(c)]));
const isOwed = (c: Car) => !!c.sale_date && c.sale_price !== null && !c.dealer_paid_at;

// ---------------------------------------------------------------- impact

function tally(m: Map<string, number>, k: string) {
  m.set(k, (m.get(k) ?? 0) + 1);
}
const top = (m: Map<string, number>, n = 6) =>
  [...m.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${v.toLocaleString("en-US")} ${k}`)
    .join(", ") + (m.size > n ? ", …" : "");

export function computeImpact(before: BookConfig, after: BookConfig, cars: Car[]): Impact {
  const rename = new Map<string, string>();
  for (const b of before.channels) {
    const a = channelById(after, b.id);
    if (a && a.name !== b.name) rename.set(b.name, a.name);
  }
  const marketKey = (m: BookMarket | undefined) => (m ? `${m.id}|${marketWord(m)}|${m.state ?? ""}` : "other");
  const marketName = (m: BookMarket | undefined) => (m ? marketWord(m) : "Other");
  const chId = (cfg: BookConfig, name: string) => channelByName(cfg, name)?.id ?? `name:${name}`;
  const rulesChange = JSON.stringify([before.rules, before.uploadDefaultId, before.fleetAccounts.map((f) => [f.name, f.spellings])]) !==
    JSON.stringify([after.rules, after.uploadDefaultId, after.fleetAccounts.map((f) => [f.name, f.spellings])]);

  const affected = new Set<string>();
  const renamed = new Map<string, number>();
  const kind = new Map<string, number>();
  const onOff = new Map<string, number>();
  const market = new Map<string, number>();
  const pack = new Map<string, number>();
  let packRed = 0;
  let packClear = 0;
  const upload = new Map<string, number>();
  let sheetCars = 0;

  for (const c of cars) {
    const chB = c.channel;
    const chA = chB === null ? null : rename.get(chB) ?? chB;
    let hit = false;
    if (chB !== chA) {
      tally(renamed, `${chB} → ${chA}`);
      hit = true;
    }
    const kB = `${countsAs(before, chB) ?? "none"}/${bcKindOf(before, chB) ?? ""}`;
    const kA = `${countsAs(after, chA) ?? "none"}/${bcKindOf(after, chA) ?? ""}`;
    if (kB !== kA) {
      tally(kind, `on ${chA}: ${kB.replace("_", " ").replace(/\/$/, "")} → ${kA.replace("_", " ").replace(/\/$/, "")}`);
      hit = true;
    }
    const offB = channelByName(before, chB)?.active === false;
    const offA = channelByName(after, chA)?.active === false;
    if (offB !== offA) {
      tally(onOff, `on ${chA} (${offA ? "switched off: no longer offered on the car form" : "switched back on"})`);
      hit = true;
    }
    const mB = marketContaining(before, c.location);
    const mA = marketContaining(after, c.location);
    if (marketKey(mB) !== marketKey(mA)) {
      tally(market, mB && mA && mB.id === mA.id ? `${marketName(mA)}: renamed or new home state` : `${marketName(mB)} → ${marketName(mA)}`);
      hit = true;
    }
    if (!c.pack_override) {
      const pB = expectedPack(before, c.location, chB);
      const pA = expectedPack(after, c.location, chA);
      if (pB !== pA) {
        tally(pack, `${money(pB)} → ${money(pA)}`);
        const amt = c.pack_amount === null ? 0 : Number(c.pack_amount);
        if (amt === pB && amt !== pA) packRed++;
        if (amt !== pB && amt === pA) packClear++;
        hit = true;
      }
    }
    if (rulesChange && fromSheet(c)) {
      sheetCars++;
      const row = sheetRow(c);
      const uB = classifyStockDataRow(before, row);
      const uA = classifyStockDataRow(after, row);
      if (chId(before, uB) !== chId(after, uA)) {
        tally(upload, `${rename.get(uB) ?? uB} → ${uA}`);
        hit = true;
      }
    }
    if (hit) affected.add(c.id);
  }

  const lines: string[] = [];
  if (renamed.size) lines.push(`Renamed on the cars: ${top(renamed)}.`);
  if (kind.size) lines.push(`What the channel counts as changes (payroll gates, Buy Center board, market comparison): ${top(kind)}.`);
  if (onOff.size) lines.push(`Cars on a channel being switched on or off: ${top(onOff)}.`);
  if (market.size) lines.push(`Market changes (reports, filters, pack, the inbound-transport check): ${top(market)}.`);
  if (pack.size)
    lines.push(
      `Expected pack changes: ${top(pack)}${packRed ? `; ${plural(packRed, "car")} would turn red "doesn't match"` : ""}${packClear ? `; ${plural(packClear, "car")} would stop being red` : ""}. The pack on each car stays as typed.`,
    );
  if (upload.size)
    lines.push(
      `The next STOCK_DATA upload rewrites the channel on cars already in the book. Of the ${sheetCars.toLocaleString("en-US")} cars that came from the sheet, these would get a different channel: ${top(upload)}.`,
    );
  if (rulesChange) {
    const unknown = [...new Set(after.rules.map((r) => r.column_name).filter((col) => !(col in SHEET_COLUMNS)))];
    if (unknown.length) lines.push(`Rules on ${unknown.join(", ")} can't be checked against cars already in the book (the book doesn't keep that column); the next upload may change more cars.`);
  }
  const owed = cars.filter((c) => affected.has(c.id) && isOwed(c)).reduce((s, c) => s + Number(c.sale_price), 0);
  return { cars: affected.size, owed: Math.round(owed * 100) / 100, lines };
}

// ---------------------------------------------------------------- checks on the setup after the change

const lower = (s: string) => s.trim().toLowerCase();
function validate(before: BookConfig, after: BookConfig, cars: Car[]) {
  // channels
  const names = new Map<string, string>();
  for (const c of after.channels) {
    if (!c.name.trim()) throw new BookConfigError("A channel needs a name.");
    if (names.has(lower(c.name)) && names.get(lower(c.name)) !== c.id) throw new BookConfigError(`There is already a channel called "${c.name}".`);
    names.set(lower(c.name), c.id);
    if (c.counts_as === "buy_center" && !c.bc_kind) throw new BookConfigError("A Buy Center channel needs its Buy Center column: regular, fleet or driveway.");
  }
  const carsOn = (name: string) => cars.filter((c) => c.channel === name).length;
  const used = (id: string): string | null => {
    if (after.uploadDefaultId === id) return "the upload's \"anything else\" channel";
    if (after.crmChannelId === id) return "the channel CRM purchases are added on";
    if (after.buybackChannelId === id) return "the channel buyback records are added on";
    if (after.rules.some((r) => r.channel_id === id)) return "used by a channel rule for the upload";
    return null;
  };
  for (const b of before.channels) {
    const a = channelById(after, b.id);
    if (!a) {
      const n = carsOn(b.name);
      if (n > 0) throw new BookConfigError(`${plural(n, "car")} ${n === 1 ? "is" : "are"} on ${b.name}, so it can't be deleted. Switch it off instead.`);
      const u = used(b.id);
      if (u) throw new BookConfigError(`${b.name} is ${u}. Pick another channel there first.`);
    } else if (b.active && !a.active) {
      const u = used(b.id);
      if (u) throw new BookConfigError(`${b.name} is ${u}. Pick another channel there first.`);
    }
  }
  for (const r of after.rules) {
    if (!channelById(after, r.channel_id)) throw new BookConfigError("A rule points at a channel that is gone. Put the channel back (or pick another) first.");
    if (r.match !== "fleet_account" && !r.value) throw new BookConfigError(`The rule on ${r.column_name} needs the words to look for.`);
  }
  if (!channelById(after, after.uploadDefaultId)) throw new BookConfigError("Pick the channel for anything else.");
  const crm = channelById(after, after.crmChannelId);
  const bb = channelById(after, after.buybackChannelId);
  if (!crm || !bb) throw new BookConfigError("The channel the apps add cars on is gone. Pick another.");
  if ((after.crmChannelId !== before.crmChannelId || after.buybackChannelId !== before.buybackChannelId) && (!crm.active || !bb.active))
    throw new BookConfigError("Pick a channel that is switched on.");
  // markets
  const seen = new Map<string, string>();
  for (const m of after.markets) {
    if (lower(m.label) === "other" || lower(marketWord(m)) === "other") throw new BookConfigError('"Other" is what cars outside every market are called. Pick another label.');
    for (const k of [`n:${m.name.toUpperCase()}`, `l:${lower(m.label)}`]) {
      if (seen.has(k) && seen.get(k) !== m.id) throw new BookConfigError("Another market already has that name or label.");
      seen.set(k, m.id);
    }
  }
  for (const m of after.markets) {
    for (const sp of m.spellings) {
      const hit = after.markets.find((o) => o.id !== m.id && (o.name === sp || o.spellings.includes(sp)));
      if (hit) throw new BookConfigError(`"${sp}" already means ${hit.label}.`);
    }
  }
  for (const b of before.markets) {
    if (after.markets.some((m) => m.id === b.id)) continue;
    const n = cars.filter((c) => marketContaining(before, c.location)?.id === b.id).length;
    if (n > 0) throw new BookConfigError(`${plural(n, "car")} ${n === 1 ? "is" : "are"} in ${b.label}, so it can't be deleted. Switch it off instead.`);
  }
  // fleet accounts
  const fleetSeen = new Map<string, string>();
  for (const a of after.fleetAccounts) {
    if (after.fleetAccounts.filter((x) => x.name === a.name).length > 1) throw new BookConfigError(`${a.name} is listed twice.`);
    for (const w of [a.name, ...a.spellings]) {
      if (fleetSeen.has(w) && fleetSeen.get(w) !== a.name) throw new BookConfigError(`"${w}" is listed under both ${fleetSeen.get(w)} and ${a.name}.`);
      fleetSeen.set(w, a.name);
    }
  }
}

// ---------------------------------------------------------------- the words in the change log

const countsText = (c: Pick<BookChannel, "counts_as" | "bc_kind">) => `${c.counts_as.replace("_", " ")}${c.bc_kind ? `, ${c.bc_kind}` : ""}`;
const channelText = (c: BookChannel) => `${c.name} (counts as ${countsText(c)}, colour ${c.color}${c.active ? "" : ", off"}, #${c.sort_order})`;
const marketText = (m: BookMarket) => `${m.label} (${m.name}${m.state ? `, ${m.state}` : ""}${m.spellings.length ? `; also ${m.spellings.join(", ")}` : ""}${m.active ? "" : ", off"}, #${m.sort_order})`;
const ruleText = (cfg: BookConfig, r: Pick<ChannelRule, "column_name" | "match" | "value" | "channel_id">) =>
  `${r.column_name} ${r.match === "fleet_account" ? "is a fleet account" : `${r.match} ${r.value}`} → ${channelById(cfg, r.channel_id)?.name ?? "?"}`;
const packKey = (c: Pick<PackCell, "channel_id" | "market_id">) => `${c.channel_id}|${c.market_id ?? ""}`;

const sameChannel = (a: BookChannel, b: BookChannel) =>
  a.name === b.name && a.counts_as === b.counts_as && a.bc_kind === b.bc_kind && a.sort_order === b.sort_order && a.active === b.active && a.color === b.color && a.seed_key === b.seed_key;
const sameMarket = (a: BookMarket, b: BookMarket) =>
  a.name === b.name && a.label === b.label && JSON.stringify(a.spellings) === JSON.stringify(b.spellings) && a.state === b.state && a.sort_order === b.sort_order && a.active === b.active && a.seed_key === b.seed_key;

function touchedIds<T extends { id: string }>(before: T[], after: T[], same: (a: T, b: T) => boolean): string[] {
  const ids = new Set<string>();
  for (const b of before) {
    const a = after.find((x) => x.id === b.id);
    if (!a || !same(a, b)) ids.add(b.id);
  }
  for (const a of after) if (!before.some((x) => x.id === a.id)) ids.add(a.id);
  return [...ids];
}

function describe(cfg: BookConfig, other: BookConfig, section: Section): string {
  switch (section) {
    case "channels": {
      const ids = touchedIds(cfg.channels, other.channels, sameChannel);
      return ids.map((id) => (channelById(cfg, id) ? channelText(channelById(cfg, id) as BookChannel) : "—")).join("; ");
    }
    case "markets": {
      const ids = touchedIds(cfg.markets, other.markets, sameMarket);
      return ids.map((id) => cfg.markets.find((m) => m.id === id)).map((m) => (m ? marketText(m) : "—")).join("; ");
    }
    case "pack": {
      const a = new Map(cfg.pack.map((c) => [packKey(c), c.amount]));
      const b = new Map(other.pack.map((c) => [packKey(c), c.amount]));
      const parts: string[] = [];
      for (const k of new Set([...a.keys(), ...b.keys()])) {
        if (a.get(k) === b.get(k)) continue;
        const [ch, mk] = k.split("|");
        const label = `${channelById(cfg, ch)?.name ?? channelById(other, ch)?.name ?? "?"} ${mk ? (cfg.markets.find((m) => m.id === mk) ?? other.markets.find((m) => m.id === mk))?.label ?? "?" : "every other market"}`;
        parts.push(`${label} ${a.has(k) ? money(a.get(k) as number) : "—"}`);
      }
      if (cfg.packOther !== other.packOther) parts.push(`any other channel ${money(cfg.packOther)}`);
      return parts.join("; ");
    }
    case "rules":
      return [...cfg.rules.map((r, i) => `${i + 1}. ${ruleText(cfg, r)}`), `else ${channelById(cfg, cfg.uploadDefaultId)?.name}`].join("; ");
    case "fleet":
      return cfg.fleetAccounts.map((a) => `${a.name}${a.spellings.length ? ` (also ${a.spellings.join(", ")})` : ""}${a.loose.length ? ` [checks: ${a.loose.join(", ")}]` : ""}`).join("; ");
    case "apps":
      return `CRM purchases ${channelById(cfg, cfg.crmChannelId)?.name}; buybacks ${channelById(cfg, cfg.buybackChannelId)?.name}`;
  }
}

// what the section looked like before (only the rows that change, for channels and markets) - Restore puts it back
interface Snapshot {
  section: Section;
  channels?: BookChannel[];
  markets?: BookMarket[];
  absent?: string[]; // ids added by the change (Restore removes them, if nothing uses them)
  pack?: PackCell[];
  packOther?: number;
  rules?: ChannelRule[];
  uploadDefaultId?: string;
  fleetAccounts?: FleetAccount[];
  crmChannelId?: string;
  buybackChannelId?: string;
}
function snapshotOf(before: BookConfig, after: BookConfig, section: Section): Snapshot {
  switch (section) {
    case "channels": {
      const ids = touchedIds(before.channels, after.channels, sameChannel);
      return { section, channels: before.channels.filter((c) => ids.includes(c.id)), absent: ids.filter((id) => !channelById(before, id)) };
    }
    case "markets": {
      const ids = touchedIds(before.markets, after.markets, sameMarket);
      return { section, markets: before.markets.filter((m) => ids.includes(m.id)), absent: ids.filter((id) => !before.markets.some((m) => m.id === id)), pack: before.pack.filter((p) => p.market_id && ids.includes(p.market_id)) };
    }
    case "pack":
      return { section, pack: before.pack, packOther: before.packOther };
    case "rules":
      return { section, rules: before.rules, uploadDefaultId: before.uploadDefaultId };
    case "fleet":
      return { section, fleetAccounts: before.fleetAccounts };
    case "apps":
      return { section, crmChannelId: before.crmChannelId, buybackChannelId: before.buybackChannelId };
  }
}

// ---------------------------------------------------------------- the one writer: before -> after

async function putSetting(trx: Knex.Transaction, key: string, value: unknown) {
  await trx("book_setting").insert({ key, value: JSON.stringify(value) }).onConflict("key").merge();
}

async function apply(trx: Knex.Transaction, before: BookConfig, after: BookConfig) {
  const now = trx.fn.now();
  const chRow = (c: BookChannel) => ({ seed_key: c.seed_key, name: c.name, counts_as: c.counts_as, bc_kind: c.counts_as === "buy_center" ? c.bc_kind : null, sort_order: c.sort_order, active: c.active, color: c.color });
  const mkRow = (m: BookMarket) => ({ seed_key: m.seed_key, name: m.name, label: m.label, spellings: m.spellings, state: m.state, sort_order: m.sort_order, active: m.active });

  // channels: free the names being changed first (a swap must not trip the unique name), then write
  const chChanged = after.channels.filter((a) => {
    const b = channelById(before, a.id);
    return b && !sameChannel(a, b);
  });
  const chRenamed = chChanged.filter((a) => channelById(before, a.id)?.name !== a.name);
  for (const a of chRenamed) await trx("book_channel").where({ id: a.id }).update({ name: `__renaming__${a.id}`, seed_key: null });
  for (const a of chChanged) await trx("book_channel").where({ id: a.id }).update({ ...chRow(a), updated_at: now });
  for (const a of after.channels.filter((x) => !channelById(before, x.id))) await trx("book_channel").insert({ id: a.id, ...chRow(a) });
  if (chRenamed.length) {
    const pairs = chRenamed.map((a) => [channelById(before, a.id)?.name as string, a.name]);
    await trx("vehicle")
      .whereIn("channel", pairs.map((p) => p[0]))
      .update({ channel: trx.raw(`case channel ${pairs.map(() => "when ? then ?").join(" ")} end`, pairs.flat()), updated_at: now });
  }

  // markets
  const mkBefore = (id: string) => before.markets.find((m) => m.id === id);
  const mkChanged = after.markets.filter((a) => {
    const b = mkBefore(a.id);
    return b && !sameMarket(a, b);
  });
  for (const a of mkChanged.filter((x) => mkBefore(x.id)?.name !== x.name || mkBefore(x.id)?.seed_key !== x.seed_key))
    await trx("book_market").where({ id: a.id }).update({ name: `__renaming__${a.id}`, seed_key: null });
  for (const a of mkChanged) await trx("book_market").where({ id: a.id }).update({ ...mkRow(a), updated_at: now });
  for (const a of after.markets.filter((x) => !mkBefore(x.id))) await trx("book_market").insert({ id: a.id, ...mkRow(a) });

  // rules (before any channel is deleted: they point at channels)
  const ruleRows = (cfg: BookConfig) => JSON.stringify(cfg.rules.map((r) => [r.column_name, r.match, r.value, r.channel_id]));
  if (ruleRows(before) !== ruleRows(after)) {
    await trx("book_channel_rule").del();
    for (const [i, r] of after.rules.entries()) await trx("book_channel_rule").insert({ sort_order: i + 1, column_name: r.column_name, match: r.match, value: r.value, channel_id: r.channel_id });
  }
  if (before.uploadDefaultId !== after.uploadDefaultId) await putSetting(trx, "upload_default_channel", after.uploadDefaultId);

  // fleet accounts
  const fleetRows = (cfg: BookConfig) => JSON.stringify(cfg.fleetAccounts.map((f) => [f.name, f.spellings, f.loose]));
  if (fleetRows(before) !== fleetRows(after)) {
    await trx("book_fleet_account").del();
    for (const [i, f] of after.fleetAccounts.entries()) await trx("book_fleet_account").insert({ name: f.name, spellings: f.spellings, loose: f.loose, sort_order: i + 1 });
  }

  // pack: only cells whose channel and market are still there
  const cells = after.pack.filter((p) => channelById(after, p.channel_id) && (p.market_id === null || after.markets.some((m) => m.id === p.market_id)));
  const packRows = (xs: PackCell[]) => JSON.stringify(xs.map((p) => [packKey(p), Number(p.amount)]).sort());
  if (packRows(before.pack) !== packRows(cells)) {
    await trx("book_pack").del();
    if (cells.length) await trx("book_pack").insert(cells.map((p) => ({ channel_id: p.channel_id, market_id: p.market_id, amount: p.amount })));
  }
  if (before.packOther !== after.packOther) await putSetting(trx, "pack_other", after.packOther);

  if (before.crmChannelId !== after.crmChannelId) await putSetting(trx, "crm_channel", after.crmChannelId);
  if (before.buybackChannelId !== after.buybackChannelId) await putSetting(trx, "buyback_channel", after.buybackChannelId);

  // deletes last (validate() has refused any a car uses)
  const goneMarkets = before.markets.filter((b) => !after.markets.some((m) => m.id === b.id)).map((m) => m.id);
  if (goneMarkets.length) await trx("book_market").whereIn("id", goneMarkets).del();
  const goneChannels = before.channels.filter((b) => !channelById(after, b.id)).map((c) => c.id);
  if (goneChannels.length) await trx("book_channel").whereIn("id", goneChannels).del();
}

// ---------------------------------------------------------------- run a plan: preview, guard, apply, log

export interface RunOptions {
  preview?: boolean;
  confirm?: unknown;
  reason?: unknown;
  by: string | null;
}
export interface RunResult {
  impact: Impact;
  guarded: boolean;
  word: string;
  saved: boolean;
}

const norm = (s: unknown) => String(s ?? "").trim().toUpperCase();

export async function runPlan(before: BookConfig, plan: Plan, opts: RunOptions): Promise<RunResult> {
  const cars = await loadCars();
  validate(before, plan.after, cars);
  const impact = computeImpact(before, plan.after, cars);
  if (plan.section === "apps" && (before.crmChannelId !== plan.after.crmChannelId || before.buybackChannelId !== plan.after.buybackChannelId)) {
    impact.lines.push(
      `No car already in the book changes. From now on, cars the CRM adds start on ${channelById(plan.after, plan.after.crmChannelId)?.name} and Fleet Command buyback records on ${channelById(plan.after, plan.after.buybackChannelId)?.name}.`,
    );
  }
  const guarded = impact.cars > 0 || !!plan.always;
  const result: RunResult = { impact, guarded, word: plan.word, saved: false };
  if (opts.preview) return result;
  const reason = String(opts.reason ?? "").trim();
  if (guarded) {
    if (norm(opts.confirm) !== norm(plan.word)) throw new GuardRefused(impact, plan.word, `This changes ${plural(impact.cars, "car")}. Type ${plan.word} to confirm, and give a reason.`);
    if (reason.length < 5) throw new GuardRefused(impact, plan.word, "Give a reason (5 characters or more); it is kept in the change log.");
  }
  const oldText = describe(before, plan.after, plan.section);
  const newText = describe(plan.after, before, plan.section);
  const changed = oldText !== newText;
  await db.transaction(async (trx) => {
    await apply(trx, before, plan.after);
    if (changed || plan.what) {
      await logBookChange(trx, `book_${plan.section}`, oldText || "—", `${plan.what ? `${plan.what}: ` : ""}${newText || "—"}`, opts.by, {
        reason: reason || null,
        impact,
        snapshot: snapshotOf(before, plan.after, plan.section),
        restoredFrom: plan.restoredFrom ?? null,
      });
    }
  });
  clearBookConfigCache();
  result.saved = true;
  return result;
}

// ---------------------------------------------------------------- plans

const newId = () => randomUUID();

export function planReset(cfg: BookConfig, section: Section): Plan {
  const after = clone(cfg);
  const chBySeed = (k: string) => {
    const c = after.channels.find((x) => x.seed_key === k);
    if (!c) throw new BookConfigError(`The channel it was set up with ("${k}") is gone. Put the channels back first.`);
    return c.id;
  };
  const mkBySeed = (k: string) => {
    const m = after.markets.find((x) => x.seed_key === k);
    if (!m) throw new BookConfigError(`The market it was set up with ("${k}") is gone. Put the markets back first.`);
    return m.id;
  };
  switch (section) {
    case "channels": {
      for (const s of BOOK_SEED.channels) {
        const row = after.channels.find((c) => c.seed_key === s.seed_key);
        const clash = after.channels.find((c) => c.seed_key !== s.seed_key && lower(c.name) === lower(s.name));
        if (clash) throw new BookConfigError(`"${s.name}" is already used by another channel. Rename that one first.`);
        if (row) Object.assign(row, s);
        else after.channels.push({ ...s, id: newId() });
      }
      for (const c of after.channels) if (!c.seed_key) c.active = false;
      break;
    }
    case "markets": {
      for (const s of BOOK_SEED.markets) {
        const row = after.markets.find((m) => m.seed_key === s.seed_key) ?? after.markets.find((m) => m.name === s.name);
        if (row) Object.assign(row, s);
        else after.markets.push({ ...s, id: newId() });
      }
      for (const m of after.markets) if (!m.seed_key) m.active = false;
      break;
    }
    case "pack":
      after.pack = BOOK_SEED.pack.map((p) => ({ channel_id: chBySeed(p.channel), market_id: p.market ? mkBySeed(p.market) : null, amount: p.amount }));
      after.packOther = BOOK_SEED.packOther;
      break;
    case "rules":
      after.rules = BOOK_SEED.rules.map((r, i) => ({ id: newId(), sort_order: i + 1, column_name: r.column_name, match: r.match, value: r.value, channel_id: chBySeed(r.channel) }));
      after.uploadDefaultId = chBySeed(BOOK_SEED.uploadDefault);
      break;
    case "fleet":
      after.fleetAccounts = BOOK_SEED.fleet.map((f) => ({ ...f, id: newId(), spellings: [...f.spellings], loose: [...f.loose] }));
      break;
    case "apps":
      after.crmChannelId = chBySeed(BOOK_SEED.crm);
      after.buybackChannelId = chBySeed(BOOK_SEED.buyback);
      break;
  }
  return { section, after, word: SECTION_WORD[section], what: "reset to how it was set up", always: section === "apps" && (after.crmChannelId !== cfg.crmChannelId || after.buybackChannelId !== cfg.buybackChannelId) };
}

export interface ChangeRow {
  id: string;
  key: string;
  snapshot: Snapshot | null;
}
export async function loadChange(id: string): Promise<ChangeRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return (await db("app_setting_change").where({ id }).first("id", "key", "snapshot")) ?? null;
}

export function planRestore(cfg: BookConfig, row: ChangeRow): Plan {
  const snap = row.snapshot;
  if (!snap || !row.key.startsWith("book_")) throw new BookConfigError("This change can't be restored from here (it was made before Restore existed, or isn't a Book setup change).");
  const after = clone(cfg);
  switch (snap.section) {
    case "channels":
      for (const c of snap.channels ?? []) {
        const i = after.channels.findIndex((x) => x.id === c.id);
        if (i >= 0) after.channels[i] = c;
        else after.channels.push(c);
      }
      after.channels = after.channels.filter((c) => !(snap.absent ?? []).includes(c.id));
      break;
    case "markets":
      for (const m of snap.markets ?? []) {
        const i = after.markets.findIndex((x) => x.id === m.id);
        if (i >= 0) after.markets[i] = m;
        else after.markets.push(m);
      }
      after.markets = after.markets.filter((m) => !(snap.absent ?? []).includes(m.id));
      for (const p of snap.pack ?? []) if (!after.pack.some((x) => packKey(x) === packKey(p))) after.pack.push(p);
      break;
    case "pack":
      after.pack = snap.pack ?? [];
      after.packOther = snap.packOther ?? after.packOther;
      break;
    case "rules":
      after.rules = snap.rules ?? [];
      after.uploadDefaultId = snap.uploadDefaultId ?? after.uploadDefaultId;
      break;
    case "fleet":
      after.fleetAccounts = snap.fleetAccounts ?? [];
      break;
    case "apps":
      after.crmChannelId = snap.crmChannelId ?? after.crmChannelId;
      after.buybackChannelId = snap.buybackChannelId ?? after.buybackChannelId;
      break;
  }
  after.channels.sort((a, b) => a.sort_order - b.sort_order);
  after.markets.sort((a, b) => a.sort_order - b.sort_order);
  return { section: snap.section, after, word: SECTION_WORD[snap.section], restoredFrom: row.id, what: "restored", always: snap.section === "apps" };
}

export { loadBookConfig, newId };
