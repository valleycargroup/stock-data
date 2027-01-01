import { ensureCrmRecheckReady, recheckCrmChannels } from "./crmAutoAdd";
import { applyWholesaleCommissions } from "./wholesaleRates";
import { pullMinutesFor, startFeedSchedule } from "./pullMinutes";
import { pullD2dFromAuctionCopy, type D2dWriteResult } from "./auctionD2d";
import type { Knex } from "knex";
import { getSetting, poWinsSince, whoWinsOrder } from "./appSettings";
import { fetchAppLogins, saveAppLogins } from "./appLogins";
import db from "./db";
import { ensureAuctionFeedTables } from "./schema";
import { baseVin } from "./vin";
import { assertFeedNotPaused } from "./feedPause";
import { closeHeldExcept, decideKick, ensureCarResaleTable, noteResale, settleResales } from "./carResale";
import { ensureDealerTables, pullDealersFromAuction, type DealerPullResult } from "./dealerBook";
import {
  feedMayWrite,
  fieldSources,
  lastWrittenBy,
  ownerLabel,
  PO_FIRST,
  recentFeedChanges,
  recordChanges,
  sameValue,
  type Change,
  type FeedChangeRow,
} from "./vehicleChanges";

// Auction -> Stock Data (VB-811), the third live feed, and the first that WRITES the book.
//
// Stock Data is the source of truth (Michael, 2026-10-29: "stock data is the source of truth"),
// and a sale starts in the Auction, so the sale comes from there instead of being retyped into the
// spreadsheet. Stock Data asks the Auction for every sale (GET /api/integrations/stock-data/sales
// there, key in x-stock-data-api-key): one row per vehicle, its current purchase order.
//
// WHAT A PULL DOES
//   1. Replaces the copy (auction_sale) with what the Auction says now. Every pull is in feed_run.
//   2. Writes the sale onto the car in the book, for our own cars (seller is the house dealership)
//      whose sale still stands and whose PO is completed:
//        sale_price  final price + buy fee + transport, the transport only when we move the car
//                    (not "buyer responsible"). That is what the book's SALE PRICE is: checked
//                    against the 30 Sept book with production's POs for 22-29 Sept 2026, 95 of
//                    the 100 sales the book has fit it exactly; the other 5 look hand-adjusted.
//        sale_date   the PO date (90 of 100 equal; the rest a day or so apart).
//        buy_fee     the buy fee on the PO (97 of 100 equal).
//        sold_to     the buying dealership, ONLY when the book has none: the sheet keeps its own
//                    short names ("JAY HATFIELD CHEV GMC PITTS"), which other rules match on, so
//                    the Auction's full name goes in auction_buyer instead of replacing them.
//
// WHO WINS
//   - A blank in the book is filled.
//   - A value the Auction set before is kept up to date (the PO was corrected).
//   - Anything else that differs (keyed in the sheet, or edited by hand in Stock Data) is NOT
//     overwritten; it is listed on the Auction page. A person's edit always stands.
//   Every write is logged in vehicle_change (lib/vehicleChanges.ts).
//
// WHAT IT LEAVES ALONE
//   - Another dealer's car sold through the Auction (D2D): never into `vehicle`. Since 2026-11-10
//     it goes into the D2D book instead (lib/auctionD2d.ts: price, buy fee, parties, date; the
//     sale fee, goodwill, gross and net stay hand-entered).
//   - A sale undone in the Auction (vehicle no longer sold): listed, not cleared. Kicks and
//     buybacks are entered in Fleet Command (Darren, 2026-10-21), and a kicked car keeps its old
//     dealer in Stock Data until it is resold.
//   - A sale older than a buyback: after a buyback the current row is the BB row, and the
//     Auction's latest PO can still be the original sale, dated before the BB row was entered; it
//     belongs to the old row.
//   - A car sold again after a kick or buyback: lib/carResale.ts (the first sale's delivered / paid dates, and a
//     bought-back car's new sale, which waits for its BB record).
//   - Cars the Auction sold that the book does not have: listed (the purchase comes from the CRM).

