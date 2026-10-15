import db from "./db";
import { ensureCrmFeedTables, ensureVehicleAuditColumns, ensureVehiclePayrollColumns, ensureVehicleSoldToColumn } from "./schema";
import { baseVin } from "./vin";

// CRM -> Stock Data (VB-811), the second live feed.
//
// Stock Data is the hub: its data should come from the systems where it starts, not be retyped
// into the spreadsheet. A purchase starts in the CRM, so Stock Data asks the CRM which cars it
// bought (GET /external/db-access/stock-data/purchased-vehicles there): the car, the purchase
// price of record (the CRM's purchase price field, Michael 2026-10-07), the purchase date, the
// buy center, the lead source and who worked it.
//
// WHAT A PULL DOES, AND DOES NOT DO. Like the Fleet Command feed, it replaces a copy
// (crm_vehicle) and leaves the book alone. The first job is to compare: which purchases the CRM
// has that the book does not, and where the two disagree on price, date or stock number, until
// they agree. Which one wins when they disagree is a decision not yet made, so neither
// overwrites the other.
//
// MATCHING. On the base VIN (a buyback's trailing BB removed, lib/vin.ts). The CRM records a
// purchase once; the book also has a BB row for each buyback, which is a later purchase from a
// dealer, not the CRM's. So a CRM purchase is compared with the book's original row (the oldest
// row that is not a buyback).

export const CRM_FEED_SOURCE = "crm";
const LIST_CAP = 200;

export function crmConfig(): { baseUrl: string; apiKey: string } | null {
  const baseUrl = (process.env.CRM_BASE_URL || "").trim().replace(/\/+$/, "");
  const apiKey = (process.env.CRM_DB_ACCESS_API_KEY || "").trim();
  return baseUrl && apiKey ? { baseUrl, apiKey } : null;
}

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
  status: string | null;
  buyCenter: string | null;
  source: string | null;
  buyer: string | null;
  searcher: string | null;
  booker: string | null;
  agent: string | null;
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
}

let pulling = false;

export async function pullCrm(triggeredBy: string): Promise<CrmPullResult> {
  const config = crmConfig();
  if (!config) throw new Error("The CRM feed is not set up on this server (address or key missing).");
  if (pulling) throw new Error("A pull from the CRM is already running.");
  pulling = true;

  await ensureCrmFeedTables();
  const [run] = await db("feed_run").insert({ source: CRM_FEED_SOURCE, triggered_by: triggeredBy }).returning("id");
  const runId = typeof run === "object" ? run.id : run;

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
        purchase_price: Number.isFinite(Number(v.purchasePrice)) && v.purchasePrice !== null ? Number(v.purchasePrice) : null,
        status: v.status,
        buy_center: v.buyCenter,
        source: v.source,
        buyer: v.buyer,
        searcher: v.searcher,
        booker: v.booker,
        agent: v.agent,
        city: v.location?.city || null,
        state: v.location?.state || null,
        zip: v.location?.zip || null,
        crm_updated_at: v.updatedAt,
      }));

    // The whole copy is replaced in one step, so a pull that fails half way leaves the previous
    // copy standing and never a mixture of the two.
    await db.transaction(async (trx) => {
      await trx("crm_vehicle").del();
      for (let i = 0; i < rows.length; i += 200) await trx("crm_vehicle").insert(rows.slice(i, i + 200));
    });

    await db("feed_run").where({ id: runId }).update({ finished_at: db.fn.now(), ok: true, vehicle_count: rows.length });
    return { vehicles: rows.length };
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
  counts: Record<"onlyInCrm" | "priceDiffers" | "dateDiffers" | "stockDiffers" | "missingInCrm", number>;
}

