import type { Knex } from "knex";
import db from "./db";
import { ensureAuctionFeedTables, ensureVehicleSoldToColumn } from "./schema";
import { baseVin } from "./vin";
import { belongsToRow, loadBook } from "./auctionFeed";

// Stock Data's own dealer table (VB-811), copied one way from the Auction.
//
// Michael, 2026-11-10: dealers become a proper table with an id here, synced FROM the Auction (the
// Auction is the source of truth for dealerships; the CRM already syncs with it). One way: Stock
// Data never writes a dealer back. "We need the same, part if not more, of the dealerships that are
// in the Auction here." And on deploy nothing changes for anyone until dealers are pulled and
// matched: with no dealers, every screen shows exactly what it showed before.
//
// TABLES
//   dealer        one row per dealer. source 'auction' (copied from the Auction, keyed on
//                 auction_dealership_id) or 'local' (a sheet name a person kept as a dealer of
//                 our own, not on the Auction). Only what the Auction sent is stored.
//   dealer_alias  a name that means this dealer, folded (upper case, trimmed, spaces collapsed),
//                 unique. source 'auction' (the Auction's own name, added on every pull),
//                 'hand' (a person linked a sheet name) or 'sheet' (the sheet name a local dealer
//                 was made from).
//   dealer_name_skip  sheet names a person chose to leave for now on the matching screen.
//   dealer_change     who did what: links, unlinks, local dealers, skips, and each pull's summary.
//   vehicle.dealer_id (+ dealer_link: 'auction' | 'alias')  which dealer bought the car.
//                 vehicle.sold_to is never touched; it stays exactly as the sheet / feeds wrote it.
//
// LINKING A CAR (relinkDealerCars, after each pull, each alias change and before the Dealers tab
// reads the book)
//   1. The Auction sold it: the car is the current row for its VIN, the Auction's sale of it stands,
//      it is one of our own cars, and the buying dealership is in the dealer table -> that dealer.
//   2. Otherwise its SOLD TO, folded, is an alias -> that dealer.
//   3. Otherwise no dealer: the Dealers tab groups it by its SOLD TO name exactly as before.
// Suggestions on the matching screen are never linked by themselves; a person decides.

export type DealerSource = "auction" | "local";
export type AliasSource = "auction" | "hand" | "sheet";

// The alias fold: upper case, trimmed, inner spaces collapsed. (The Dealers tab's own grouping,
// dealerKey, is upper + trim only, and stays that way for cars without a dealer.)
export const foldDealerName = (name: unknown): string => String(name ?? "").trim().replace(/\s+/g, " ").toUpperCase();

let ensured = false;
export async function ensureDealerTables(): Promise<void> {
  if (ensured) return;
  await ensureVehicleSoldToColumn();
  await ensureAuctionFeedTables(); // feed_run, auction_sale
  await db.raw(`
    CREATE TABLE IF NOT EXISTS dealer (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      auction_dealership_id text UNIQUE,
      name text NOT NULL,
      city text,
      state text,
      phone text,
      email text,
      billing_contact text,
      billing_email text,
      active boolean NOT NULL DEFAULT true,
      source text NOT NULL CHECK (source IN ('auction', 'local')),
      auction_created_at timestamptz,
      auction_updated_at timestamptz,
      pulled_at timestamptz,
      created_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS dealer_alias (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      dealer_id uuid NOT NULL REFERENCES dealer(id) ON DELETE CASCADE,
      alias text NOT NULL UNIQUE,
      source text NOT NULL CHECK (source IN ('auction', 'hand', 'sheet')),
      created_by text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_dealer_alias_dealer ON dealer_alias(dealer_id);
    CREATE TABLE IF NOT EXISTS dealer_name_skip (
      alias text PRIMARY KEY,
      skipped_by text,
      skipped_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS dealer_change (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      at timestamptz NOT NULL DEFAULT now(),
      by text,
      action text NOT NULL,
      dealer_id uuid,
      dealer_name text,
      alias text,
      detail text
    );
    CREATE INDEX IF NOT EXISTS idx_dealer_change_at ON dealer_change(at DESC);
    ALTER TABLE vehicle
      ADD COLUMN IF NOT EXISTS dealer_id uuid REFERENCES dealer(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS dealer_link text;
    CREATE INDEX IF NOT EXISTS idx_vehicle_dealer_id ON vehicle(dealer_id);
    ALTER TABLE feed_run ADD COLUMN IF NOT EXISTS dealer_count integer;
  `);
  ensured = true;
}

