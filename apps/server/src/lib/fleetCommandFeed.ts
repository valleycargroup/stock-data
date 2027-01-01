import { pullMinutesFor, startFeedSchedule } from "./pullMinutes";
import { applyWholesaleCommissions } from "./wholesaleRates";
import { pullFleetCommandCosts, type CostPullResult } from "./fleetCommandCosts";
import type { Knex } from "knex";
import { getSetting, whoWinsOrder } from "./appSettings";
import { fetchAppLogins, saveAppLogins } from "./appLogins";
import db from "./db";
import {
  ensureFleetCommandTables,
  ensureVehicleAuditColumns,
  ensureVehicleChangeTables,
  ensureVehiclePayrollColumns,
  ensureVehicleSoldToColumn,
} from "./schema";
import { baseVin, buybackNumber } from "./vin";
import { earlierSales, ensureCarResaleTable, settleResales } from "./carResale";
import { channelName, loadBookConfig } from "./bookConfig";
import { assertFeedNotPaused } from "./feedPause";
import { feedMayWrite, fieldSources, lastWrittenBy, ownerLabel, recentFeedChanges, recordChanges, type Change, type FeedChangeRow } from "./vehicleChanges";

// Fleet Command -> Stock Data (VB-811), the first live feed.
//
// Fleet Command is the system that knows where a car physically is: on the
// ground, ready, delivered, kicked back, on its way back from a dealer.
// Until now that reached Stock Data only when somebody retyped it into the
// spreadsheet. Stock Data now asks Fleet Command directly
// (GET /api/integrations/stock-data/vehicles there) - a pull, like every
// other integration between these systems, so nothing has to be running on
// the other side for it to be safe to repeat.
//
// WHAT A PULL DOES. It replaces fleet_command_vehicle, a copy of what Fleet
// Command said, and writes ONE field into the book: the delivered date
// (delivered_at, the sheet's D-DELV), from the day Fleet Command marked
// outbound transport delivered. Same rule as the other feeds
// (lib/vehicleChanges.ts feedMayWrite): a blank is filled, a date Fleet
// Command set before is kept up to date, a date keyed in the sheet or edited
// by hand is never overwritten and is listed instead. Only onto the car's
// current row, only when that row has a sale the delivery can belong to (on
// or after three days before its sale date), and never when the car has
// been kicked since that delivery or is on its way back. delivered_at is
// one of the payroll gates, so filling it can make a commission payable.
// Sale and status are not written: the sale comes from the Auction, and a
// kicked car keeps its dealer until it is resold (Darren, 2026-10-21).
//
// THE OTHER WRITE IS A BUYBACK RECORD, and it is off unless switched on
// (FLEET_COMMAND_AUTO_BUYBACK=true) or a full admin presses the button.
// Darren, 7 Oct 2026, on how a car comes back:
//   never left:            "it just gets kicked"
//   kicked after delivery: "we leave the buying dealer in until it hits back
//                           on ground so we know it's on ground"
//   bought back, not delivered: "we just paid for the car and we own it
//                           again and put BB on the stock number"
//   bought back, delivered: "we pay for it. Ship it in market on ground and
//                           it's a BB stock"
// and the BB is typed by hand today "until we can figure out a true way to
// clearly automate Fleet Command when a car gets kicked or bought back".
//
// WORKING ASSUMPTION (Michael, 12 Oct 2026: go with this reading for now;
// NOT yet confirmed by Darren, who was asked where a buyback should start
// and did not pick): it is automatic and Fleet Command is the trigger.
//   - Fleet Command has no idea what a buyback is. It only knows "kicked".
//     What separates the two is money: a buyback is a car we PAID THE DEALER
//     BACK for, so a kicked car whose dealer had already paid us is a
//     buyback, and one whose dealer never paid is a plain kick. That reads
//     the book's SALE PAID DATE. It fits every buyback already in the book:
//     all 73 hand-keyed BB rows in the 30 Sept export sit on an original the
//     dealer had paid for.
//   - The BB record is created once the car is back on the ground, and the
//     original sale row is left exactly as it is. A car that was never
//     delivered has no trip back to wait for.
//   - A kick never creates one.
// A created record copies the hand-keyed ones: VIN + "BB", the stock number's
// last six + "BB", bought from the dealer it came back from, at the price
// that dealer paid (71 of the 73 match that exactly), entered on the day it
// was kicked.

