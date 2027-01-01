import { pullMinutesFor, startFeedSchedule } from "./pullMinutes";
import { addNewCrmPurchases, ensureCrmRecheckReady, recheckCrmChannels } from "./crmAutoAdd";
import { addRateCommissions, ensureBcRateTables } from "./bcRates";
import type { Knex } from "knex";
import { getSetting, whoWinsOrder } from "./appSettings";
import db from "./db";
import {
  ensureCrmFeedTables,
  ensureVehicleAuditColumns,
  ensureVehicleChangeTables,
  ensureVehiclePayrollColumns,
  ensureVehicleSoldToColumn,
} from "./schema";
import { baseVin } from "./vin";
import { assertFeedNotPaused } from "./feedPause";
import {
  feedMayWrite,
  fieldSources,
  lastWrittenBy,
  ownerLabel,
  recentFeedChanges,
  recordChanges,
  type Change,
  type FeedChangeRow,
} from "./vehicleChanges";

// CRM -> Stock Data (VB-811), the second live feed.
//
// Stock Data is the hub: its data should come from the systems where it starts, not be retyped
// into the spreadsheet. A purchase starts in the CRM, so Stock Data asks the CRM which cars it
// bought (GET /external/db-access/stock-data/purchased-vehicles there): the car, the purchase
// price of record (the CRM's purchase price field, Michael 2026-10-07), the purchase date, the
// buy center, the lead source and who worked it.
//
// WHAT A PULL DOES
//   1. Replaces the copy (crm_vehicle) with what the CRM says now. Every pull is in feed_run.
//   2. Writes the purchase onto the car's original row in the book (Stock Data is the source of
//      truth and its data comes from the apps, Michael 2026-10-15 / 2026-10-29), by the same rule
//      as the Auction feed (lib/vehicleChanges.ts feedMayWrite):
//        purchase_price  blank filled; a price the CRM set before is kept up to date.
//        stock_number    the same.
//        purchase_date   a blank is filled and NOTHING MORE. The CRM's date looks like the last
//                        time the car was set to Purchased, not the day it was bought (232 of 708
//                        differ from the book's ENTER DATE, the CRM's usually later), so it is
//                        not trusted to correct itself or anyone else.
//      A value keyed in the sheet or edited by hand is never overwritten; it is listed on the CRM
//      page with who owns it. Every write is logged in vehicle_change.
//
// WHAT IT LEAVES ALONE
//   - Purchases the book has no row for (1,534 against the 30 Sept book, ~1,100 of them May 2025
//     to Jan 2026, unexplained): listed, never added. Adding them waits on Darren.
//   - A VIN the CRM has as purchased more than once: listed, not written (which purchase is the
//     book's original is not known).
//   - Buyback (BB) rows: a buyback is bought from a dealer, not through the CRM.
//
// MATCHING. On the base VIN (a buyback's trailing BB removed, lib/vin.ts). The CRM records a
// purchase once; the book also has a BB row for each buyback, which is a later purchase from a
// dealer, not the CRM's. So a CRM purchase is compared with the book's original row (the oldest
// row that is not a buyback).

export const CRM_FEED_SOURCE = "crm";
const LIST_CAP = 5000; // every row up to this, for the page's search and pages (was 200 until 2026-12-15)

export function crmConfig(): { baseUrl: string; apiKey: string } | null {
  const baseUrl = (process.env.CRM_BASE_URL || "").trim().replace(/\/+$/, "");
  const apiKey = (process.env.CRM_DB_ACCESS_API_KEY || "").trim();
  return baseUrl && apiKey ? { baseUrl, apiKey } : null;
}

type CrmPerson = { crmUserId: string; name: string | null; email: string | null };
const amountOrNull = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const peopleList = (list: CrmPerson[] | undefined): string | null => {
  const clean = (Array.isArray(list) ? list : []).filter((p) => p && p.crmUserId).map((p) => ({ crmUserId: String(p.crmUserId), name: p.name ?? null, email: p.email ?? null }));
  return clean.length ? JSON.stringify(clean) : null;
};