export async function dealerCount(): Promise<number> {
  await ensureDealerTables();
  const r = await db("dealer").count<{ n: string }[]>("id as n");
  return Number(r[0]?.n || 0);
}

async function logChange(
  q: Knex | Knex.Transaction,
  entry: { by: string; action: string; dealerId?: string | null; dealerName?: string | null; alias?: string | null; detail?: string | null },
): Promise<void> {
  await q("dealer_change").insert({
    by: entry.by,
    action: entry.action,
    dealer_id: entry.dealerId ?? null,
    dealer_name: entry.dealerName ?? null,
    alias: entry.alias ?? null,
    detail: entry.detail ?? null,
  });
}

// ---------------------------------------------------------------------------------------------
// Pull from the Auction (called from lib/auctionFeed.ts pullAuction, so it runs on the same timer,
// ping and Pull now, and respects the Auction feed's pause).

interface AuctionFeedDealership {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  phone: string | null;
  email: string | null;
  billingContact: string | null;
  billingEmail: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface DealerPullResult {
  supported: boolean; // false: this Auction does not send dealers yet (404)
  dealers: number;
  added: number;
  updated: number;
  gone: number;
  aliasesAdded: number;
  aliasClashes: number; // the Auction's name is already another dealer's alias
  link: RelinkResult | null;
}

const blank = (v: unknown): string | null => {
  const t = String(v ?? "").trim();
  return t ? t : null;
};
const when = (v: unknown): Date | null => {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

export async function pullDealersFromAuction(config: { baseUrl: string; apiKey: string }, by: string): Promise<DealerPullResult> {
  await ensureDealerTables();
  const response = await fetch(`${config.baseUrl}/api/integrations/stock-data/dealerships`, {
    headers: { "x-stock-data-api-key": config.apiKey },
    signal: AbortSignal.timeout(60000),
  });
  if (response.status === 404) {
    return { supported: false, dealers: 0, added: 0, updated: 0, gone: 0, aliasesAdded: 0, aliasClashes: 0, link: null };
  }
  if (!response.ok) throw new Error(`The Auction answered ${response.status} for dealerships`);
  const body = (await response.json()) as { dealerships?: AuctionFeedDealership[] };
  if (!Array.isArray(body.dealerships)) throw new Error("The Auction's answer had no dealerships list");
  const incoming = body.dealerships.filter((d) => blank(d.id) && blank(d.name));

  const result = await db.transaction(async (trx) => {
    const existing = new Map<string, { id: string; name: string; active: boolean }>(
      (await trx("dealer").whereNotNull("auction_dealership_id").select("id", "auction_dealership_id", "name", "active")).map((r) => [
        String(r.auction_dealership_id),
        { id: r.id, name: r.name, active: r.active },
      ]),
    );
    let added = 0;
    let updated = 0;
    const seen = new Set<string>();
    const rows = incoming.map((d) => ({
      auction_dealership_id: String(d.id).trim(),
      name: String(d.name).trim(),
      city: blank(d.city),
      state: blank(d.state),
      phone: blank(d.phone),
      email: blank(d.email),
      billing_contact: blank(d.billingContact),
      billing_email: blank(d.billingEmail),
      active: true,
      source: "auction",
      auction_created_at: when(d.createdAt),
      auction_updated_at: when(d.updatedAt),
      pulled_at: trx.fn.now(),
      updated_at: trx.fn.now(),
    }));
    for (const r of rows) {
      seen.add(r.auction_dealership_id);
      if (existing.has(r.auction_dealership_id)) updated += 1;
      else added += 1;
    }
    for (let i = 0; i < rows.length; i += 200) {
      await trx("dealer")
        .insert(rows.slice(i, i + 200))
        .onConflict("auction_dealership_id")
        .merge([
          "name", "city", "state", "phone", "email", "billing_contact", "billing_email", "active",
          "auction_created_at", "auction_updated_at", "pulled_at", "updated_at",
        ]);
    }
    // gone from the Auction: kept (cars and aliases stay linked), marked not active. An empty list
    // never marks everything gone; that is more likely a fault than every dealer deleted.
    let gone = 0;
    if (rows.length) {
      const goneIds = Array.from(existing.entries())
        .filter(([auctionId, d]) => !seen.has(auctionId) && d.active)
        .map(([, d]) => d.id);
      if (goneIds.length) {
        gone = goneIds.length;
        await trx("dealer").whereIn("id", goneIds).update({ active: false, updated_at: trx.fn.now() });
      }
    }

    // the Auction's own name is an alias of its dealer (first come for a name two dealers share)
    const ids = new Map<string, string>(
      (await trx("dealer").whereNotNull("auction_dealership_id").select("id", "auction_dealership_id")).map((r) => [
        String(r.auction_dealership_id),
        r.id,
      ]),
    );
    const aliasOwner = new Map<string, string>((await trx("dealer_alias").select("alias", "dealer_id")).map((a) => [a.alias, a.dealer_id]));
    const newAliases: { dealer_id: string; alias: string; source: AliasSource; created_by: string }[] = [];
    let aliasClashes = 0;
    for (const r of rows) {
      const dealerId = ids.get(r.auction_dealership_id);
      const alias = foldDealerName(r.name);
      if (!dealerId || !alias) continue;
      const owner = aliasOwner.get(alias);
      if (owner === dealerId) continue;
      if (owner) {
        aliasClashes += 1;
        continue;
      }
      aliasOwner.set(alias, dealerId);
      newAliases.push({ dealer_id: dealerId, alias, source: "auction", created_by: `auction feed (${by})` });
    }
    for (let i = 0; i < newAliases.length; i += 500) await trx("dealer_alias").insert(newAliases.slice(i, i + 500));

    if (added || gone || newAliases.length) {
      await logChange(trx, {
        by: `auction feed (${by})`,
        action: "pull",
        detail: `${rows.length} dealers from the Auction: ${added} new, ${gone} gone, ${newAliases.length} names added`,
      });
    }
    return { added, updated, gone, aliasesAdded: newAliases.length, aliasClashes };
  });

  const link = await relinkDealerCars();
  return { supported: true, dealers: incoming.length, ...result, link };
}

// ---------------------------------------------------------------------------------------------
// Linking cars to dealers

export interface RelinkResult {
  byAuction: number;
  byAlias: number;
  unlinked: number;
  changed: number;
}

let relinking: Promise<RelinkResult> | null = null;

export function relinkDealerCars(): Promise<RelinkResult> {
  // one at a time; a second caller waits for the running one
  if (!relinking) relinking = doRelink().finally(() => (relinking = null));
  return relinking;
}

async function doRelink(): Promise<RelinkResult> {
  await ensureDealerTables();
  const [dealers, aliases, cars, sales, book] = await Promise.all([
    db("dealer").select("id", "auction_dealership_id"),
    db("dealer_alias").select("alias", "dealer_id"),
    db("vehicle").select("id", "vin", "sold_to", "dealer_id", "dealer_link"),
    db("auction_sale")
      .where({ own_stock: true, sale_stands: true })
      .whereNotNull("buyer_dealership_id")
      .select("vin", "base_vin", "buyer_dealership_id", db.raw("to_char(po_date, 'YYYY-MM-DD') as po_date")),
    loadBook(),
  ]);
  const byAuctionId = new Map<string, string>(dealers.filter((d) => d.auction_dealership_id).map((d) => [String(d.auction_dealership_id), d.id]));
  const byAlias = new Map<string, string>(aliases.map((a) => [a.alias, a.dealer_id]));

  // the Auction's buyer for each car it sold, onto the book's current row for that VIN
  const auctionBuyer = new Map<string, string>(); // vehicle id -> dealer id
  for (const s of sales) {
    const dealerId = byAuctionId.get(String(s.buyer_dealership_id));
    if (!dealerId) continue;
    const row = book.get(s.base_vin || baseVin(s.vin));
    if (!row || !belongsToRow(s, row)) continue;
    auctionBuyer.set(row.id, dealerId);
  }

  const out: RelinkResult = { byAuction: 0, byAlias: 0, unlinked: 0, changed: 0 };
  const updates: { id: string; dealer_id: string | null; dealer_link: string | null }[] = [];
  for (const car of cars) {
    let dealerId: string | null = auctionBuyer.get(car.id) ?? null;
    let link: string | null = dealerId ? "auction" : null;
    if (!dealerId) {
      const alias = foldDealerName(car.sold_to);
      dealerId = alias ? byAlias.get(alias) ?? null : null;
      link = dealerId ? "alias" : null;
    }
    if (link === "auction") out.byAuction += 1;
    else if (link === "alias") out.byAlias += 1;
    else if (foldDealerName(car.sold_to)) out.unlinked += 1;
    if ((car.dealer_id ?? null) !== dealerId || (car.dealer_link ?? null) !== link) updates.push({ id: car.id, dealer_id: dealerId, dealer_link: link });
  }
  if (updates.length) {
    await db.transaction(async (trx) => {
      for (let i = 0; i < updates.length; i += 500) {
        const chunk = updates.slice(i, i + 500);
        await trx.raw(
          `UPDATE vehicle v SET dealer_id = x.dealer_id::uuid, dealer_link = x.dealer_link
             FROM json_to_recordset(?::json) AS x(id uuid, dealer_id text, dealer_link text)
            WHERE v.id = x.id`,
          [JSON.stringify(chunk)],
        );
      }
    });
  }
  out.changed = updates.length;
  return out;
}

// ---------------------------------------------------------------------------------------------
// What the Dealers tab needs: the dealers that cars are linked to, and the sheet names under each.

export interface DealerInfo {
  id: string;
  name: string;
  source: DealerSource;
  active: boolean;
  city: string | null;
  state: string | null;
  phone: string | null;
  email: string | null;
  billingContact: string | null;
  billingEmail: string | null;
  pulledAt: string | null;
}

export const DEALER_KEY_PREFIX = "dealer:";
export const dealerGroupKey = (dealerId: string): string => `${DEALER_KEY_PREFIX}${dealerId}`;
export const dealerIdFromKey = (key: string): string | null => {
  if (!key.toLowerCase().startsWith(DEALER_KEY_PREFIX)) return null;
  const id = key.slice(DEALER_KEY_PREFIX.length).trim();
  return /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : null;
};

const toInfo = (r: Record<string, any>): DealerInfo => ({
  id: r.id,
  name: r.name,
  source: r.source,
  active: !!r.active,
  city: r.city ?? null,
  state: r.state ?? null,
  phone: r.phone ?? null,
  email: r.email ?? null,
  billingContact: r.billing_contact ?? null,
  billingEmail: r.billing_email ?? null,
  pulledAt: r.pulled_at ? new Date(r.pulled_at).toISOString() : null,
});

// Each car's dealer (only cars that have one) and the dealers involved. Nothing when no dealer has
// been pulled or made yet, so the Dealers tab reads the book exactly as before.
export async function dealerLinks(): Promise<{ byCar: Map<string, string>; dealers: Map<string, DealerInfo> } | null> {
  if ((await dealerCount()) === 0) return null;
  await relinkDealerCars(); // a sheet upload may have added or renamed SOLD TO since the last pull
  const cars = await db("vehicle").whereNotNull("dealer_id").select("id", "dealer_id");
  const byCar = new Map<string, string>(cars.map((c) => [c.id, c.dealer_id]));
  const ids = Array.from(new Set(byCar.values()));
  const rows = ids.length ? await db("dealer").whereIn("id", ids).select("*") : [];
  return { byCar, dealers: new Map(rows.map((r) => [r.id, toInfo(r)])) };
}

export async function dealerInfo(id: string): Promise<DealerInfo | null> {
  await ensureDealerTables();
  const r = await db("dealer").where({ id }).first();
  return r ? toInfo(r) : null;
}

// ---------------------------------------------------------------------------------------------
// Name similarity for the suggestions. Never used to link by itself.

const STOP = new Set(["OF", "THE", "AND", "&", "INC", "LLC", "CO", "CORP", "LTD"]);
const words = (name: string): string[] =>
  foldDealerName(name)
    .replace(/[^A-Z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !STOP.has(w));
const squash = (name: string): string => foldDealerName(name).replace(/[^A-Z0-9]+/g, "");

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) || 0) + 1);
  }
  return m;
}
function dice(a: Map<string, number>, aLen: number, b: Map<string, number>, bLen: number): number {
  if (aLen < 2 || bLen < 2) return 0;
  let both = 0;
  for (const [g, n] of a) both += Math.min(n, b.get(g) || 0);
  return (2 * both) / (aLen - 1 + (bLen - 1));
}