export const AUCTION_FEED_SOURCE = "auction";
const LIST_CAP = 5000; // every row up to this, for the page's search and pages (was 200 until 2026-12-15)
const WRITTEN_FIELDS = ["sale_price", "sale_date", "buy_fee", "sold_to"] as const;
type WrittenField = (typeof WRITTEN_FIELDS)[number];

export function auctionConfig(): { baseUrl: string; apiKey: string } | null {
  const baseUrl = (process.env.AUCTION_BASE_URL || "").trim().replace(/\/+$/, "");
  const apiKey = (process.env.STOCKDATA_TO_AUCTION_API_KEY || "").trim();
  return baseUrl && apiKey ? { baseUrl, apiKey } : null;
}

interface AuctionFeedSale {
  purchaseOrderId: string;
  vehicleId: string | null;
  vin: string | null;
  stockNumber: string | null;
  vehicleTitle: string | null;
  poStatus: string | null;
  saleType: string | null;
  vehicleStatus: string | null;
  saleStands: boolean;
  location?: string | null; // as the Auction shows it (2026-12-15); missing from an older Auction
  driveway?: boolean | null; // the Auction lists it at Driveway Vehicles
  ownStock: boolean;
  sellerDealership: string | null;
  buyerDealershipId: string | null;
  buyerDealership: string | null;
  buyerName: string | null;
  representative: string | null;
  finalPrice: number | null;
  buyFee: number | null;
  transportCost: number | null;
  buyerResponsibleTransport: boolean;
  poDate: string | null;
  createdAt: string | null;
  purchaseOrdersForVehicle: number | null;
}

interface SaleRow {
  vin: string;
  base_vin: string;
  stock_number: string | null;
  vehicle_title: string | null;
  po_status: string | null;
  sale_stands: boolean;
  own_stock: boolean;
  buyer_dealership: string | null;
  final_price: string | null;
  buy_fee: string | null;
  transport_cost: string | null;
  buyer_responsible_transport: boolean;
  po_date: string | null;
}

interface BookRow {
  id: string;
  vin: string;
  purchase_date: string | null;
  sale_price: string | null;
  sale_date: string | null;
  buy_fee: string | null;
  sold_to: string | null;
  auction_buyer: string | null;
}

const num = (v: string | number | null | undefined): number | null =>
  v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const dateOnly = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};
const money = (n: number | null): string => (n === null ? "—" : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);

// What the book should say for this sale.
function bookValues(sale: SaleRow): Record<WrittenField, string | number | null> {
  const price = num(sale.final_price);
  const fee = num(sale.buy_fee) ?? 0;
  const transport = sale.buyer_responsible_transport ? 0 : num(sale.transport_cost) ?? 0;
  return {
    sale_price: price === null ? null : Math.round((price + fee + transport) * 100) / 100,
    sale_date: sale.po_date,
    buy_fee: num(sale.buy_fee),
    sold_to: sale.buyer_dealership?.trim() || null,
  };
}

const writable = (sale: SaleRow): boolean => sale.own_stock && sale.sale_stands && sale.po_status === "completed";

// Each base VIN's current row: the latest purchase_date, a tie going to the longer (more-BB) VIN,
// the same rule as lib/vin.ts currentVehicleForVin.
export async function loadBook(q: Knex | Knex.Transaction = db): Promise<Map<string, BookRow>> {
  const rows: BookRow[] = await q("vehicle").select(
    "id",
    "vin",
    "sale_price",
    "buy_fee",
    "sold_to",
    "auction_buyer",
    q.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
    q.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"),
  );
  const byBase = new Map<string, BookRow>();
  for (const row of rows) {
    const base = baseVin(row.vin);
    const have = byBase.get(base);
    const newer =
      !have ||
      (row.purchase_date || "") > (have.purchase_date || "") ||
      ((row.purchase_date || "") === (have.purchase_date || "") && row.vin.length > have.vin.length);
    if (newer) byBase.set(base, row);
  }
  return byBase;
}