export const FEED_SOURCE = "fleet_command";
const BUYBACK_MARK = "fleet_command_feed";
const LIST_CAP = 5000; // every row up to this, for the page's search and pages (was 200 until 2026-12-15)

export function fleetCommandConfig(): { baseUrl: string; apiKey: string } | null {
  const baseUrl = (process.env.FLEET_COMMAND_BASE_URL || "").trim().replace(/\/+$/, "");
  const apiKey = (process.env.STOCKDATA_TO_FLEETCOMMAND_API_KEY || "").trim();
  return baseUrl && apiKey ? { baseUrl, apiKey } : null;
}

export const autoBuybackEnabled = (): boolean => process.env.FLEET_COMMAND_AUTO_BUYBACK === "true";

interface FeedKick {
  // VB-859: sent by a Fleet Command that has the Buyback button; an older one sends neither, and then the
  // book's paid date decides (below)
  type?: "kick" | "buyback" | null;
  wasDelivered?: boolean | null;
  backOnGroundDate?: string | null;
  dealer: string | null;
  soldDate: string | null;
  kickedDate: string | null;
  reason: string | null;
  source: string | null;
}

interface FeedVehicle {
  id?: string | null;
  year?: number | null;
  make?: string | null;
  model?: string | null;
  source?: string | null;
  origin?: string | null;
  location?: string | null;
  // who bought the car for us (Fleet Command sends it since 2026-12-15): the wholesale buyer commission's person
  buyer?: string | null;
  purchaseDate?: string | null;
  enterDate?: string | null;
  vin: string | null;
  stockNumber: string | null;
  status: string | null;
  soldTo: string | null;
  saleDate: string | null;
  groundedDate: string | null;
  onGround: boolean;
  onGroundDate: string | null;
  returningFromKick: boolean;
  returningFrom: string | null;
  outboundDelivered: boolean;
  // since 2026-11-04; an older Fleet Command does not send it, and then nothing is written
  outboundDeliveredDate?: string | null;
  readyForDelivery: boolean;
  kicked: boolean;
  kicks: FeedKick[];
  updatedAt: string | null;
}

export interface PullResult {
  vehicles: number;
  buybacksCreated: string[];
  carsUpdated: number;
  fieldsWritten: number;
  costs?: CostPullResult | null;
  costError?: string | null;
}

// A delivery can be marked a day or so before the sale is dated (the Auction's PO date);
// anything earlier belongs to an older sale.
const DELIVERY_BEFORE_SALE_DAYS = 3;

let pulling = false;