interface Candidate {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  words: string[];
  squashed: string;
  grams: Map<string, number>;
}

function toCandidate(d: { id: string; name: string; city: string | null; state: string | null }): Candidate {
  const s = squash(d.name);
  return { id: d.id, name: d.name, city: d.city, state: d.state, words: words(d.name), squashed: s, grams: bigrams(s) };
}

// 0..1. Sheet names are often shortened ("JAY HATFIELD CHEV GMC PITTS") or run together
// ("77SUBARU"), so a sheet word counts when a dealer word starts with it, or when it is a run of the
// dealer's name with the spaces taken out.
export function nameSimilarity(sheetName: string, c: Candidate): number {
  const sw = words(sheetName);
  const ss = squash(sheetName);
  if (!sw.length || !ss) return 0;
  let hit = 0;
  for (const w of sw) {
    if (c.words.some((d) => d === w || (w.length >= 3 && d.startsWith(w)) || (d.length >= 4 && w.startsWith(d)))) hit += 1;
    else if (w.length >= 4 && c.squashed.includes(w)) hit += 1;
  }
  const wordScore = hit / sw.length;
  const charScore = dice(bigrams(ss), ss.length, c.grams, c.squashed.length);
  const prefix = ss.length >= 4 && (c.squashed.startsWith(ss) || ss.startsWith(c.squashed)) ? 0.15 : 0;
  return Math.min(1, 0.55 * wordScore + 0.45 * charScore + prefix);
}