interface CrmFeedVehicle {
  crmVehicleId: string | null;
  vin: string | null;
  stockNumber: string | null;
  year: string | number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  color: string | null;
  mileage: number | null;
  purchaseDate: string | null;
  purchasePrice: number | null;
  // the buyer paid the seller on the spot (a CRM from 2026-12-11 on; older ones send neither)
  sellerPaidAt?: string | null;
  sellerPaidBy?: string | null;
  sellerPaidMethod?: string | null;
  // the buyer's answer to "Driveway purchase?" (a CRM from 2026-12-15 on, while its Driveway Purchase setting is on)
  drivewayPurchase?: boolean | null;
  drivewayPurchaseBy?: string | null;
  status: string | null;
  buyCenter: string | null;
  source: string | null;
  buyer: string | null;
  searcher: string | null;
  booker: string | null;
  agent: string | null;
  people?: Partial<Record<"buyer" | "searcher" | "booker" | "agent", { crmUserId: string; name: string | null; email: string | null } | null>> & {
    // every booker / buyer on a split deal, the main one first (a CRM from 2026-12-17 on)
    bookers?: CrmPerson[];
    buyers?: CrmPerson[];
  };
  // from Check the Purchase (a CRM from 2026-12-17 on)
  seller?: { firstName: string | null; lastName: string | null; email: string | null; phone: string | null; streetAddress: string | null; city: string | null; state: string | null; zip: string | null } | null;
  payoff?: { lender: string | null; amount: number | string | null; paidToCustomer: number | string | null; customerPaidIn: number | string | null } | null;
  location: { city: string | null; state: string | null; zip: string | null } | null;
  updatedAt: string | null;
}

const dateOnly = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};

export interface CrmPullResult {
  vehicles: number;
  carsUpdated: number;
  carsAdded: number;
  fieldsWritten: number;
}

const WRITTEN_FIELDS = ["purchase_price", "stock_number", "purchase_date"] as const;
type WrittenField = (typeof WRITTEN_FIELDS)[number];
// Fields the CRM only fills when the book has nothing. The stock number too (Michael 2026-11-18: "use the consistent
// VIN, but also record the stock numbers"): every car is keyed by VIN; stock numbers are typed by hand in each app and
// drift (on production 27 of 33,159 CRM stock numbers are not the VIN's last 8: typos, trim text, 6 digits; the
// Auction adds a "D" to 558 of 3,001). The CRM's own stock number stays in its copy (crm_vehicle) and a different one
// is listed under "Stock number differs"; it never replaces the book's.
const BLANK_ONLY: ReadonlySet<WrittenField> = new Set(["purchase_date", "stock_number"]);

let pulling = false;