// After a buyback the current row is the BB row, and a sale from before it was entered belongs to
// the original row (see the header). Only for BB rows: an ordinary car is often sold before its
// ENTER DATE (fleet and buy center cars sold the day they are bought; 11 of 100 in the week checked).
export const belongsToRow = (sale: Pick<SaleRow, "po_date">, row: Pick<BookRow, "vin" | "purchase_date">): boolean =>
  !/BB[2-9]{0,1}$/i.test(row.vin) || !row.purchase_date || !sale.po_date || sale.po_date >= row.purchase_date;

async function loadSales(q: Knex | Knex.Transaction = db): Promise<SaleRow[]> {
  return q("auction_sale").select(
    "vin",
    "base_vin",
    "stock_number",
    "vehicle_title",
    "po_status",
    "sale_stands",
    "own_stock",
    "buyer_dealership",
    "final_price",
    "buy_fee",
    "transport_cost",
    "buyer_responsible_transport",
    q.raw("to_char(po_date, 'YYYY-MM-DD') as po_date"),
  );
}

export interface AuctionPullResult {
  sales: number;
  carsUpdated: number;
  fieldsWritten: number;
  d2d?: D2dWriteResult | null;
  d2dError?: string | null;
  dealers?: DealerPullResult | null;
  dealersError?: string | null;
}

let pulling = false;