// ---------------------------------------------------------------------------------------------
// The matching screen

export interface Suggestion {
  dealerId: string;
  name: string;
  city: string | null;
  state: string | null;
  score: number;
  auctionCars: number; // cars under this sheet name the Auction itself says it sold to this dealer
}

export interface UnmatchedName {
  name: string; // folded
  spellings: string[];
  cars: number;
  owedN: number;
  owedAmt: number;
  suggestions: Suggestion[];
  skipped: { by: string | null; at: string } | null;
}

export interface AliasRow {
  id: string;
  alias: string;
  source: AliasSource;
  dealerId: string;
  dealerName: string;
  dealerSource: DealerSource;
  createdBy: string | null;
  createdAt: string;
  cars: number;
}

export interface DealerMatching {
  dealers: { auction: number; local: number; active: number; lastPulledAt: string | null };
  cars: { byAuction: number; byAlias: number; unlinked: number };
  unmatched: UnmatchedName[];
  aliases: AliasRow[];
  recent: { at: string; by: string | null; action: string; dealerName: string | null; alias: string | null; detail: string | null }[];
}

export async function dealerMatching(
  cars: { id: string; sold_to: string | null; owed: boolean; sale_price: number | null }[],
): Promise<DealerMatching> {
  await ensureDealerTables();
  const link = await relinkDealerCars();
  const [dealerRows, aliasRows, linked, skips, recent] = await Promise.all([
    db("dealer").select("id", "name", "city", "state", "source", "active", "pulled_at"),
    db("dealer_alias as a").join("dealer as d", "d.id", "a.dealer_id").select("a.*", "d.name as dealer_name", "d.source as dealer_source"),
    db("vehicle").whereNotNull("dealer_id").select("id", "sold_to", "dealer_id", "dealer_link"),
    db("dealer_name_skip").select("*"),
    db("dealer_change").orderBy("at", "desc").limit(30).select("*"),
  ]);
  const linkedBy = new Map(linked.map((c) => [c.id, c]));
  const skipBy = new Map(skips.map((s) => [s.alias, s]));

  // unmatched sheet names: cars with a SOLD TO and no dealer
  const groups = new Map<string, { spellings: Set<string>; cars: number; owedN: number; owedAmt: number }>();
  for (const c of cars) {
    const name = foldDealerName(c.sold_to);
    if (!name || linkedBy.has(c.id)) continue;
    const g = groups.get(name) || { spellings: new Set<string>(), cars: 0, owedN: 0, owedAmt: 0 };
    g.spellings.add(String(c.sold_to).trim());
    g.cars += 1;
    if (c.owed) {
      g.owedN += 1;
      g.owedAmt += c.sale_price || 0;
    }
    groups.set(name, g);
  }

  // evidence: the Auction itself sold cars under this sheet name to a dealer (but the name is not
  // an alias, so the car's other rows or other cars with that name are not linked)
  const auctionEvidence = new Map<string, Map<string, number>>(); // name -> dealer -> cars
  for (const c of linked) {
    if (c.dealer_link !== "auction") continue;
    const name = foldDealerName(c.sold_to);
    if (!name) continue;
    const m = auctionEvidence.get(name) || new Map<string, number>();
    m.set(c.dealer_id, (m.get(c.dealer_id) || 0) + 1);
    auctionEvidence.set(name, m);
  }

  const candidates = dealerRows.filter((d) => d.source === "auction").map(toCandidate);
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const unmatched: UnmatchedName[] = Array.from(groups.entries()).map(([name, g]) => {
    const evidence = auctionEvidence.get(name) || new Map<string, number>();
    const scored = candidates
      .map((c) => {
        const auctionCars = evidence.get(c.id) || 0;
        const score = Math.min(1, nameSimilarity(name, c) + (auctionCars ? 0.3 : 0));
        return { c, score, auctionCars };
      })
      .filter((s) => s.score >= 0.3 || s.auctionCars > 0)
      .sort((a, b) => b.auctionCars - a.auctionCars || b.score - a.score)
      .slice(0, 3);
    for (const [dealerId, n] of evidence) {
      // a dealer the Auction named but the similarity missed still shows
      if (!scored.some((s) => s.c.id === dealerId) && byId.has(dealerId) && scored.length < 3) scored.push({ c: byId.get(dealerId)!, score: 0, auctionCars: n });
    }
    const skip = skipBy.get(name);
    return {
      name,
      spellings: Array.from(g.spellings).sort(),
      cars: g.cars,
      owedN: g.owedN,
      owedAmt: Math.round(g.owedAmt * 100) / 100,
      suggestions: scored.map((s) => ({
        dealerId: s.c.id,
        name: s.c.name,
        city: s.c.city,
        state: s.c.state,
        score: Math.round(s.score * 100) / 100,
        auctionCars: s.auctionCars,
      })),
      skipped: skip ? { by: skip.skipped_by ?? null, at: new Date(skip.skipped_at).toISOString() } : null,
    };
  });
  unmatched.sort((a, b) => b.owedAmt - a.owedAmt || b.cars - a.cars || a.name.localeCompare(b.name));

  const carsByAlias = new Map<string, number>();
  for (const c of linked) {
    const name = foldDealerName(c.sold_to);
    if (name && c.dealer_link === "alias") carsByAlias.set(name, (carsByAlias.get(name) || 0) + 1);
  }
  const aliases: AliasRow[] = aliasRows
    .map((a) => ({
      id: a.id,
      alias: a.alias,
      source: a.source,
      dealerId: a.dealer_id,
      dealerName: a.dealer_name,
      dealerSource: a.dealer_source,
      createdBy: a.created_by ?? null,
      createdAt: new Date(a.created_at).toISOString(),
      cars: carsByAlias.get(a.alias) || 0,
    }))
    // the hand-made and local ones first (the ones a person may want to undo), then the busiest
    .sort((a, b) => (a.source === "auction" ? 1 : 0) - (b.source === "auction" ? 1 : 0) || b.cars - a.cars || a.alias.localeCompare(b.alias));

  const pulled = dealerRows.map((d) => d.pulled_at).filter(Boolean).map((d) => new Date(d).getTime());
  return {
    dealers: {
      auction: dealerRows.filter((d) => d.source === "auction").length,
      local: dealerRows.filter((d) => d.source === "local").length,
      active: dealerRows.filter((d) => d.source === "auction" && d.active).length,
      lastPulledAt: pulled.length ? new Date(Math.max(...pulled)).toISOString() : null,
    },
    cars: { byAuction: link.byAuction, byAlias: link.byAlias, unlinked: link.unlinked },
    unmatched,
    aliases,
    recent: recent.map((r) => ({
      at: new Date(r.at).toISOString(),
      by: r.by ?? null,
      action: r.action,
      dealerName: r.dealer_name ?? null,
      alias: r.alias ?? null,
      detail: r.detail ?? null,
    })),
  };
}