export async function pullCrm(triggeredBy: string): Promise<CrmPullResult> {
  const config = crmConfig();
  if (!config) throw new Error("The CRM feed is not set up on this server (address or key missing).");
  await assertFeedNotPaused("crm", "CRM");
  if (pulling) throw new Error("A pull from the CRM is already running.");
  pulling = true;

  await ensureCrmFeedTables();
  await ensureVehicleChangeTables();
  const [run] = await db("feed_run").insert({ source: CRM_FEED_SOURCE, triggered_by: triggeredBy }).returning("id");
  const runId: string = typeof run === "object" ? run.id : run;

  try {
    const response = await fetch(`${config.baseUrl}/external/db-access/stock-data/purchased-vehicles`, {
      headers: { "x-api-key": config.apiKey },
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error(`The CRM answered ${response.status}`);
    const body = (await response.json()) as { vehicles?: CrmFeedVehicle[] };
    if (!Array.isArray(body.vehicles)) throw new Error("The CRM's answer had no vehicle list");

    const rows = body.vehicles
      .filter((v) => (v.vin || "").trim())
      .map((v) => ({
        crm_vehicle_id: v.crmVehicleId,
        vin: v.vin!.trim().toUpperCase(),
        base_vin: baseVin(v.vin!),
        stock_number: v.stockNumber?.trim() || null,
        year: v.year != null ? String(v.year) : null,
        make: v.make,
        model: v.model,
        trim: v.trim,
        color: v.color,
        mileage: Number.isFinite(Number(v.mileage)) && v.mileage !== null ? Number(v.mileage) : null,
        purchase_date: dateOnly(v.purchaseDate),
        seller_paid_at: v.sellerPaidAt && /^\d{4}-\d{2}-\d{2}$/.test(v.sellerPaidAt) ? v.sellerPaidAt : null,
        seller_paid_by: v.sellerPaidBy || null,
        seller_paid_method: v.sellerPaidMethod || null,
        driveway_purchase: v.drivewayPurchase === true ? true : v.drivewayPurchase === false ? false : null,
        driveway_purchase_by: v.drivewayPurchaseBy || null,
        purchase_price: Number.isFinite(Number(v.purchasePrice)) && v.purchasePrice !== null ? Number(v.purchasePrice) : null,
        status: v.status,
        buy_center: v.buyCenter,
        source: v.source,
        buyer: v.buyer,
        searcher: v.searcher,
        booker: v.booker,
        agent: v.agent,
        // the same people's CRM user ids and emails (a CRM from 2026-11-18 on; an older one sends none): the People
        // directory links a person to the CRM by id (lib/people.ts)
        buyer_crm_user_id: v.people?.buyer?.crmUserId ?? null,
        buyer_email: v.people?.buyer?.email ?? null,
        searcher_crm_user_id: v.people?.searcher?.crmUserId ?? null,
        searcher_email: v.people?.searcher?.email ?? null,
        booker_crm_user_id: v.people?.booker?.crmUserId ?? null,
        booker_email: v.people?.booker?.email ?? null,
        agent_crm_user_id: v.people?.agent?.crmUserId ?? null,
        agent_email: v.people?.agent?.email ?? null,
        city: v.location?.city || v.seller?.city || null,
        state: v.location?.state || v.seller?.state || null,
        zip: v.location?.zip || v.seller?.zip || null,
        seller_first_name: v.seller?.firstName || null,
        seller_last_name: v.seller?.lastName || null,
        seller_email: v.seller?.email || null,
        seller_phone: v.seller?.phone || null,
        seller_street: v.seller?.streetAddress || null,
        payoff_lender: v.payoff?.lender || null,
        payoff_amount: amountOrNull(v.payoff?.amount),
        paid_to_customer: amountOrNull(v.payoff?.paidToCustomer),
        customer_paid_in: amountOrNull(v.payoff?.customerPaidIn),
        bookers: peopleList(v.people?.bookers),
        buyers: peopleList(v.people?.buyers),
        crm_updated_at: v.updatedAt,
      }));

    // Every CRM login, for People (lib/people.ts). A CRM from before 2026-11-18 has no such list (404): skipped.
    // A login missing from the list is kept with gone_at, so a person's link still says who it was.
    const usersResponse = await fetch(`${config.baseUrl}/external/db-access/stock-data/users`, {
      headers: { "x-api-key": config.apiKey },
      signal: AbortSignal.timeout(60000),
    });
    type CrmLogin = { crmUserId: string; name: string | null; email: string | null; deleted: boolean };
    let crmUsers: CrmLogin[] | null = null;
    if (usersResponse.ok) {
      const ub = (await usersResponse.json()) as { users?: CrmLogin[] };
      if (Array.isArray(ub.users)) crmUsers = ub.users;
    } else if (usersResponse.status !== 404) {
      throw new Error(`The CRM answered ${usersResponse.status} for its users`);
    }

    // The copy and the book change in one step, so a pull that fails half way leaves both as
    // they were. (The book's extra columns first, outside it: see ensureCrmRecheckReady.)
    await ensureCrmRecheckReady();
    await ensureBcRateTables();
    const written = await db.transaction(async (trx) => {
      await trx("crm_vehicle").del();
      for (let i = 0; i < rows.length; i += 200) await trx("crm_vehicle").insert(rows.slice(i, i + 200));
      const logins: CrmLogin[] | null = crmUsers;
      if (logins) {
        const seen = logins.filter((u) => u.crmUserId).map((u) => ({ crm_user_id: String(u.crmUserId), name: u.name, email: u.email, deleted: !!u.deleted, gone_at: null, pulled_at: trx.fn.now() }));
        for (let i = 0; i < seen.length; i += 200) {
          await trx("crm_user").insert(seen.slice(i, i + 200)).onConflict("crm_user_id").merge(["name", "email", "deleted", "gone_at", "pulled_at"]);
        }
        await trx("crm_user").whereNotIn("crm_user_id", seen.map((s) => s.crm_user_id)).whereNull("gone_at").update({ gone_at: trx.fn.now() });
      }
      const updated = await writePurchasesToBook(trx, runId, triggeredBy);
      // new purchases since the "add new purchases" switch was turned on (lib/crmAutoAdd.ts)
      const added = await addNewCrmPurchases(trx, runId, triggeredBy);
      // the buyer paid the seller on the spot (Settings > Book Rules; off = nothing written)
      const paidSet = await applyCrmSellerPaid(trx, runId, triggeredBy);
      // the driveway rule again for CRM-added cars (Book Rules; nothing with the starting settings)
      await recheckCrmChannels(trx, runId, `crm pull, ${triggeredBy}`);
      // Buy Center commission lines at the rate table's amounts (Book Rules, off at first)
      await addRateCommissions(trx);
      return { ...updated, carsAdded: added.carsAdded, fieldsWritten: updated.fieldsWritten + added.carsAdded + paidSet };
    });

    await db("feed_run")
      .where({ id: runId })
      .update({ finished_at: db.fn.now(), ok: true, vehicle_count: rows.length, book_changes: written.fieldsWritten });
    return { vehicles: rows.length, ...written };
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
  channel: string | null;
  purchase_price: string | null;
  purchase_date: string | null;
  from_raw: string | null;
}

interface CrmRow {
  vin: string;
  base_vin: string;
  stock_number: string | null;
  year: string | null;
  make: string | null;
  model: string | null;
  purchase_date: string | null;
  purchase_price: string | null;
  buy_center: string | null;
  source: string | null;
  buyer: string | null;
}

export interface CrmDifference {
  vin: string;
  car: string;
  book: string;
  crm: string;
  // who the book's value belongs to, which is why the CRM's did not replace it
  owner: string;
}

export interface CrmOnly {
  vin: string;
  car: string;
  stock: string | null;
  purchaseDate: string | null;
  purchasePrice: number | null;
  buyCenter: string | null;
  source: string | null;
  buyer: string | null;
}

export interface CrmComparison {
  crmVehicles: number;
  matched: number;
  // the CRM bought it, the book has no row for it
  onlyInCrm: CrmOnly[];
  priceDiffers: CrmDifference[];
  dateDiffers: CrmDifference[];
  stockDiffers: CrmDifference[];
  // the CRM has the purchase but not the price or date, so it cannot be checked
  missingInCrm: CrmDifference[];
  // the CRM has the VIN as purchased more than once, so nothing is written for it
  purchasedTwice: CrmDifference[];
  counts: Record<"onlyInCrm" | "priceDiffers" | "dateDiffers" | "stockDiffers" | "missingInCrm" | "purchasedTwice", number>;
  recentChanges: FeedChangeRow[];
}

const isBuybackVin = (vin: string): boolean => /BB[2-9]{0,1}$/.test(vin.trim().toUpperCase());
const money = (n: number | null): string => (n === null ? "—" : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
const num = (v: string | number | null): number | null => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const carName = (c: CrmRow): string => [c.year, c.make, c.model].filter(Boolean).join(" ") || c.vin;
const cleanStock = (s: string | null): string => (s || "").trim().toUpperCase();

async function loadOriginals(q: Knex | Knex.Transaction = db): Promise<Map<string, BookRow>> {
  await ensureVehicleSoldToColumn();
  await ensureVehiclePayrollColumns();
  await ensureVehicleAuditColumns();
  const rows: BookRow[] = await q("vehicle").select(
    "id",
    "vin",
    "stock_number",
    "channel",
    "purchase_price",
    "from_raw",
    q.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
  );
  // the original purchase of each car: the oldest row that is not a buyback
  const byBase = new Map<string, BookRow>();
  for (const row of rows) {
    if (isBuybackVin(row.vin)) continue;
    const base = baseVin(row.vin);
    const have = byBase.get(base);
    if (!have || (row.purchase_date || "9999") < (have.purchase_date || "9999")) byBase.set(base, row);
  }
  return byBase;
}

async function loadCrmRows(q: Knex | Knex.Transaction = db): Promise<CrmRow[]> {
  return q("crm_vehicle").select(
    "vin",
    "base_vin",
    "stock_number",
    "year",
    "make",
    "model",
    "purchase_price",
    "buy_center",
    "source",
    "buyer",
    q.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
  );
}

// base VIN -> how many times the CRM has it as purchased
const purchaseCounts = (rows: CrmRow[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.base_vin, (counts.get(r.base_vin) ?? 0) + 1);
  return counts;
};

// What the book's original row should say for this purchase.
function bookValues(crm: CrmRow): Record<WrittenField, string | number | null> {
  return {
    purchase_price: num(crm.purchase_price),
    stock_number: crm.stock_number?.trim() || null,
    purchase_date: crm.purchase_date,
  };
}

async function writePurchasesToBook(trx: Knex.Transaction, runId: string, by: string): Promise<{ carsUpdated: number; fieldsWritten: number }> {
  // one after another: a transaction is one connection, and pg does not take queries in parallel on it
  const crmRows = await loadCrmRows(trx);
  const book = await loadOriginals(trx);
  const sources = await fieldSources(trx, [...WRITTEN_FIELDS]);
  const counts = purchaseCounts(crmRows);
  const order = await whoWinsOrder(); // Settings > Book Rules "Who wins when they disagree"
  const lastSent = order.last ? await lastWrittenBy(trx, "crm", WRITTEN_FIELDS) : new Map<string, string | null>();

  const changes: Change[] = [];
  let carsUpdated = 0;
  for (const crm of crmRows) {
    if ((counts.get(crm.base_vin) ?? 0) > 1) continue; // purchased twice in the CRM: listed, not written
    const row = book.get(crm.base_vin);
    if (!row) continue;
    const want = bookValues(crm);
    const owners = sources.get(row.id);
    const update: Record<string, unknown> = {};
    for (const field of WRITTEN_FIELDS) {
      const current = row[field];
      if (!feedMayWrite(current, want[field], owners?.get(field), "crm", { blankOnly: BLANK_ONLY.has(field), order, lastSent: lastSent.has(`${row.id}:${field}`) ? lastSent.get(`${row.id}:${field}`) : undefined })) continue;
      update[field] = want[field];
      changes.push({ vehicleId: row.id, field, oldValue: current, newValue: want[field], source: "crm", by: `crm feed (${by})`, runId });
    }
    if (Object.keys(update).length) {
      await trx("vehicle").where({ id: row.id }).update({ ...update, updated_at: trx.fn.now() });
      carsUpdated += 1;
    }
  }
  await recordChanges(trx, changes);
  return { carsUpdated, fieldsWritten: changes.length };
}

// The CRM's "Paid the seller now" (a buyer paid the seller on the spot: company card, check, wire…). With Settings > Book Rules
// "When a buyer paid the seller in the CRM" on, it sets the book's date we paid for the car: a blank is filled and a
// date the CRM set before is kept up to date (or cleared when the buyer takes it off). A date anyone set or cleared
// here by hand (Seller Payments, Edit), or the sheet set, is never touched. Off = nothing is written; Seller Payments shows the CRM's day to confirm.
//
// "A car set to Purchased in the CRM" (Book Rules, on by default since the 16 Dec review meeting: buyers set a car to
// Purchased only once the money has gone out): the CRM purchase day is the date we paid for the car, by the same rules.
export async function applyCrmSellerPaid(trx: Knex.Transaction, runId: string, by: string): Promise<number> {
  const sellerPaid = !!(await getSetting("crmSellerPaidSetsPaid"));
  const purchasedPaid = !!(await getSetting("crmPurchasedMeansPaid"));
  if (!sellerPaid && !purchasedPaid) return 0;
  const crmRows: { base_vin: string; purchase_date: string | null; seller_paid_at: string | null; seller_paid_by: string | null; seller_paid_method: string | null }[] = await trx("crm_vehicle").select(
    "base_vin",
    trx.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
    trx.raw("to_char(seller_paid_at, 'YYYY-MM-DD') as seller_paid_at"),
    "seller_paid_by",
    "seller_paid_method",
  );
  const counts = new Map<string, number>();
  for (const r of crmRows) counts.set(r.base_vin, (counts.get(r.base_vin) ?? 0) + 1);
  const book = await loadOriginals(trx);
  const ids = [...book.values()].map((b) => b.id);
  const paid = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 1000) {
    const rows: { id: string; paid_for_at: string | null }[] = await trx("vehicle")
      .whereIn("id", ids.slice(i, i + 1000))
      .select("id", trx.raw("to_char(paid_for_at, 'YYYY-MM-DD') as paid_for_at"));
    for (const r of rows) paid.set(r.id, r.paid_for_at);
  }
  const owners = await fieldSources(trx, ["paid_for_at"]);
  const changes: Change[] = [];
  for (const crm of crmRows) {
    if ((counts.get(crm.base_vin) ?? 0) > 1) continue;
    const row = book.get(crm.base_vin);
    if (!row) continue;
    const current = paid.get(row.id) ?? null;
    const owner = owners.get(row.id)?.get("paid_for_at");
    const onTheSpot = sellerPaid ? crm.seller_paid_at : null;
    const want = onTheSpot ?? (purchasedPaid ? crm.purchase_date : null);
    if (current === want) continue;
    if (want === null && !sellerPaid) continue; // only a buyer taking "paid on the spot" off clears a date
    // a date set or cleared by hand (Seller Payments "Not paid yet" too) always wins; otherwise a blank is filled and a date the
    // CRM set is kept in step; a date from the sheet stays
    if (owner === "hand" || owner === "override") continue;
    const mayWrite = current === null ? want !== null : owner === "crm";
    if (!mayWrite) continue;
    await trx("vehicle").where({ id: row.id }).update({ paid_for_at: want, updated_at: trx.fn.now() });
    const how = onTheSpot && crm.seller_paid_method ? ` by ${crm.seller_paid_method.toLowerCase()}` : "";
    const who = !onTheSpot ? (want ? " - set to Purchased in the CRM" : "") : crm.seller_paid_by ? ` - paid${how}, recorded by ${crm.seller_paid_by}` : how ? ` - paid${how}` : "";
    changes.push({ vehicleId: row.id, field: "paid_for_at", oldValue: current, newValue: want, source: "crm", by: `crm feed (${by})${who}`, runId });
  }
  await recordChanges(trx, changes);
  return changes.length;
}

export async function compareCrmWithBook(): Promise<CrmComparison> {
  await ensureCrmFeedTables();
  await ensureVehicleChangeTables();
  const [crmRows, book, sources] = await Promise.all([loadCrmRows(), loadOriginals(), fieldSources(db, [...WRITTEN_FIELDS])]);
  const counts = purchaseCounts(crmRows);

  const out: CrmComparison = {
    crmVehicles: crmRows.length,
    matched: 0,
    onlyInCrm: [],
    priceDiffers: [],
    dateDiffers: [],
    stockDiffers: [],
    missingInCrm: [],
    purchasedTwice: [],
    counts: { onlyInCrm: 0, priceDiffers: 0, dateDiffers: 0, stockDiffers: 0, missingInCrm: 0, purchasedTwice: 0 },
    recentChanges: [],
  };
  const twiceListed = new Set<string>();
  const add = <K extends keyof CrmComparison["counts"]>(list: K, item: CrmComparison[K][number]) => {
    out.counts[list] += 1;
    if (out[list].length < LIST_CAP) (out[list] as unknown[]).push(item);
  };

  for (const crm of crmRows) {
    const price = num(crm.purchase_price);
    const original = book.get(crm.base_vin);
    if (!original) {
      add("onlyInCrm", {
        vin: crm.vin,
        car: carName(crm),
        stock: crm.stock_number,
        purchaseDate: crm.purchase_date,
        purchasePrice: price,
        buyCenter: crm.buy_center,
        source: crm.source,
        buyer: crm.buyer,
      });
      continue;
    }
    out.matched += 1;
    const where = { vin: original.vin, car: carName(crm) };
    const bookPrice = num(original.purchase_price);
    const owners = sources.get(original.id);
    const owner = (f: WrittenField) => ownerLabel(owners?.get(f));

    if ((counts.get(crm.base_vin) ?? 0) > 1) {
      if (!twiceListed.has(crm.base_vin)) {
        twiceListed.add(crm.base_vin);
        const all = crmRows.filter((r) => r.base_vin === crm.base_vin);
        add("purchasedTwice", {
          ...where,
          book: `${money(bookPrice)}, ${original.purchase_date || "no date"}`,
          crm: all.map((r) => `${money(num(r.purchase_price))} on ${r.purchase_date || "no date"}`).join("; "),
          owner: "",
        });
      }
      continue;
    }

    if (price === null || !crm.purchase_date) {
      add("missingInCrm", {
        ...where,
        book: `${money(bookPrice)}, ${original.purchase_date || "no date"}`,
        crm: [price === null ? "no purchase price" : null, crm.purchase_date ? null : "no purchase date"].filter(Boolean).join(", "),
        owner: "",
      });
    }
    // a dollar either way is rounding, not a different price
    if (price !== null && bookPrice !== null && Math.abs(price - bookPrice) >= 1) {
      add("priceDiffers", { ...where, book: money(bookPrice), crm: money(price), owner: owner("purchase_price") });
    }
    if (crm.purchase_date && original.purchase_date && crm.purchase_date !== original.purchase_date) {
      add("dateDiffers", { ...where, book: original.purchase_date, crm: crm.purchase_date, owner: owner("purchase_date") });
    }
    if (crm.stock_number && original.stock_number && cleanStock(crm.stock_number) !== cleanStock(original.stock_number)) {
      add("stockDiffers", { ...where, book: original.stock_number, crm: crm.stock_number, owner: owner("stock_number") });
    }
  }

  out.onlyInCrm.sort((a, b) => (b.purchaseDate || "").localeCompare(a.purchaseDate || ""));
  out.recentChanges = await recentFeedChanges(db, "crm");
  return out;
}

export interface CrmFeedStatus {
  configured: boolean;
  pullMinutes: number;
  lastRun: {
    startedAt: string;
    finishedAt: string | null;
    ok: boolean | null;
    vehicles: number | null;
    bookChanges: number | null;
    triggeredBy: string | null;
    error: string | null;
  } | null;
  lastGoodRun: string | null;
}

// every 10 minutes unless the .env says otherwise (lib/pullMinutes.ts)
export const crmPullMinutes = async (): Promise<number> => (await pullMinutesFor("crm")).minutes;

export async function crmFeedStatus(): Promise<CrmFeedStatus> {
  await ensureCrmFeedTables();
  const last = await db("feed_run").where({ source: CRM_FEED_SOURCE }).orderBy("started_at", "desc").first();
  const good = await db("feed_run").where({ source: CRM_FEED_SOURCE, ok: true }).orderBy("started_at", "desc").first();
  return {
    configured: !!crmConfig(),
    pullMinutes: await crmPullMinutes(),
    lastRun: last
      ? {
          startedAt: new Date(last.started_at).toISOString(),
          finishedAt: last.finished_at ? new Date(last.finished_at).toISOString() : null,
          ok: last.ok,
          vehicles: last.vehicle_count,
          bookChanges: last.book_changes ?? null,
          triggeredBy: last.triggered_by,
          error: last.error,
        }
      : null,
    lastGoodRun: good ? new Date(good.finished_at || good.started_at).toISOString() : null,
  };
}

// The scheduled pull. On by default, every 10 minutes; CRM_PULL_MINUTES=0 turns it off. A failed pull
// is recorded in feed_run and tried again on the next tick; it never stops the server.
export function startCrmSchedule(): void {
  startFeedSchedule("crm", "crm-feed", () => !!crmConfig(), pullCrm);
}