export async function pullAuction(triggeredBy: string): Promise<AuctionPullResult> {
  const config = auctionConfig();
  if (!config) throw new Error("The Auction feed is not set up on this server (address or key missing).");
  await assertFeedNotPaused("auction", "Auction");
  if (pulling) throw new Error("A pull from the Auction is already running.");
  pulling = true;

  await ensureAuctionFeedTables();
  await ensureDealerTables(); // feed_run.dealer_count
  await ensureCarResaleTable();
  const [run] = await db("feed_run").insert({ source: AUCTION_FEED_SOURCE, triggered_by: triggeredBy }).returning("id");
  const runId: string = typeof run === "object" ? run.id : run;

  try {
    const response = await fetch(`${config.baseUrl}/api/integrations/stock-data/sales`, {
      headers: { "x-stock-data-api-key": config.apiKey },
      signal: AbortSignal.timeout(120000),
    });
    if (!response.ok) throw new Error(`The Auction answered ${response.status}`);
    const body = (await response.json()) as { sales?: AuctionFeedSale[] };
    if (!Array.isArray(body.sales)) throw new Error("The Auction's answer had no sales list");

    const rows = body.sales
      .filter((s) => (s.vin || "").trim())
      .map((s) => ({
        purchase_order_id: s.purchaseOrderId,
        auction_vehicle_id: s.vehicleId,
        vin: s.vin!.trim().toUpperCase(),
        base_vin: baseVin(s.vin!),
        stock_number: s.stockNumber?.trim() || null,
        vehicle_title: s.vehicleTitle,
        po_status: s.poStatus,
        sale_type: s.saleType,
        vehicle_status: s.vehicleStatus,
        sale_stands: !!s.saleStands,
        own_stock: !!s.ownStock,
        location: s.location ?? null,
        driveway: typeof s.driveway === "boolean" ? s.driveway : null,
        seller_dealership: s.sellerDealership,
        buyer_dealership_id: s.buyerDealershipId,
        buyer_dealership: s.buyerDealership,
        buyer_name: s.buyerName,
        representative: s.representative,
        final_price: num(s.finalPrice),
        buy_fee: num(s.buyFee),
        transport_cost: num(s.transportCost),
        buyer_responsible_transport: !!s.buyerResponsibleTransport,
        po_date: dateOnly(s.poDate),
        po_created_at: s.createdAt,
        purchase_orders_for_vehicle: s.purchaseOrdersForVehicle,
      }));

    // The copy and the book change in one step, so a pull that fails half way leaves both as
    // they were.
    await ensureCrmRecheckReady();
    const written = await db.transaction(async (trx) => {
      await trx("auction_sale").del();
      for (let i = 0; i < rows.length; i += 200) await trx("auction_sale").insert(rows.slice(i, i + 200));
      const result = await writeSalesToBook(trx, runId, triggeredBy);
      // the Auction's Driveway Vehicles location can move a CRM-added car's channel (Book Rules; nothing by default)
      await recheckCrmChannels(trx, runId, `auction pull, ${triggeredBy}`);
      return result;
    });

    // the Auction's staff logins for People (lib/appLogins.ts); not fatal, and skipped by an older Auction
    try {
      const logins = await fetchAppLogins(config.baseUrl, config.apiKey);
      if (logins) await saveAppLogins(db, "auction", logins);
    } catch (error) {
      console.error("[auction-feed] logins failed:", error instanceof Error ? error.message : error);
    }

    // D2D sales into the D2D book (lib/auctionD2d.ts); a failure there is recorded, not fatal
    let d2d: D2dWriteResult | null = null;
    let d2dError: string | null = null;
    try {
      d2d = await pullD2dFromAuctionCopy();
    } catch (error) {
      d2dError = error instanceof Error ? error.message : String(error);
      console.error("[auction-feed] D2D failed:", d2dError);
    }

    // Dealerships into Stock Data's dealer table (lib/dealerBook.ts), then the cars re-linked. A
    // failure there is recorded, not fatal; an older Auction that does not send dealers (404) is fine.
    let dealers: DealerPullResult | null = null;
    let dealersError: string | null = null;
    try {
      dealers = await pullDealersFromAuction(config, triggeredBy);
    } catch (error) {
      dealersError = error instanceof Error ? error.message : String(error);
      console.error("[auction-feed] dealers failed:", dealersError);
    }

    // wholesale buyer / seller commission lines (lib/wholesaleRates.ts; Book Rules, off at first); not fatal
    try {
      await applyWholesaleCommissions();
    } catch (error) {
      console.error("[auction-feed] wholesale commission failed:", error instanceof Error ? error.message : error);
    }

    const problems = [d2dError ? `D2D: ${d2dError}` : null, dealersError ? `Dealers: ${dealersError}` : null].filter(Boolean).join("; ");
    await db("feed_run")
      .where({ id: runId })
      .update({
        finished_at: db.fn.now(),
        ok: true,
        vehicle_count: rows.length,
        book_changes: written.fieldsWritten,
        dealer_count: dealers?.supported ? dealers.dealers : null,
        error: problems || null,
      });
    return { sales: rows.length, ...written, d2d, d2dError, dealers, dealersError };
  } catch (error) {
    await db("feed_run")
      .where({ id: runId })
      .update({ finished_at: db.fn.now(), ok: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    pulling = false;
  }
}

// onlyCar: just that car's sale (a person said a held car was a kick), leaving every other car as it is.
async function writeSalesToBook(trx: Knex.Transaction, runId: string | null, by: string, onlyCar?: string): Promise<{ carsUpdated: number; fieldsWritten: number }> {
  // one after another: a transaction is one connection, and pg does not take queries in parallel on it
  const sales = await loadSales(trx);
  const book = await loadBook(trx);
  const sources = await fieldSources(trx, [...WRITTEN_FIELDS]);
  // Settings > Book Rules "Who wins when they disagree"; "The Auction's PO" puts the PO first for cars sold since it was turned on
  const whoOrder = await whoWinsOrder();
  const poSince = await poWinsSince();
  const order = whoOrder;
  const lastSent = order.last ? await lastWrittenBy(trx, "auction", WRITTEN_FIELDS) : new Map<string, string | null>();

  const changes: Change[] = [];
  const held: string[] = [];
  let carsUpdated = 0;
  for (const sale of sales) {
    if (!writable(sale)) continue;
    const row = book.get(sale.base_vin);
    if (!row || !belongsToRow(sale, row)) continue;
    if (onlyCar && row.id !== onlyCar) continue;

    const want = bookValues(sale);
    const owners = sources.get(row.id);
    const saleOrder = poSince && sale.po_date && String(sale.po_date).slice(0, 10) >= poSince ? PO_FIRST : order;
    const update: Record<string, unknown> = {};
    // the Auction owns the sale: the PO replaces a person's edit and the sheet's value (Book Rules); an override stays
    const mayWrite = (field: WrittenField) =>
      feedMayWrite(row[field], want[field], owners?.get(field), "auction", { order: saleOrder, lastSent: lastSent.has(`${row.id}:${field}`) ? lastSent.get(`${row.id}:${field}`) : undefined });
    // a later sale taking an earlier one's place: a bought-back car's waits for its BB record
    if (want.sale_date && mayWrite("sale_date") && (await noteResale(trx, row.id, { sale_date: String(want.sale_date), sold_to: want.sold_to as string | null })) === "hold") {
      held.push(row.id);
      continue;
    }
    for (const field of WRITTEN_FIELDS) {
      const next = want[field];
      const current = row[field];
      if (!mayWrite(field)) continue;
      update[field] = next;
      changes.push({ vehicleId: row.id, field, oldValue: current, newValue: next, source: "auction", by: `auction feed (${by})`, runId });
    }
    const buyer = sale.buyer_dealership?.trim() || null;
    if (buyer && !sameValue(row.auction_buyer, buyer)) update.auction_buyer = buyer;
    if (Object.keys(update).length) {
      await trx("vehicle").where({ id: row.id }).update({ ...update, updated_at: trx.fn.now() });
      if (Object.keys(update).some((f) => f !== "auction_buyer")) carsUpdated += 1;
    }
  }
  await recordChanges(trx, changes);
  if (!onlyCar) await closeHeldExcept(trx, held);
  await settleResales(trx, `auction feed (${by})`, runId);
  return { carsUpdated, fieldsWritten: changes.length };
}

/** A person says a car waiting for a BB record was a kick: its new sale is written on its own record now. */
export async function resaleWasKick(id: string, by: string): Promise<{ vehicleId: string } | null> {
  if (pulling) throw new Error("A pull from the Auction is running. Try again in a moment.");
  const hit = await decideKick(id, by);
  if (hit) await db.transaction((trx) => writeSalesToBook(trx, null, by, hit.vehicleId));
  return hit;
}

export interface AuctionDifference {
  vin: string;
  car: string;
  book: string;
  auction: string;
  owner: string;
}

export interface AuctionOnly {
  vin: string;
  car: string;
  stock: string | null;
  saleDate: string | null;
  salePrice: number | null;
  buyer: string | null;
}

export type AuctionChangeRow = FeedChangeRow;

export interface AuctionComparison {
  sales: number;
  ownStanding: number;
  d2d: number;
  pending: number;
  matched: number;
  notInBook: AuctionOnly[];
  undone: AuctionDifference[];
  priceDiffers: AuctionDifference[];
  dateDiffers: AuctionDifference[];
  feeDiffers: AuctionDifference[];
  recentChanges: AuctionChangeRow[];
  counts: Record<"notInBook" | "undone" | "priceDiffers" | "dateDiffers" | "feeDiffers", number>;
}

export async function compareAuctionWithBook(): Promise<AuctionComparison> {
  await ensureAuctionFeedTables();
  const [sales, book, sources] = await Promise.all([loadSales(), loadBook(), fieldSources(db, [...WRITTEN_FIELDS])]);

  const out: AuctionComparison = {
    sales: sales.length,
    ownStanding: 0,
    d2d: 0,
    pending: 0,
    matched: 0,
    notInBook: [],
    undone: [],
    priceDiffers: [],
    dateDiffers: [],
    feeDiffers: [],
    recentChanges: [],
    counts: { notInBook: 0, undone: 0, priceDiffers: 0, dateDiffers: 0, feeDiffers: 0 },
  };
  const add = <K extends keyof AuctionComparison["counts"]>(list: K, item: AuctionComparison[K][number]) => {
    out.counts[list] += 1;
    if (out[list].length < LIST_CAP) (out[list] as unknown[]).push(item);
  };

  for (const sale of sales) {
    if (!sale.own_stock) {
      out.d2d += 1;
      continue;
    }
    const row = book.get(sale.base_vin);
    const car = sale.vehicle_title || sale.vin;
    if (!sale.sale_stands) {
      // undone in the Auction while the book still shows it sold
      if (row && row.sale_price !== null && belongsToRow(sale, row)) {
        add("undone", {
          vin: row.vin,
          car,
          book: `sold ${row.sale_date ?? "(no date)"} for ${money(num(row.sale_price))}`,
          auction: "no longer sold",
          owner: "",
        });
      }
      continue;
    }
    if (sale.po_status !== "completed") {
      out.pending += 1;
      continue;
    }
    out.ownStanding += 1;
    const want = bookValues(sale);
    if (!row) {
      add("notInBook", { vin: sale.vin, car, stock: sale.stock_number, saleDate: sale.po_date, salePrice: num(want.sale_price), buyer: want.sold_to as string | null });
      continue;
    }
    if (!belongsToRow(sale, row)) continue;
    out.matched += 1;
    const owners = sources.get(row.id);
    const owner = (f: WrittenField) => ownerLabel(owners?.get(f));
    const where = { vin: row.vin, car };
    if (row.sale_price !== null && want.sale_price !== null && !sameValue(row.sale_price, want.sale_price)) {
      add("priceDiffers", {
        ...where,
        book: money(num(row.sale_price)),
        auction: `${money(num(want.sale_price))} (${money(num(sale.final_price))} + fee ${money(num(sale.buy_fee))}${sale.buyer_responsible_transport ? ", buyer moves it" : ` + transport ${money(num(sale.transport_cost))}`})`,
        owner: owner("sale_price"),
      });
    }
    if (row.sale_date && want.sale_date && row.sale_date !== want.sale_date) {
      add("dateDiffers", { ...where, book: row.sale_date, auction: String(want.sale_date), owner: owner("sale_date") });
    }
    if (row.buy_fee !== null && want.buy_fee !== null && !sameValue(row.buy_fee, want.buy_fee)) {
      add("feeDiffers", { ...where, book: money(num(row.buy_fee)), auction: money(num(want.buy_fee)), owner: owner("buy_fee") });
    }
  }

  out.notInBook.sort((a, b) => (b.saleDate || "").localeCompare(a.saleDate || ""));
  out.recentChanges = await recentFeedChanges(db, "auction");
  return out;
}

export interface AuctionFeedStatus {
  configured: boolean;
  pullMinutes: number;
  lastRun: {
    startedAt: string;
    finishedAt: string | null;
    ok: boolean | null;
    sales: number | null;
    bookChanges: number | null;
    triggeredBy: string | null;
    error: string | null;
  } | null;
  lastGoodRun: string | null;
}

// every 10 minutes unless the .env says otherwise (lib/pullMinutes.ts)
export const auctionPullMinutes = async (): Promise<number> => (await pullMinutesFor("auction")).minutes;

export async function auctionFeedStatus(): Promise<AuctionFeedStatus> {
  await ensureAuctionFeedTables();
  const last = await db("feed_run").where({ source: AUCTION_FEED_SOURCE }).orderBy("started_at", "desc").first();
  const good = await db("feed_run").where({ source: AUCTION_FEED_SOURCE, ok: true }).orderBy("started_at", "desc").first();
  return {
    configured: !!auctionConfig(),
    pullMinutes: await auctionPullMinutes(),
    lastRun: last
      ? {
          startedAt: new Date(last.started_at).toISOString(),
          finishedAt: last.finished_at ? new Date(last.finished_at).toISOString() : null,
          ok: last.ok,
          sales: last.vehicle_count,
          bookChanges: last.book_changes,
          triggeredBy: last.triggered_by,
          error: last.error,
        }
      : null,
    lastGoodRun: good ? new Date(good.finished_at || good.started_at).toISOString() : null,
  };
}

// The scheduled pull. On by default, every 10 minutes; AUCTION_PULL_MINUTES=0 turns it off. A failed
// pull is recorded in feed_run and tried again on the next tick; it never stops the server.
export function startAuctionSchedule(): void {
  startFeedSchedule("auction", "auction-feed", () => !!auctionConfig(), pullAuction);
}