// Auction dealers for the Link picker (searched on the screen)
export async function dealerChoices(): Promise<{ id: string; name: string; city: string | null; state: string | null; source: DealerSource; active: boolean }[]> {
  await ensureDealerTables();
  return db("dealer").select("id", "name", "city", "state", "source", "active").orderBy("name");
}

export class DealerMatchError extends Error {}

export async function linkName(name: string, dealerId: string, by: string): Promise<void> {
  await ensureDealerTables();
  const alias = foldDealerName(name);
  if (!alias) throw new DealerMatchError("A name is needed.");
  await db.transaction(async (trx) => {
    const dealer = await trx("dealer").where({ id: dealerId }).first();
    if (!dealer) throw new DealerMatchError("That dealer is not in Stock Data.");
    const have = await trx("dealer_alias").where({ alias }).first();
    if (have) throw new DealerMatchError(have.dealer_id === dealerId ? "That name is already linked to this dealer." : "That name is already linked to another dealer. Unlink it first.");
    await trx("dealer_alias").insert({ dealer_id: dealerId, alias, source: "hand", created_by: by });
    await trx("dealer_name_skip").where({ alias }).del();
    await logChange(trx, { by, action: "link", dealerId, dealerName: dealer.name, alias });
  });
  await relinkDealerCars();
}

