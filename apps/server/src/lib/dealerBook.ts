import { autoAliasLookup, nameMerger } from "./dealerNameMerge";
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
//   vehicle.dealer_id (+ dealer_link: 'auction' | 'alias' | 'alias_auto')  which dealer bought the car ('alias_auto': a
//                                                       spelling that differs only by punctuation, lib/dealerNameMerge.ts).
//                 vehicle.sold_to is never touched; it stays exactly as the sheet / feeds wrote it.
//
// LINKING A CAR (relinkDealerCars, after each pull, each alias change and before the Dealers tab
// reads the book)
//   1. The Auction sold it: the car is the current row for its VIN, the Auction's sale of it stands,
//      it is one of our own cars, and the buying dealership is in the dealer table -> that dealer.
//   2. Otherwise its SOLD TO, folded, is an alias -> that dealer.
//   3. Otherwise no dealer: the Dealers tab groups it by its SOLD TO name exactly as before.
// Suggestions on the matching screen are never linked by themselves; a person decides.
//
// SHARED AUCTION NAMES (Michael, 2026-11-10: auto-linking on the first pull is liked, "but what if two
// or more dealers are very close in spelling but slightly off — what happens?")
//   - Exactly the same name (after the fold) on one Auction dealer: that name is its alias, so sheet
//     cars with that SOLD TO link by themselves. Unchanged.
//   - Exactly the same name on two or more Auction dealers, not linked yet: no 'auction' alias for any
//     of them, so nothing links by that name; the Match screen lists those cars with every dealer that
//     has the name, and a person picks.
//   - Already linked, then a second Auction dealer gets the same name: the link and its cars are KEPT
//     (Michael: "be careful if cars are already linked"; a pull never removes a link) and flagged
//     "Needs a check: two Auction dealers share this name" on the Match screen and the duplicates report.
//
// NOTHING IS DELETED (Michael, 2026-11-10: "make deletes on these tables very intentional and warn,
// warn, warn"). A dealer gone from the Auction is kept and marked not active. Unlinking a name (and
// with it a local dealer left with no names) needs the exact name typed and a reason, is refused
// with the impact (409) otherwise, archives the row (archived_at / archived_by / archive_reason)
// instead of deleting it, is logged with the reason, and can be restored from Linked names.
//   - Close but not the same ("77SUBARU" vs "77 Subaru"): never linked by itself. It is only a
//     suggestion on the Match screen.
//   Cars the Auction itself sold (rule 1 above) still link to the exact buying dealership by its id.
//
// SALES PER DEALER (to judge duplicates, Michael: "check if one has sales or not"): the Auction sends
// its own counts per dealership (completed purchases, all purchase orders, last purchase, cars it sold
// through us); Stock Data adds its own book counts (linked cars, sold, owed) when it shows them.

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
    ALTER TABLE dealer
      ADD COLUMN IF NOT EXISTS auction_purchase_count integer,
      ADD COLUMN IF NOT EXISTS auction_purchase_count_all integer,
      ADD COLUMN IF NOT EXISTS auction_last_purchase_at timestamptz,
      ADD COLUMN IF NOT EXISTS auction_vehicles_sold_count integer,
      ADD COLUMN IF NOT EXISTS archived_at timestamptz,
      ADD COLUMN IF NOT EXISTS archived_by text,
      ADD COLUMN IF NOT EXISTS archive_reason text;
    ALTER TABLE dealer_alias
      ADD COLUMN IF NOT EXISTS archived_at timestamptz,
      ADD COLUMN IF NOT EXISTS archived_by text,
      ADD COLUMN IF NOT EXISTS archive_reason text;
    ALTER TABLE dealer_change ADD COLUMN IF NOT EXISTS reason text;
    -- a name is unique among the live links only; archived ones are kept so they can be restored
    ALTER TABLE dealer_alias DROP CONSTRAINT IF EXISTS dealer_alias_alias_key;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_dealer_alias_live ON dealer_alias(alias) WHERE archived_at IS NULL;
  `);
  ensured = true;
}

export async function dealerCount(): Promise<number> {
  await ensureDealerTables();
  const r = await db("dealer").whereNull("archived_at").count<{ n: string }[]>("id as n");
  return Number(r[0]?.n || 0);
}

async function logChange(
  q: Knex | Knex.Transaction,
  entry: { by: string; action: string; dealerId?: string | null; dealerName?: string | null; alias?: string | null; detail?: string | null; reason?: string | null },
): Promise<void> {
  await q("dealer_change").insert({
    by: entry.by,
    action: entry.action,
    dealer_id: entry.dealerId ?? null,
    dealer_name: entry.dealerName ?? null,
    alias: entry.alias ?? null,
    detail: entry.detail ?? null,
    reason: entry.reason ?? null,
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
  // an older Auction does not send these; they are stored as unknown (null), not zero
  purchaseOrderCount?: number;
  purchaseOrderCountAll?: number;
  lastPurchaseAt?: string | null;
  vehiclesSoldCount?: number;
}

export interface DealerPullResult {
  supported: boolean; // false: this Auction does not send dealers yet (404)
  dealers: number;
  added: number;
  updated: number;
  gone: number;
  aliasesAdded: number;
  aliasClashes: number; // the Auction's name is already another dealer's alias
  sharedNames: number; // names two or more Auction dealers have
  sharedHeldBack: number; // ...not linked yet: never linked by the pull
  sharedNeedsCheck: number; // ...already linked: link kept, flagged "Needs a check"
  link: RelinkResult | null;
}

const countOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : null);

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
    return { supported: false, dealers: 0, added: 0, updated: 0, gone: 0, aliasesAdded: 0, aliasClashes: 0, sharedNames: 0, sharedHeldBack: 0, sharedNeedsCheck: 0, link: null };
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
      auction_purchase_count: countOrNull(d.purchaseOrderCount),
      auction_purchase_count_all: countOrNull(d.purchaseOrderCountAll),
      auction_last_purchase_at: when(d.lastPurchaseAt),
      auction_vehicles_sold_count: countOrNull(d.vehiclesSoldCount),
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
          "auction_purchase_count", "auction_purchase_count_all", "auction_last_purchase_at", "auction_vehicles_sold_count",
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

    // The Auction's own name is an alias of its dealer, but only when no other dealer on the Auction
    // has the same name. A shared name that is not linked yet stays unlinked (the Match screen shows
    // its cars with every dealer that has the name). A pull NEVER removes a link (Michael, 2026-11-10:
    // "be careful if cars are already linked"): a name that is already linked and then becomes shared
    // keeps its link and is flagged "Needs a check" on the Match screen and in the duplicates report.
    const ids = new Map<string, string>(
      (await trx("dealer").whereNotNull("auction_dealership_id").select("id", "auction_dealership_id")).map((r) => [
        String(r.auction_dealership_id),
        r.id,
      ]),
    );
    const onAuction = new Map<string, number>();
    for (const r of rows) {
      const alias = foldDealerName(r.name);
      if (alias) onAuction.set(alias, (onAuction.get(alias) || 0) + 1);
    }
    const shared = Array.from(onAuction.entries())
      .filter(([, n]) => n > 1)
      .map(([alias]) => alias);
    const live = await trx("dealer_alias as a").join("dealer as d", "d.id", "a.dealer_id").whereNull("a.archived_at").select("a.alias", "a.dealer_id", "d.name as dealer_name");
    const aliasOwner = new Map<string, string>(live.map((a) => [a.alias, a.dealer_id]));
    // warn once per name when a linked name becomes shared
    const sharedLinked = live.filter((a) => (onAuction.get(a.alias) || 0) > 1);
    if (sharedLinked.length) {
      const warned = new Set(
        (await trx("dealer_change").where({ action: "needs check" }).whereIn("alias", sharedLinked.map((a) => a.alias)).select("alias")).map((r) => r.alias),
      );
      for (const a of sharedLinked) {
        if (warned.has(a.alias)) continue;
        await logChange(trx, {
          by: `auction feed (${by})`,
          action: "needs check",
          dealerId: a.dealer_id,
          dealerName: a.dealer_name,
          alias: a.alias,
          detail: `${onAuction.get(a.alias)} dealers on the Auction now have this name. The link and its cars were kept; check it is the right dealer.`,
        });
      }
    }
    const newAliases: { dealer_id: string; alias: string; source: AliasSource; created_by: string }[] = [];
    let aliasClashes = 0;
    for (const r of rows) {
      const dealerId = ids.get(r.auction_dealership_id);
      const alias = foldDealerName(r.name);
      if (!dealerId || !alias) continue;
      const owner = aliasOwner.get(alias);
      if (!owner && (onAuction.get(alias) || 0) > 1) continue; // shared and not linked yet: held back
      if (owner === dealerId) continue;
      if (owner) {
        if ((onAuction.get(alias) || 0) < 2) aliasClashes += 1; // a shared one is counted as needing a check instead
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
        detail:
          `${rows.length} dealers from the Auction: ${added} new, ${gone} gone (kept, marked not active), ${newAliases.length} names added` +
          (sharedLinked.length ? `; ${sharedLinked.length} linked names need a check (shared on the Auction)` : ""),
      });
    }
    return {
      added,
      updated,
      gone,
      aliasesAdded: newAliases.length,
      aliasClashes,
      sharedNames: shared.length,
      sharedHeldBack: shared.filter((a) => !aliasOwner.has(a)).length,
      sharedNeedsCheck: sharedLinked.length,
    };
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
    db("dealer_alias").whereNull("archived_at").select("alias", "dealer_id"),
    db("vehicle").select("id", "vin", "sold_to", "dealer_id", "dealer_link"),
    db("auction_sale")
      .where({ own_stock: true, sale_stands: true })
      .whereNotNull("buyer_dealership_id")
      .select("vin", "base_vin", "buyer_dealership_id", db.raw("to_char(po_date, 'YYYY-MM-DD') as po_date")),
    loadBook(),
  ]);
  const byAuctionId = new Map<string, string>(dealers.filter((d) => d.auction_dealership_id).map((d) => [String(d.auction_dealership_id), d.id]));
  const byAlias = new Map<string, string>(aliases.map((a) => [a.alias, a.dealer_id]));
  // titles-dealers-reps package (2026-12-04): a spelling that differs only by spaces / punctuation / capitals takes the
  // link of the linked spelling (Settings > Book Rules; lib/dealerNameMerge.ts)
  const autoAlias = autoAliasLookup(aliases, await nameMerger(cars.map((c) => c.sold_to)));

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
      if (!dealerId && alias) {
        dealerId = autoAlias(alias);
        link = dealerId ? "alias_auto" : null;
      }
    }
    if (link === "auction") out.byAuction += 1;
    else if (link === "alias" || link === "alias_auto") out.byAlias += 1;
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
  auction: AuctionActivity | null; // null: a local dealer, or an Auction that did not send the numbers
}

// The Auction's own numbers for a dealership (see the header)
export interface AuctionActivity {
  purchases: number;
  purchasesAll: number;
  lastPurchaseAt: string | null;
  vehiclesSold: number;
}

const toActivity = (r: Record<string, any>): AuctionActivity | null =>
  r.auction_purchase_count === null || r.auction_purchase_count === undefined
    ? null
    : {
        purchases: Number(r.auction_purchase_count) || 0,
        purchasesAll: Number(r.auction_purchase_count_all) || 0,
        lastPurchaseAt: r.auction_last_purchase_at ? new Date(r.auction_last_purchase_at).toISOString() : null,
        vehiclesSold: Number(r.auction_vehicles_sold_count) || 0,
      };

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
  auction: toActivity(r),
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
  const ss = squash(sheetName);
  return candidateSimilarity({ words: words(sheetName), squashed: ss, grams: bigrams(ss) }, c);
}

// The same score with the sheet side already prepared (the duplicates report compares every pair)
function candidateSimilarity(s: Pick<Candidate, "words" | "squashed" | "grams">, c: Candidate): number {
  const sw = s.words;
  const ss = s.squashed;
  if (!sw.length || !ss) return 0;
  let hit = 0;
  for (const w of sw) {
    if (c.words.some((d) => d === w || (w.length >= 3 && d.startsWith(w)) || (d.length >= 4 && w.startsWith(d)))) hit += 1;
    else if (w.length >= 4 && c.squashed.includes(w)) hit += 1;
  }
  const wordScore = hit / sw.length;
  const charScore = dice(s.grams, ss.length, c.grams, c.squashed.length);
  const prefix = ss.length >= 4 && (c.squashed.startsWith(ss) || ss.startsWith(c.squashed)) ? 0.15 : 0;
  return Math.min(1, 0.55 * wordScore + 0.45 * charScore + prefix);
}

// ---------------------------------------------------------------------------------------------
// The matching screen

// A dealer's cars in Stock Data's own book (linked to the dealer by any rule)
export interface BookCounts {
  cars: number;
  sold: number;
  owedN: number;
  owedAmt: number;
}

export interface Suggestion {
  dealerId: string;
  name: string;
  city: string | null;
  state: string | null;
  score: number;
  auctionCars: number; // cars under this sheet name the Auction itself says it sold to this dealer
  sameName: boolean; // exactly this name on the Auction (a shared name: two or more dealers have it)
  active: boolean;
  auction: AuctionActivity | null;
  book: BookCounts;
}

export interface UnmatchedName {
  name: string; // folded
  spellings: string[];
  cars: number;
  owedN: number;
  owedAmt: number;
  // how many Auction dealers have exactly this name; 2 or more is a shared name, which never links
  // by itself (every one of them is in suggestions, first)
  sharedBy: number;
  suggestions: Suggestion[];
  skipped: { by: string | null; at: string } | null;
}

type BookCar = { id: string; sold_to: string | null; owed: boolean; sale_price: number | null; sale_date?: string | null };

function bookCountsByDealer(cars: BookCar[], dealerOf: (carId: string) => string | null | undefined): Map<string, BookCounts> {
  const out = new Map<string, BookCounts>();
  for (const c of cars) {
    const id = dealerOf(c.id);
    if (!id) continue;
    const b = out.get(id) || { cars: 0, sold: 0, owedN: 0, owedAmt: 0 };
    b.cars += 1;
    if (c.sale_date && c.sale_price !== null) b.sold += 1;
    if (c.owed) {
      b.owedN += 1;
      b.owedAmt += c.sale_price || 0;
    }
    out.set(id, b);
  }
  for (const b of out.values()) b.owedAmt = Math.round(b.owedAmt * 100) / 100;
  return out;
}
const NO_BOOK: BookCounts = { cars: 0, sold: 0, owedN: 0, owedAmt: 0 };

// Auction dealers (the ones on the Auction's current list) by their folded name
function auctionDealersByName<T extends { name: string; source: string; active: boolean }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const d of rows) {
    if (d.source !== "auction" || !d.active) continue;
    const k = foldDealerName(d.name);
    if (!k) continue;
    const list = m.get(k) || [];
    list.push(d);
    m.set(k, list);
  }
  return m;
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
  cars: number; // cars linked by this name (0 while archived)
  owedN: number;
  owedAmt: number;
  // 2 or more: that many Auction dealers have exactly this name; the link was kept, a person should check it
  sharedBy: number;
  archived: { at: string; by: string | null; reason: string | null; carsWaiting: number } | null;
}

export interface DealerMatching {
  dealers: { auction: number; local: number; active: number; lastPulledAt: string | null; sharedNames: number; needsCheck: number };
  cars: { byAuction: number; byAlias: number; unlinked: number };
  unmatched: UnmatchedName[];
  aliases: AliasRow[];
  recent: { at: string; by: string | null; action: string; dealerName: string | null; alias: string | null; detail: string | null; reason: string | null }[];
}

const DEALER_COLUMNS = [
  "id", "name", "city", "state", "source", "active", "pulled_at", "email", "billing_email", "archived_at",
  "auction_dealership_id", "auction_purchase_count", "auction_purchase_count_all", "auction_last_purchase_at", "auction_vehicles_sold_count",
];

export async function dealerMatching(cars: BookCar[]): Promise<DealerMatching> {
  await ensureDealerTables();
  const link = await relinkDealerCars();
  const [dealerRows, aliasRows, linked, skips, recent] = await Promise.all([
    db("dealer").select(DEALER_COLUMNS),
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

  const rowById = new Map(dealerRows.map((d) => [d.id, d]));
  const book = bookCountsByDealer(cars, (id) => linkedBy.get(id)?.dealer_id);
  const sameName = auctionDealersByName(dealerRows);
  const candidates = dealerRows.filter((d) => d.source === "auction").map(toCandidate);
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const unmatched: UnmatchedName[] = Array.from(groups.entries()).map(([name, g]) => {
    const evidence = auctionEvidence.get(name) || new Map<string, number>();
    const shared = sameName.get(name) || [];
    const sharedIds = new Set(shared.length > 1 ? shared.map((d) => d.id) : []);
    const scored = candidates
      .map((c) => {
        const auctionCars = evidence.get(c.id) || 0;
        const score = Math.min(1, nameSimilarity(name, c) + (auctionCars ? 0.3 : 0));
        return { c, score, auctionCars };
      })
      .filter((s) => !sharedIds.has(s.c.id) && (s.score >= 0.3 || s.auctionCars > 0))
      .sort((a, b) => b.auctionCars - a.auctionCars || b.score - a.score)
      .slice(0, 3);
    for (const [dealerId, n] of evidence) {
      // a dealer the Auction named but the similarity missed still shows
      if (!sharedIds.has(dealerId) && !scored.some((s) => s.c.id === dealerId) && byId.has(dealerId) && scored.length < 3) {
        scored.push({ c: byId.get(dealerId)!, score: 0, auctionCars: n });
      }
    }
    // a shared name: every dealer that has it, first, however many there are
    const all = [
      ...Array.from(sharedIds).map((id) => ({ c: byId.get(id)!, score: 1, auctionCars: evidence.get(id) || 0 })),
      ...scored,
    ].filter((s) => s.c);
    const skip = skipBy.get(name);
    return {
      name,
      spellings: Array.from(g.spellings).sort(),
      cars: g.cars,
      owedN: g.owedN,
      owedAmt: Math.round(g.owedAmt * 100) / 100,
      sharedBy: shared.length,
      suggestions: all.map((s) => {
        const row = rowById.get(s.c.id) || {};
        return {
          dealerId: s.c.id,
          name: s.c.name,
          city: s.c.city,
          state: s.c.state,
          score: Math.round(s.score * 100) / 100,
          auctionCars: s.auctionCars,
          sameName: sharedIds.has(s.c.id),
          active: !!row.active,
          auction: toActivity(row),
          book: book.get(s.c.id) || NO_BOOK,
        };
      }),
      skipped: skip ? { by: skip.skipped_by ?? null, at: new Date(skip.skipped_at).toISOString() } : null,
    };
  });
  unmatched.sort((a, b) => b.owedAmt - a.owedAmt || b.cars - a.cars || a.name.localeCompare(b.name));

  const impact = aliasCarImpact(cars, linked);
  const aliases: AliasRow[] = aliasRows
    .map((a) => {
      const live = !a.archived_at;
      const i = live ? impact.get(a.alias) : undefined;
      const shared = (sameName.get(a.alias) || []).length;
      return {
        id: a.id,
        alias: a.alias,
        source: a.source,
        dealerId: a.dealer_id,
        dealerName: a.dealer_name,
        dealerSource: a.dealer_source,
        createdBy: a.created_by ?? null,
        createdAt: new Date(a.created_at).toISOString(),
        cars: i?.cars || 0,
        owedN: i?.owedN || 0,
        owedAmt: i?.owedAmt || 0,
        sharedBy: live && shared > 1 ? shared : 0,
        archived: live
          ? null
          : {
              at: new Date(a.archived_at).toISOString(),
              by: a.archived_by ?? null,
              reason: a.archive_reason ?? null,
              carsWaiting: groups.get(a.alias)?.cars || 0,
            },
      };
    })
    // needs a check first, then the hand-made and local ones (the ones a person may want to undo), then
    // the busiest; archived ones last
    .sort(
      (a, b) =>
        (a.archived ? 1 : 0) - (b.archived ? 1 : 0) ||
        (b.sharedBy ? 1 : 0) - (a.sharedBy ? 1 : 0) ||
        (a.source === "auction" ? 1 : 0) - (b.source === "auction" ? 1 : 0) ||
        b.cars - a.cars ||
        a.alias.localeCompare(b.alias),
    );

  const pulled = dealerRows.map((d) => d.pulled_at).filter(Boolean).map((d) => new Date(d).getTime());
  return {
    dealers: {
      auction: dealerRows.filter((d) => d.source === "auction").length,
      local: dealerRows.filter((d) => d.source === "local" && !d.archived_at).length,
      active: dealerRows.filter((d) => d.source === "auction" && d.active).length,
      lastPulledAt: pulled.length ? new Date(Math.max(...pulled)).toISOString() : null,
      sharedNames: Array.from(sameName.values()).filter((l) => l.length > 1).length,
      needsCheck: aliases.filter((a) => a.sharedBy > 1).length,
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
      reason: r.reason ?? null,
    })),
  };
}

// Cars linked by each name (dealer_link 'alias'), with what is still owed on them
function aliasCarImpact(cars: BookCar[], linked: { id: string; sold_to: string | null; dealer_link: string | null }[]): Map<string, BookCounts> {
  const owedBy = new Map(cars.map((c) => [c.id, c]));
  const out = new Map<string, BookCounts>();
  for (const v of linked) {
    if (v.dealer_link !== "alias") continue;
    const name = foldDealerName(v.sold_to);
    if (!name) continue;
    const b = out.get(name) || { cars: 0, sold: 0, owedN: 0, owedAmt: 0 };
    const c = owedBy.get(v.id);
    b.cars += 1;
    if (c?.sale_date && c.sale_price !== null) b.sold += 1;
    if (c?.owed) {
      b.owedN += 1;
      b.owedAmt += c.sale_price || 0;
    }
    out.set(name, b);
  }
  for (const b of out.values()) b.owedAmt = Math.round(b.owedAmt * 100) / 100;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Dealer reports (on the Match dealer names page)
//
// Possible duplicate dealers on the Auction: Auction dealers whose names are the same or very close,
// so a person can see which one is really used and clean the other up on the Auction (Stock Data only
// reads dealers). Names are compared with the suggestions' scorer, both ways (the lower score counts),
// after taking off what only tells stores apart in a name: anything in brackets ("Roswell HYUNDAI
// (Roswell)"), and the dealer's own city or state at the very end ("Cardinaleway Acura Las Vegas" in
// Las Vegas). Two dealers whose cities are both known and differ are never paired (LaFontaine Chrysler
// Dodge Jeep Ram in Fenton and in Lansing are two stores). DUPLICATE_SCORE was picked on the 1,119 local
// dealers (production's copy, 2026-11-10): every pair at or above it is a plausible duplicate; the
// highest unrelated pair (two different Chrysler Dodge Jeep Ram stores) scored 0.84.
export const DUPLICATE_SCORE = 0.85;

function duplicateCore(d: { name: string; city: string | null; state: string | null }): string {
  let n = ` ${foldDealerName(d.name).replace(/\([^)]*\)/g, " ").replace(/[^A-Z0-9&]+/g, " ")} `.replace(/\s+/g, " ");
  const state = foldDealerName(d.state).replace(/[^A-Z]/g, "");
  if (state.length === 2 && n.endsWith(` ${state} `)) n = n.slice(0, -(state.length + 1));
  const city = foldDealerName(d.city).replace(/[^A-Z0-9]+/g, " ").trim();
  if (city && n.endsWith(` ${city} `) && n.length > city.length + 3) n = n.slice(0, -(city.length + 1));
  n = n.replace(/ OF $/, " ").trim();
  return n || foldDealerName(d.name);
}
const cityKey = (city: string | null): string => foldDealerName(city).replace(/[^A-Z]/g, "");

export interface ReportDealer {
  dealerId: string;
  auctionId: string | null;
  name: string;
  city: string | null;
  state: string | null;
  source: DealerSource;
  active: boolean;
  email: string | null;
  billingEmail: string | null;
  auction: AuctionActivity | null;
  book: BookCounts;
  auctionUrl: string | null; // the dealership's page on the Auction (AUCTION_WEB_URL), when set
}

export interface DuplicateGroup {
  sameName: boolean; // every member has exactly the same name (these never link by themselves)
  score: number; // the closest pair in the group
  withSales: number; // members with Auction purchases or cars in the book
  members: ReportDealer[];
  // a name two or more members share that was already linked before it became shared: the link and its
  // cars were kept; a person should check they sit under the right dealer
  needsCheck: { alias: string; dealerName: string; cars: number }[];
}

export interface DealerReports {
  duplicateScore: number;
  duplicates: DuplicateGroup[];
  noBillingEmail: {
    owing: ReportDealer[];
    all: ReportDealer[];
    // owed cars whose SOLD TO is not linked to any dealer: no billing email can be known for them
    unlinkedOwing: { names: number; cars: number; amount: number };
  };
}

export async function dealerReports(cars: BookCar[]): Promise<DealerReports> {
  await ensureDealerTables();
  await relinkDealerCars();
  const [dealerRows, linked, liveAliases] = await Promise.all([
    db("dealer").select(DEALER_COLUMNS),
    db("vehicle").whereNotNull("dealer_id").select("id", "dealer_id", "sold_to", "dealer_link"),
    db("dealer_alias as a").join("dealer as d", "d.id", "a.dealer_id").whereNull("a.archived_at").select("a.alias", "d.name as dealer_name"),
  ]);
  const aliasCars = aliasCarImpact(cars, linked);
  const liveAlias = new Map<string, string>(liveAliases.map((a) => [a.alias, a.dealer_name]));
  const sameName = auctionDealersByName(dealerRows);
  const dealerOf = new Map<string, string>(linked.map((c) => [c.id, c.dealer_id]));
  const book = bookCountsByDealer(cars, (id) => dealerOf.get(id));
  const web = (process.env.AUCTION_WEB_URL || "").trim().replace(/\/+$/, "");
  const toReport = (r: Record<string, any>): ReportDealer => ({
    dealerId: r.id,
    auctionId: r.auction_dealership_id ?? null,
    name: r.name,
    city: r.city ?? null,
    state: r.state ?? null,
    source: r.source,
    active: !!r.active,
    email: r.email ?? null,
    billingEmail: r.billing_email ?? null,
    auction: toActivity(r),
    book: book.get(r.id) || NO_BOOK,
    auctionUrl: web && r.auction_dealership_id ? `${web}/dashboard/dealerships/${encodeURIComponent(r.auction_dealership_id)}/edit` : null,
  });

  // duplicates: pairs above the score, joined into groups (A~B and B~C is one group)
  const auction = dealerRows.filter((d) => d.source === "auction" && d.active);
  const prepared = auction.map((d) => {
    const core = duplicateCore(d);
    return { d, core, city: cityKey(d.city), cand: toCandidate({ id: d.id, name: core, city: d.city, state: d.state }) };
  });
  const parent = prepared.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const best = new Map<number, number>();
  for (let i = 0; i < prepared.length; i++) {
    for (let j = i + 1; j < prepared.length; j++) {
      const a = prepared[i];
      const b = prepared[j];
      if (a.city && b.city && a.city !== b.city) continue;
      const score = a.core === b.core ? 1 : Math.min(candidateSimilarity(a.cand, b.cand), candidateSimilarity(b.cand, a.cand));
      if (score < DUPLICATE_SCORE) continue;
      const ra = find(i);
      const rb = find(j);
      const top = Math.max(score, best.get(ra) ?? 0, best.get(rb) ?? 0);
      if (ra !== rb) parent[rb] = ra;
      best.set(find(i), top);
    }
  }
  const groupsByRoot = new Map<number, number[]>();
  prepared.forEach((_, i) => {
    const r = find(i);
    groupsByRoot.set(r, [...(groupsByRoot.get(r) || []), i]);
  });
  const hasSales = (m: ReportDealer) => (m.auction?.purchases ?? 0) > 0 || m.book.cars > 0;
  const duplicates: DuplicateGroup[] = Array.from(groupsByRoot.entries())
    .filter(([, list]) => list.length > 1)
    .map(([root, list]) => {
      const members = list
        .map((i) => toReport(prepared[i].d))
        .sort((a, b) => (b.auction?.purchases ?? 0) - (a.auction?.purchases ?? 0) || b.book.cars - a.book.cars || a.name.localeCompare(b.name));
      const names = new Set(list.map((i) => foldDealerName(prepared[i].d.name)));
      const needsCheck = Array.from(names)
        .filter((n) => (sameName.get(n) || []).length > 1 && liveAlias.has(n))
        .map((n) => ({ alias: n, dealerName: liveAlias.get(n)!, cars: aliasCars.get(n)?.cars || 0 }));
      return {
        sameName: names.size === 1,
        score: Math.round((best.get(root) ?? 0) * 100) / 100,
        withSales: members.filter(hasSales).length,
        members,
        needsCheck,
      };
    })
    .sort(
      (a, b) =>
        (b.needsCheck.length ? 1 : 0) - (a.needsCheck.length ? 1 : 0) ||
        (b.withSales > 1 ? 1 : 0) - (a.withSales > 1 ? 1 : 0) ||
        b.members.reduce((s, m) => s + m.book.owedAmt, 0) - a.members.reduce((s, m) => s + m.book.owedAmt, 0) ||
        b.withSales - a.withSales ||
        b.score - a.score ||
        a.members[0].name.localeCompare(b.members[0].name),
    );

  // no billing email: every dealer in Stock Data without one; the owing ones first
  const noEmail = dealerRows
    .filter((r) => !r.archived_at && !String(r.billing_email ?? "").trim())
    .map(toReport)
    .sort((a, b) => b.book.owedAmt - a.book.owedAmt || b.book.cars - a.book.cars || a.name.localeCompare(b.name));
  const unlinkedNames = new Set<string>();
  let unlinkedCars = 0;
  let unlinkedAmt = 0;
  for (const c of cars) {
    if (!c.owed || dealerOf.has(c.id)) continue;
    const n = foldDealerName(c.sold_to);
    if (!n) continue;
    unlinkedNames.add(n);
    unlinkedCars += 1;
    unlinkedAmt += c.sale_price || 0;
  }

  return {
    duplicateScore: DUPLICATE_SCORE,
    duplicates,
    noBillingEmail: {
      owing: noEmail.filter((d) => d.book.owedN > 0),
      all: noEmail,
      unlinkedOwing: { names: unlinkedNames.size, cars: unlinkedCars, amount: Math.round(unlinkedAmt * 100) / 100 },
    },
  };
}

// Auction dealers for the Link picker (searched on the screen). Archived local dealers are left out.
export async function dealerChoices(): Promise<{ id: string; name: string; city: string | null; state: string | null; source: DealerSource; active: boolean }[]> {
  await ensureDealerTables();
  return db("dealer").whereNull("archived_at").select("id", "name", "city", "state", "source", "active").orderBy("name");
}

export class DealerMatchError extends Error {}

// What unlinking a name would do, sent back with a 409 when the request is not confirmed
export interface AliasImpact {
  aliasId: string;
  alias: string; // what must be typed to confirm
  dealerId: string;
  dealerName: string;
  dealerSource: DealerSource;
  cars: number;
  owedN: number;
  owedAmt: number;
  removesLocalDealer: boolean; // the local dealer has no other name, so it is archived with it
}

export class DealerConfirmNeeded extends Error {
  constructor(message: string, public impact: AliasImpact) {
    super(message);
  }
}

export async function linkName(name: string, dealerId: string, by: string): Promise<void> {
  await ensureDealerTables();
  const alias = foldDealerName(name);
  if (!alias) throw new DealerMatchError("A name is needed.");
  await db.transaction(async (trx) => {
    const dealer = await trx("dealer").where({ id: dealerId }).whereNull("archived_at").first();
    if (!dealer) throw new DealerMatchError("That dealer is not in Stock Data.");
    const have = await trx("dealer_alias").where({ alias }).whereNull("archived_at").first();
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
    if (await trx("dealer_alias").where({ alias }).whereNull("archived_at").first()) throw new DealerMatchError("That name is already linked to a dealer. Unlink it first.");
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

async function readImpact(q: Knex | Knex.Transaction, aliasId: string, cars: BookCar[]): Promise<{ row: Record<string, any>; impact: AliasImpact }> {
  const a = await q("dealer_alias as a")
    .join("dealer as d", "d.id", "a.dealer_id")
    .where("a.id", aliasId)
    .whereNull("a.archived_at")
    .first("a.*", "d.name as dealer_name", "d.source as dealer_source");
  if (!a) throw new DealerMatchError("That name is not linked (it may have been unlinked already).");
  const linked = await q("vehicle").where({ dealer_id: a.dealer_id, dealer_link: "alias" }).select("id", "sold_to", "dealer_link");
  const counts = aliasCarImpact(cars, linked).get(a.alias) || NO_BOOK;
  let removesLocalDealer = false;
  if (a.dealer_source === "local") {
    const others = await q("dealer_alias").where({ dealer_id: a.dealer_id }).whereNull("archived_at").whereNot({ id: a.id }).count<{ n: string }[]>("id as n");
    removesLocalDealer = Number(others[0]?.n || 0) === 0;
  }
  return {
    row: a,
    impact: {
      aliasId: a.id,
      alias: a.alias,
      dealerId: a.dealer_id,
      dealerName: a.dealer_name,
      dealerSource: a.dealer_source,
      cars: counts.cars,
      owedN: counts.owedN,
      owedAmt: counts.owedAmt,
      removesLocalDealer,
    },
  };
}

export async function aliasImpact(aliasId: string, cars: BookCar[]): Promise<AliasImpact> {
  await ensureDealerTables();
  return (await readImpact(db, aliasId, cars)).impact;
}

// Unlink a name. Never a delete: the link is archived (it can be restored from Linked names), and a
// local dealer left with no live name is archived with it. Refused unless `confirm` is the exact name
// and a reason of 5 or more characters is given (DealerConfirmNeeded carries the impact for the 409).
// The Auction's own names come back on the next pull, so they cannot be unlinked here.
export async function unlinkAlias(aliasId: string, by: string, confirm: string | undefined, reason: string | undefined, cars: BookCar[]): Promise<AliasImpact> {
  await ensureDealerTables();
  const done = await db.transaction(async (trx) => {
    const { row: a, impact } = await readImpact(trx, aliasId, cars);
    if (a.source === "auction") throw new DealerMatchError("This is the dealer's own name on the Auction; it comes back with every pull.");
    const why = String(reason ?? "").trim();
    if (foldDealerName(confirm) !== a.alias || why.length < 5) {
      throw new DealerConfirmNeeded(
        `Unlinking ${a.alias} moves ${impact.cars} car${impact.cars === 1 ? "" : "s"} off ${a.dealer_name}. Type the name exactly and give a reason (5 or more characters).`,
        impact,
      );
    }
    await trx("dealer_alias").where({ id: aliasId }).update({ archived_at: trx.fn.now(), archived_by: by, archive_reason: why });
    let detail = `${impact.cars} cars unlinked${impact.owedN ? `, ${impact.owedN} owed ($${Math.round(impact.owedAmt).toLocaleString()})` : ""}; archived, can be restored`;
    if (impact.removesLocalDealer) {
      await trx("dealer").where({ id: a.dealer_id }).update({ archived_at: trx.fn.now(), archived_by: by, archive_reason: why, updated_at: trx.fn.now() });
      detail += "; local dealer archived (no names left)";
    }
    await logChange(trx, { by, action: "unlink", dealerId: a.dealer_id, dealerName: a.dealer_name, alias: a.alias, detail, reason: why });
    return impact;
  });
  await relinkDealerCars();
  return done;
}

// Restore an archived link: the name links the same cars again (those still under that SOLD TO name).
// Refused when the name has been linked to a dealer since; unlink that one first.
export async function restoreAlias(aliasId: string, by: string): Promise<{ alias: string; dealerName: string }> {
  await ensureDealerTables();
  const out = await db.transaction(async (trx) => {
    const a = await trx("dealer_alias as a")
      .join("dealer as d", "d.id", "a.dealer_id")
      .where("a.id", aliasId)
      .first("a.*", "d.name as dealer_name", "d.archived_at as dealer_archived_at");
    if (!a) throw new DealerMatchError("That link is not in Stock Data.");
    if (!a.archived_at) throw new DealerMatchError("That name is already linked.");
    const live = await trx("dealer_alias as a").join("dealer as d", "d.id", "a.dealer_id").where("a.alias", a.alias).whereNull("a.archived_at").first("d.name");
    if (live) throw new DealerMatchError(`${a.alias} is linked to ${live.name} now. Unlink that first.`);
    await trx("dealer_alias").where({ id: aliasId }).update({ archived_at: null, archived_by: null, archive_reason: null });
    let detail = `restored (archived ${new Date(a.archived_at).toISOString().slice(0, 10)} by ${a.archived_by || "?"})`;
    if (a.dealer_archived_at) {
      await trx("dealer").where({ id: a.dealer_id }).update({ archived_at: null, archived_by: null, archive_reason: null, updated_at: trx.fn.now() });
      detail += "; local dealer restored";
    }
    await logChange(trx, { by, action: "restore", dealerId: a.dealer_id, dealerName: a.dealer_name, alias: a.alias, detail });
    return { alias: a.alias as string, dealerName: a.dealer_name as string };
  });
  await relinkDealerCars();
  return out;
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