const isBuybackVin = (vin: string): boolean => /BB$/.test(vin.trim().toUpperCase());
const money = (n: number | null): string => (n === null ? "—" : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
const num = (v: string | number | null): number | null => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const carName = (c: CrmRow): string => [c.year, c.make, c.model].filter(Boolean).join(" ") || c.vin;
const cleanStock = (s: string | null): string => (s || "").trim().toUpperCase();

async function loadOriginals(): Promise<Map<string, BookRow>> {
  await ensureVehicleSoldToColumn();
  await ensureVehiclePayrollColumns();
  await ensureVehicleAuditColumns();
  const rows: BookRow[] = await db("vehicle").select(
    "id",
    "vin",
    "stock_number",
    "channel",
    "purchase_price",
    "from_raw",
    db.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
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

export async function compareCrmWithBook(): Promise<CrmComparison> {
  await ensureCrmFeedTables();
  const crmRows: CrmRow[] = await db("crm_vehicle").select(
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
    db.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
  );
  const book = await loadOriginals();

  const out: CrmComparison = {
    crmVehicles: crmRows.length,
    matched: 0,
    onlyInCrm: [],
    priceDiffers: [],
    dateDiffers: [],
    stockDiffers: [],
    missingInCrm: [],
    counts: { onlyInCrm: 0, priceDiffers: 0, dateDiffers: 0, stockDiffers: 0, missingInCrm: 0 },
  };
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

    if (price === null || !crm.purchase_date) {
      add("missingInCrm", {
        ...where,
        book: `${money(bookPrice)}, ${original.purchase_date || "no date"}`,
        crm: [price === null ? "no purchase price" : null, crm.purchase_date ? null : "no purchase date"].filter(Boolean).join(", "),
      });
    }
    // a dollar either way is rounding, not a different price
    if (price !== null && bookPrice !== null && Math.abs(price - bookPrice) >= 1) {
      add("priceDiffers", { ...where, book: money(bookPrice), crm: money(price) });
    }
    if (crm.purchase_date && original.purchase_date && crm.purchase_date !== original.purchase_date) {
      add("dateDiffers", { ...where, book: original.purchase_date, crm: crm.purchase_date });
    }
    if (crm.stock_number && original.stock_number && cleanStock(crm.stock_number) !== cleanStock(original.stock_number)) {
      add("stockDiffers", { ...where, book: original.stock_number, crm: crm.stock_number });
    }
  }

  out.onlyInCrm.sort((a, b) => (b.purchaseDate || "").localeCompare(a.purchaseDate || ""));
  return out;
}

export interface CrmFeedStatus {
  configured: boolean;
  pullMinutes: number;
  lastRun: { startedAt: string; finishedAt: string | null; ok: boolean | null; vehicles: number | null; triggeredBy: string | null; error: string | null } | null;
  lastGoodRun: string | null;
}

export const crmPullMinutes = (): number => {
  const n = Number(process.env.CRM_PULL_MINUTES);
  return Number.isFinite(n) && n > 0 ? Math.max(5, Math.round(n)) : 0;
};

export async function crmFeedStatus(): Promise<CrmFeedStatus> {
  await ensureCrmFeedTables();
  const last = await db("feed_run").where({ source: CRM_FEED_SOURCE }).orderBy("started_at", "desc").first();
  const good = await db("feed_run").where({ source: CRM_FEED_SOURCE, ok: true }).orderBy("started_at", "desc").first();
  return {
    configured: !!crmConfig(),
    pullMinutes: crmPullMinutes(),
    lastRun: last
      ? {
          startedAt: new Date(last.started_at).toISOString(),
          finishedAt: last.finished_at ? new Date(last.finished_at).toISOString() : null,
          ok: last.ok,
          vehicles: last.vehicle_count,
          triggeredBy: last.triggered_by,
          error: last.error,
        }
      : null,
    lastGoodRun: good ? new Date(good.finished_at || good.started_at).toISOString() : null,
  };
}

// The scheduled pull. Off unless CRM_PULL_MINUTES is set (never below five minutes). A failed pull
// is recorded in feed_run and tried again on the next tick; it never stops the server.
export function startCrmSchedule(): void {
  const minutes = crmPullMinutes();
  if (!minutes || !crmConfig()) return;
  console.log(`[crm-feed] pulling every ${minutes} minutes`);
  setInterval(() => {
    pullCrm("schedule").catch((error) => console.error("[crm-feed] pull failed:", error instanceof Error ? error.message : error));
  }, minutes * 60 * 1000).unref();
}