export async function keepAsLocalDealer(name: string, by: string): Promise<string> {
  await ensureDealerTables();
  const alias = foldDealerName(name);
  if (!alias) throw new DealerMatchError("A name is needed.");
  const id = await db.transaction(async (trx) => {
    if (await trx("dealer_alias").where({ alias }).first()) throw new DealerMatchError("That name is already linked to a dealer. Unlink it first.");
    const [row] = await trx("dealer").insert({ name: alias, source: "local", active: true, created_by: by }).returning("id");
    const dealerId: string = typeof row === "object" ? row.id : row;
    await trx("dealer_alias").insert({ dealer_id: dealerId, alias, source: "sheet", created_by: by });
    await trx("dealer_name_skip").where({ alias }).del();
    await logChange(trx, { by, action: "local dealer", dealerId, dealerName: alias, alias });
    return dealerId;
  });
  await relinkDealerCars();
  return id;
}

// Unlink a name. The Auction's own names come back on the next pull, so they cannot be unlinked here.
// A local dealer left with no name at all is removed (it has nothing else: no Auction record).
export async function unlinkAlias(aliasId: string, by: string): Promise<void> {
  await ensureDealerTables();
  await db.transaction(async (trx) => {
    const a = await trx("dealer_alias as a").join("dealer as d", "d.id", "a.dealer_id").where("a.id", aliasId).first("a.*", "d.name as dealer_name", "d.source as dealer_source");
    if (!a) throw new DealerMatchError("That name is not linked.");
    if (a.source === "auction") throw new DealerMatchError("This is the dealer's own name on the Auction; it comes back with every pull.");
    await trx("dealer_alias").where({ id: aliasId }).del();
    let detail: string | null = null;
    if (a.dealer_source === "local") {
      const left = await trx("dealer_alias").where({ dealer_id: a.dealer_id }).count<{ n: string }[]>("id as n");
      if (Number(left[0]?.n || 0) === 0) {
        await trx("vehicle").where({ dealer_id: a.dealer_id }).update({ dealer_id: null, dealer_link: null });
        await trx("dealer").where({ id: a.dealer_id }).del();
        detail = "local dealer removed (no names left)";
      }
    }
    await logChange(trx, { by, action: "unlink", dealerId: a.dealer_id, dealerName: a.dealer_name, alias: a.alias, detail });
  });
  await relinkDealerCars();
}

export async function setNameSkipped(name: string, skipped: boolean, by: string): Promise<void> {
  await ensureDealerTables();
  const alias = foldDealerName(name);
  if (!alias) throw new DealerMatchError("A name is needed.");
  await db.transaction(async (trx) => {
    if (skipped) {
      await trx("dealer_name_skip").insert({ alias, skipped_by: by }).onConflict("alias").merge(["skipped_by", "skipped_at"]);
    } else {
      await trx("dealer_name_skip").where({ alias }).del();
    }
    await logChange(trx, { by, action: skipped ? "skip" : "unskip", alias });
  });
}