export async function pullFleetCommand(triggeredBy: string): Promise<PullResult> {
  const config = fleetCommandConfig();
  if (!config) throw new Error("The Fleet Command feed is not set up on this server (address or key missing).");
  await assertFeedNotPaused("fleet_command", "Fleet Command");
  if (pulling) throw new Error("A pull from Fleet Command is already running.");
  pulling = true;

  await ensureFleetCommandTables();
  await ensureVehicleChangeTables();
  await ensureCarResaleTable();
  const [run] = await db("feed_run").insert({ source: FEED_SOURCE, triggered_by: triggeredBy }).returning("id");
  const runId: string = typeof run === "object" ? run.id : run;

  try {
    const response = await fetch(`${config.baseUrl}/api/integrations/stock-data/vehicles`, {
      headers: { "x-stock-data-api-key": config.apiKey },
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error(`Fleet Command answered ${response.status}`);
    const body = (await response.json()) as { vehicles?: FeedVehicle[] };
    if (!Array.isArray(body.vehicles)) throw new Error("Fleet Command's answer had no vehicle list");

    const rows = body.vehicles.map((v) => ({
      fc_id: v.id ?? null,
      year: Number.isInteger(v.year) ? v.year : null,
      make: v.make ?? null,
      model: v.model ?? null,
      source: v.source ?? null,
      origin: v.origin ?? null,
      location: v.location ?? null,
      buyer: v.buyer ? String(v.buyer).trim() || null : null,
      purchase_date: v.purchaseDate ?? null,
      enter_date: v.enterDate ?? null,
      vin: v.vin,
      base_vin: v.vin ? baseVin(v.vin) : null,
      stock_number: v.stockNumber,
      status: v.status,
      sold_to: v.soldTo,
      sale_date: v.saleDate,
      grounded_date: v.groundedDate,
      on_ground: !!v.onGround,
      on_ground_date: v.onGroundDate,
      returning_from_kick: !!v.returningFromKick,
      returning_from: v.returningFrom,
      outbound_delivered: !!v.outboundDelivered,
      outbound_delivered_date: v.outboundDelivered ? v.outboundDeliveredDate || null : null,
      ready_for_delivery: !!v.readyForDelivery,
      kicked: !!v.kicked,
      kicks: JSON.stringify(Array.isArray(v.kicks) ? v.kicks : []),
      fc_updated_at: v.updatedAt,
    }));

    // The copy and the book change in one step, so a pull that fails half way
    // leaves both as they were.
    const written = await db.transaction(async (trx) => {
      await trx("fleet_command_vehicle").del();
      for (let i = 0; i < rows.length; i += 200) await trx("fleet_command_vehicle").insert(rows.slice(i, i + 200));
      await settleResales(trx, `fleet command feed (${triggeredBy})`, runId); // a kick Fleet Command has just told us about
      return writeDeliveriesToBook(trx, runId, triggeredBy);
    });

    // recon and transport costs (lib/fleetCommandCosts.ts); a failure here is recorded with the run
    // but does not undo the car copy and dates written above
    let costs: CostPullResult | null = null;
    let costError: string | null = null;
    try {
      costs = await pullFleetCommandCosts(config.baseUrl, config.apiKey);
    } catch (error) {
      costError = error instanceof Error ? error.message : String(error);
      console.error("[fleet-command-feed] cost lines failed:", costError);
    }

    // Fleet Command's staff logins for People (lib/appLogins.ts); not fatal, and skipped by an older Fleet Command
    try {
      const logins = await fetchAppLogins(config.baseUrl, config.apiKey);
      if (logins) await saveAppLogins(db, "fleet_command", logins);
    } catch (error) {
      console.error("[fleet-command-feed] logins failed:", error instanceof Error ? error.message : error);
    }

    // A buyback Fleet Command recorded with its Buyback button (VB-859) gets its BB record as soon as the car is
    // back on the ground: Darren decided kicks and buybacks are entered there and flow up. One worked out from the
    // paid date (an older or spreadsheet kick) still waits for the switch or a full admin's button.
    const buybacksCreated: string[] = [];
    {
      const { cameBack } = await compareWithBook();
      for (const car of cameBack) {
        if (car.next !== "create") continue;
        if (car.kindFrom !== "fleet_command" && !autoBuybackEnabled()) continue;
        try {
          const created = await createBuybackRecord(car.baseVin, "automatic");
          buybacksCreated.push(created.vin);
        } catch (error) {
          // one car the book can't take (no sale row to buy back) must not stop the pull; it stays on the list
          console.error(`[fleet-command-feed] buyback record for ${car.baseVin} not created:`, error instanceof Error ? error.message : error);
        }
      }
    }

    // wholesale buyer / seller commission lines (lib/wholesaleRates.ts; Book Rules, off at first); not fatal
    try {
      await applyWholesaleCommissions();
    } catch (error) {
      console.error("[fleet-command-feed] wholesale commission failed:", error instanceof Error ? error.message : error);
    }

    await db("feed_run").where({ id: runId }).update({
      finished_at: db.fn.now(),
      ok: true,
      vehicle_count: rows.length,
      buybacks_created: buybacksCreated.length,
      book_changes: written.fieldsWritten,
      cost_lines: costs ? costs.added + costs.updated : null,
      error: costError ? `cost lines: ${costError}` : null,
    });
    return { vehicles: rows.length, buybacksCreated, ...written, costs, costError };
  } catch (error) {
    await db("feed_run")
      .where({ id: runId })
      .update({ finished_at: db.fn.now(), ok: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    pulling = false;
  }
}

interface BookRow {
  id: string;
  vin: string;
  stock_number: string | null;
  location: string | null;
  sale_price: string | null;
  sale_date: string | null;
  sold_to: string | null;
  purchase_date: string | null;
  delivered_at: string | null;
  dealer_paid_at: string | null;
  created_by: string | null;
}

interface FcRow {
  vin: string | null;
  base_vin: string | null;
  stock_number: string | null;
  status: string | null;
  sold_to: string | null;
  sale_date: string | null;
  on_ground: boolean;
  on_ground_date: string | null;
  returning_from_kick: boolean;
  returning_from: string | null;
  outbound_delivered_date: string | null;
  kicked: boolean;
  kicks: FeedKick[];
}

async function loadFleetCommandRows(q: Knex | Knex.Transaction = db): Promise<FcRow[]> {
  return q("fleet_command_vehicle").select(
    "vin",
    "base_vin",
    "stock_number",
    "status",
    "sold_to",
    "on_ground",
    "returning_from_kick",
    "returning_from",
    "kicked",
    "kicks",
    q.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"),
    q.raw("to_char(on_ground_date, 'YYYY-MM-DD') as on_ground_date"),
    q.raw("to_char(outbound_delivered_date, 'YYYY-MM-DD') as outbound_delivered_date"),
  );
}

const daysBefore = (isoDate: string, days: number): string => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

// The delivered date Fleet Command gives this car's current row, or why it gives none. See the
// header: only a delivery that belongs to the row's sale and that no kick has undone.
function deliveryFor(fc: FcRow, current: BookRow): { date: string } | { skip: string } {
  const date = fc.outbound_delivered_date;
  if (!date) return { skip: "not delivered" };
  if (fc.returning_from_kick) return { skip: "on its way back from a kick" };
  const kicks = Array.isArray(fc.kicks) ? fc.kicks : [];
  if (kicks.some((k) => k.kickedDate && k.kickedDate >= date)) return { skip: "kicked since that delivery" };
  if (!current.sale_date) return { skip: "the book has no sale" };
  if (date < daysBefore(current.sale_date, DELIVERY_BEFORE_SALE_DAYS)) return { skip: "delivered before the book's sale" };
  return { date };
}

async function writeDeliveriesToBook(trx: Knex.Transaction, runId: string, by: string): Promise<{ carsUpdated: number; fieldsWritten: number }> {
  // one after another: a transaction is one connection, and pg does not take queries in parallel on it
  const fcRows = await loadFleetCommandRows(trx);
  const book = await loadBook(trx);
  const sources = await fieldSources(trx, ["delivered_at"]);
  const order = await whoWinsOrder(); // Settings > Book Rules "Who wins when they disagree"
  const lastSent = order.last ? await lastWrittenBy(trx, "fleet_command", ["delivered_at"]) : new Map<string, string | null>();
  const earlier = await earlierSales(trx); // cars sold again (lib/carResale.ts)
  const perVin = new Map<string, number>();
  for (const fc of fcRows) if (fc.base_vin) perVin.set(fc.base_vin, (perVin.get(fc.base_vin) ?? 0) + 1);
  const changes: Change[] = [];
  for (const fc of fcRows) {
    // two Fleet Command records for one car: which delivery is the book's is not known, so none
    if (!fc.base_vin || (perVin.get(fc.base_vin) ?? 0) > 1) continue;
    const rows = book.get(fc.base_vin);
    if (!rows) continue;
    const current = rows[rows.length - 1];
    const delivery = deliveryFor(fc, current);
    if (!("date" in delivery)) continue;
    if (earlier.isHeld(current.id) || earlier.isEarlier(current.id, delivery.date)) continue;
    if (!feedMayWrite(current.delivered_at, delivery.date, sources.get(current.id)?.get("delivered_at"), "fleet_command", { order, lastSent: lastSent.has(`${current.id}:delivered_at`) ? lastSent.get(`${current.id}:delivered_at`) : undefined })) continue;
    await trx("vehicle").where({ id: current.id }).update({ delivered_at: delivery.date, updated_at: trx.fn.now() });
    changes.push({
      vehicleId: current.id,
      field: "delivered_at",
      oldValue: current.delivered_at,
      newValue: delivery.date,
      source: "fleet_command",
      by: `fleet command feed (${by})`,
      runId,
    });
  }
  await recordChanges(trx, changes);
  return { carsUpdated: changes.length, fieldsWritten: changes.length };
}

export interface FeedDifference {
  vin: string;
  stock: string | null;
  book: string;
  fleetCommand: string;
  // who the book's value belongs to, when that is why Fleet Command's did not replace it
  owner?: string;
}

export interface CameBack {
  baseVin: string;
  stock: string | null;
  dealer: string | null;
  soldDate: string | null;
  kickedDate: string | null;
  reason: string | null;
  // buyback: the dealer had paid us, so we paid them back. kick: they had not.
  kind: "buyback" | "kick";
  // fleet_command: recorded as such in Fleet Command (Kicked / Buyback buttons, VB-859). paid_date: an older kick
  // or one from Fleet Command's spreadsheet upload, worked out from the book (paid and delivered = buyback).
  kindFrom: "fleet_command" | "paid_date";
  // the day it was back on our ground, when Fleet Command knows it
  backOnGroundDate: string | null;
  delivered: boolean;
  dealerPaid: string | null;
  salePrice: number | null;
  // true / false, or null when Fleet Command has no return trip recorded to judge by.
  backOnGround: boolean | null;
  buybackVin: string | null;
  // done: a BB record exists. none: a kick, nothing to create. create: bought back and on the
  // ground. waiting: bought back, not back yet. check: bought back, Fleet Command cannot say
  // whether it is back (kicked from the spreadsheet, so no return trip was ever opened).
  next: "done" | "none" | "create" | "waiting" | "check";
}

export interface FeedComparison {
  fleetCommandVehicles: number;
  matched: number;
  notInBook: number;
  deliveredOnlyInFleetCommand: FeedDifference[];
  deliveredOnlyInBook: FeedDifference[];
  soldOnlyInBook: FeedDifference[];
  soldOnlyInFleetCommand: FeedDifference[];
  // both have a delivered date and they differ; the book's was keyed in the sheet or by hand
  deliveredDateDiffers: FeedDifference[];
  counts: Record<
    "deliveredOnlyInFleetCommand" | "deliveredOnlyInBook" | "soldOnlyInBook" | "soldOnlyInFleetCommand" | "deliveredDateDiffers",
    number
  >;
  cameBack: CameBack[];
  recentChanges: FeedChangeRow[];
}

const isBuybackVin = (vin: string): boolean => /BB[2-9]{0,1}$/.test(vin.trim().toUpperCase());

async function loadBook(q: Knex | Knex.Transaction = db): Promise<Map<string, BookRow[]>> {
  await ensureVehicleSoldToColumn();
  await ensureVehiclePayrollColumns();
  await ensureVehicleAuditColumns();
  const rows: BookRow[] = await q("vehicle").select(
    "id",
    "vin",
    "stock_number",
    "location",
    "sale_price",
    "sold_to",
    "created_by",
    q.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"),
    q.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
    q.raw("to_char(delivered_at, 'YYYY-MM-DD') as delivered_at"),
    q.raw("to_char(dealer_paid_at, 'YYYY-MM-DD') as dealer_paid_at"),
  );
  const byBase = new Map<string, BookRow[]>();
  for (const row of rows) {
    const base = baseVin(row.vin);
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base)!.push(row);
  }
  // Oldest first; a buyback is always entered after the row it buys back, so on a tie the
  // longer (more-BB) VIN is the later one - the same rule as lib/vin.ts.
  for (const list of byBase.values()) {
    list.sort((a, b) => (a.purchase_date || "").localeCompare(b.purchase_date || "") || a.vin.length - b.vin.length);
  }
  return byBase;
}

export async function compareWithBook(): Promise<FeedComparison> {
  await ensureFleetCommandTables();
  await ensureVehicleChangeTables();
  const [fcRows, book, sources] = await Promise.all([loadFleetCommandRows(), loadBook(), fieldSources(db, ["delivered_at"])]);

  const out: FeedComparison = {
    fleetCommandVehicles: fcRows.length,
    matched: 0,
    notInBook: 0,
    deliveredOnlyInFleetCommand: [],
    deliveredOnlyInBook: [],
    soldOnlyInBook: [],
    soldOnlyInFleetCommand: [],
    deliveredDateDiffers: [],
    counts: { deliveredOnlyInFleetCommand: 0, deliveredOnlyInBook: 0, soldOnlyInBook: 0, soldOnlyInFleetCommand: 0, deliveredDateDiffers: 0 },
    cameBack: [],
    recentChanges: [],
  };
  const add = (list: keyof FeedComparison["counts"], difference: FeedDifference) => {
    out.counts[list] += 1;
    if (out[list].length < LIST_CAP) out[list].push(difference);
  };

  for (const fc of fcRows) {
    if (!fc.base_vin) continue;
    const rows = book.get(fc.base_vin);
    if (!rows) {
      out.notInBook += 1;
      continue;
    }
    out.matched += 1;
    const current = rows[rows.length - 1];
    const where = { vin: current.vin, stock: current.stock_number };
    const fcSold = fc.status === "sold" || fc.status === "delivered";

    // After a pull, a delivery Fleet Command could date has been written; what is left here is
    // a delivery the feed could not write, with the reason.
    const delivery = deliveryFor(fc, current);
    if (fc.status === "delivered" && !current.delivered_at) {
      const why = "date" in delivery ? "not written yet (pull to write it)" : delivery.skip;
      add("deliveredOnlyInFleetCommand", {
        ...where,
        book: "no delivered date",
        fleetCommand: fc.outbound_delivered_date ? `delivered ${fc.outbound_delivered_date}; ${why}` : "delivered, no date in Fleet Command",
      });
    }
    if ("date" in delivery && current.delivered_at && current.delivered_at !== delivery.date) {
      add("deliveredDateDiffers", {
        ...where,
        book: `delivered ${current.delivered_at}`,
        fleetCommand: `delivered ${delivery.date}`,
        owner: ownerLabel(sources.get(current.id)?.get("delivered_at")),
      });
    }
    if (current.delivered_at && fc.status !== "delivered" && !fc.kicked) {
      add("deliveredOnlyInBook", { ...where, book: `delivered ${current.delivered_at}`, fleetCommand: fc.status || "—" });
    }
    if (current.sale_date && !fcSold && !fc.kicked) {
      add("soldOnlyInBook", { ...where, book: `sold ${current.sale_date} to ${current.sold_to || "—"}`, fleetCommand: fc.status || "—" });
    }
    if (fcSold && !current.sale_date) {
      add("soldOnlyInFleetCommand", { ...where, book: "not sold", fleetCommand: `${fc.status} to ${fc.sold_to || "—"}` });
    }

    const kicks = Array.isArray(fc.kicks) ? fc.kicks : [];
    const kick = kicks[kicks.length - 1];
    if (!kick) continue;

    // The sale the kick undid: the latest sold row in the book dated on or before the kick.
    const kickedOn = kick.kickedDate || "9999-12-31";
    const soldRow = [...rows].reverse().find((r) => r.sale_date && r.sale_date <= kickedOn) || null;
    const buyback = soldRow
      ? rows.find((r) => isBuybackVin(r.vin) && r.vin.length > soldRow.vin.length && (r.purchase_date || "") >= (soldRow.sale_date || ""))
      : rows.find((r) => isBuybackVin(r.vin));
    const dealerPaid = soldRow?.dealer_paid_at || null;
    const delivered = typeof kick.wasDelivered === "boolean" ? kick.wasDelivered : !!soldRow?.delivered_at;
    // Darren, 2026-10-21 (VB-859): Fleet Command says which it was. Without that (an older kick, or one from the
    // spreadsheet upload) the book decides: paid AND delivered is a buyback; paid but never delivered is a kick
    // ("it's already on the ground"); not paid is a kick.
    const fromFc = kick.type === "kick" || kick.type === "buyback";
    const kind: CameBack["kind"] = fromFc ? (kick.type as CameBack["kind"]) : dealerPaid && delivered ? "buyback" : "kick";
    const backOnGroundDate = kick.backOnGroundDate || null;
    const backOnGround = backOnGroundDate ? true : fc.returning_from_kick ? fc.on_ground : delivered ? null : true;

    let next: CameBack["next"];
    if (buyback) next = "done";
    else if (kind === "kick") next = "none";
    else if (backOnGround === true) next = "create";
    else if (backOnGround === false) next = "waiting";
    else next = "check";

    out.cameBack.push({
      baseVin: fc.base_vin,
      stock: (soldRow || current).stock_number,
      dealer: kick.dealer || soldRow?.sold_to || fc.returning_from || null,
      soldDate: soldRow?.sale_date || kick.soldDate,
      kickedDate: kick.kickedDate,
      reason: kick.reason,
      kind,
      kindFrom: fromFc ? "fleet_command" : "paid_date",
      backOnGroundDate,
      delivered,
      dealerPaid,
      salePrice: soldRow?.sale_price != null ? Number(soldRow.sale_price) : null,
      backOnGround,
      buybackVin: buyback?.vin || null,
      next,
    });
  }

  out.cameBack.sort((a, b) => (b.kickedDate || "").localeCompare(a.kickedDate || ""));
  out.recentChanges = await recentFeedChanges(db, "fleet_command");
  return out;
}

// Creates the BB record for a car the feed shows as bought back. Refuses a plain kick and a car
// that already has one; a full admin may create one that is still "waiting" or "check" (they can
// see the lot, the feed cannot always), which the automatic path never does.
export async function createBuybackRecord(vin: string, by: string): Promise<{ id: string; vin: string; stock: string | null }> {
  await assertFeedNotPaused("fleet_command", "Fleet Command");
  const base = baseVin(vin);
  const { cameBack } = await compareWithBook();
  const car = cameBack.find((c) => c.baseVin === base);
  if (!car) throw new Error("Fleet Command does not show that car as kicked.");
  if (car.next === "done") throw new Error(`That car already has a buyback record (${car.buybackVin}).`);
  if (car.kind !== "buyback") throw new Error("The dealer had not paid for that car, so it is a kick and gets no buyback record.");

  const rows = (await loadBook()).get(base) || [];
  const kickedOn = car.kickedDate || "9999-12-31";
  const soldRow = [...rows].reverse().find((r) => r.sale_date && r.sale_date <= kickedOn);
  if (!soldRow) throw new Error("The book has no sale for that car to buy back.");

  const stockBase = (soldRow.stock_number || "").trim().toUpperCase().replace(/(BB[2-9]{0,1})+$/, "");
  // the second time round is BB2, as on the sheet
  const round = buybackNumber(soldRow.vin) + 1;
  const suffix = round > 1 ? `BB${round}` : "BB";
  const record = {
    vin: `${base}${suffix}`,
    stock_number: stockBase ? `${stockBase.slice(-6)}${suffix}` : null,
    location: soldRow.location,
    // Settings > Book setup > "Channel the apps add cars on" (set up as Wholesale)
    channel: await loadBookConfig().then((cfg) => channelName(cfg, cfg.buybackChannelId, "Wholesale")),
    purchase_price: soldRow.sale_price,
    purchase_date: car.kickedDate || new Date().toISOString().slice(0, 10),
    from_raw: soldRow.sold_to,
    pack_override: false,
    created_by: `${BUYBACK_MARK}:${by}`,
  };
  const [created] = await db("vehicle").insert(record).returning(["id", "vin", "stock_number"]);
  return { id: created.id, vin: created.vin, stock: created.stock_number };
}

export interface FeedStatus {
  configured: boolean;
  autoBuyback: boolean;
  pullMinutes: number;
  lastRun: {
    startedAt: string;
    finishedAt: string | null;
    ok: boolean | null;
    vehicles: number | null;
    buybacksCreated: number;
    bookChanges: number | null;
    triggeredBy: string | null;
    error: string | null;
  } | null;
  lastGoodRun: string | null;
}

// every 10 minutes unless the .env says otherwise (lib/pullMinutes.ts)
export const pullMinutes = async (): Promise<number> => (await pullMinutesFor("fleet_command")).minutes;

export async function feedStatus(): Promise<FeedStatus> {
  await ensureFleetCommandTables();
  const last = await db("feed_run").where({ source: FEED_SOURCE }).orderBy("started_at", "desc").first();
  const good = await db("feed_run").where({ source: FEED_SOURCE, ok: true }).orderBy("started_at", "desc").first();
  return {
    configured: !!fleetCommandConfig(),
    autoBuyback: autoBuybackEnabled(),
    pullMinutes: await pullMinutes(),
    lastRun: last
      ? {
          startedAt: new Date(last.started_at).toISOString(),
          finishedAt: last.finished_at ? new Date(last.finished_at).toISOString() : null,
          ok: last.ok,
          vehicles: last.vehicle_count,
          buybacksCreated: last.buybacks_created,
          bookChanges: last.book_changes ?? null,
          triggeredBy: last.triggered_by,
          error: last.error,
        }
      : null,
    lastGoodRun: good ? new Date(good.finished_at || good.started_at).toISOString() : null,
  };
}

// The scheduled pull. On by default, every 10 minutes; FLEET_COMMAND_PULL_MINUTES=0 turns it off.
// A failed pull is recorded in feed_run and tried again on the next tick; it never stops the server.
export function startFleetCommandSchedule(): void {
  startFeedSchedule("fleet_command", "fleet-command-feed", () => !!fleetCommandConfig(), pullFleetCommand);
}
