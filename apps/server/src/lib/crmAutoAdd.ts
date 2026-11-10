import type { Knex } from "knex";
import db from "./db";
import { recordChanges, type Change } from "./vehicleChanges";
import { channelName, loadBookConfig } from "./bookConfig";

// New CRM purchases into the book by themselves (VB-811, Michael 2026-11-10: "a setting to auto pull new
// purchased vehicles from the CRM with the status purchased, but also keep the spreadsheet option").
//
// Off until a full admin turns it on (CRM feed page). Turning it on records the day: only cars the CRM
// marks Purchased on or after that day are added, so the ~1,500 old CRM purchases the book never had
// (May 2025 - Jan 2026, unexplained) are not dumped in; they stay listed on the CRM page.
//
// What an added car gets: VIN, stock number, purchase price and date from the CRM (owned by the CRM
// from then on, so the CRM keeps them current and a hand edit or the sheet still wins), channel
// "BC regular" by default, Settings > Book setup (the CRM only buys from private sellers; fleet or driveway is set by hand when it is
// one), origin from the car's city, FROM from the buy center. created_by "crm feed" marks it for the
// review list. Never a buyback, never a VIN the CRM has as purchased twice, never a VIN already in the
// book (any row, BB included). The spreadsheet upload still works: it matches on the VIN, so a car
// added here is updated by the sheet, not duplicated.

let ensured = false;
async function ensureTable(q: Knex | Knex.Transaction = db): Promise<void> {
  if (ensured) return;
  await q.raw(`
    CREATE TABLE IF NOT EXISTS crm_auto_add (
      id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      enabled boolean NOT NULL DEFAULT false,
      from_date date,
      changed_by text,
      changed_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  await q.raw(`INSERT INTO crm_auto_add (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
  ensured = true;
}

export interface CrmAutoAdd {
  enabled: boolean;
  fromDate: string | null;
  changedBy: string | null;
  changedAt: string | null;
}

export async function crmAutoAddState(q: Knex | Knex.Transaction = db): Promise<CrmAutoAdd> {
  await ensureTable(q);
  const row = await q("crm_auto_add").where({ id: 1 }).first();
  return {
    enabled: !!row?.enabled,
    fromDate: row?.from_date ? new Date(row.from_date).toISOString().slice(0, 10) : null,
    changedBy: row?.changed_by ?? null,
    changedAt: row?.changed_at ? new Date(row.changed_at).toISOString() : null,
  };
}

/** On: from today (or the day given, YYYY-MM-DD). Off: stops adding; cars already added stay. */
export async function setCrmAutoAdd(enabled: boolean, by: string, fromDate?: string | null): Promise<CrmAutoAdd> {
  await ensureTable();
  const was = await crmAutoAddState();
  const update: Record<string, unknown> = { enabled, changed_by: by, changed_at: db.fn.now() };
  if (enabled && fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate)) update.from_date = fromDate;
  else if (enabled && !was.enabled) update.from_date = new Date().toISOString().slice(0, 10);
  await db("crm_auto_add").where({ id: 1 }).update(update);
  return crmAutoAddState();
}

interface CrmCopyRow {
  vin: string;
  base_vin: string;
  stock_number: string | null;
  purchase_date: string | Date | null;
  purchase_price: string | number | null;
  buy_center: string | null;
  city: string | null;
  state: string | null;
  make: string | null;
  model: string | null;
  year: string | null;
}

const dateOnly = (d: string | Date | null): string | null => (d ? new Date(d).toISOString().slice(0, 10) : null);

/** Adds the CRM's new purchases (since the switch was turned on) that the book has no row for. */
export async function addNewCrmPurchases(trx: Knex.Transaction, runId: string, by: string): Promise<{ carsAdded: number; added: string[] }> {
  const state = await crmAutoAddState(trx);
  if (!state.enabled || !state.fromDate) return { carsAdded: 0, added: [] };
  // Settings > Book setup > "Channel the apps add cars on" (set up as BC regular)
  const crmChannel = await loadBookConfig().then((cfg) => channelName(cfg, cfg.crmChannelId, "BC regular"));
  const crm: CrmCopyRow[] = await trx("crm_vehicle").select(
    "vin", "base_vin", "stock_number", "purchase_date", "purchase_price", "buy_center", "city", "state", "make", "model", "year",
  );
  const times = new Map<string, number>();
  for (const r of crm) times.set(r.base_vin, (times.get(r.base_vin) ?? 0) + 1);
  const inBook = new Set<string>(
    (await trx("vehicle").select(trx.raw("regexp_replace(upper(trim(vin)), '(BB)+$', '') as base"))).map((r: { base: string }) => r.base),
  );
  const added: string[] = [];
  const changes: Change[] = [];
  for (const r of crm) {
    const date = dateOnly(r.purchase_date);
    if (!date || date < state.fromDate) continue; // bought before the switch was turned on
    if ((times.get(r.base_vin) ?? 0) > 1) continue; // purchased twice in the CRM: listed on the CRM page, not added
    if (inBook.has(r.base_vin)) continue;
    const price = r.purchase_price === null || r.purchase_price === "" ? null : Number(r.purchase_price);
    const where = [r.city, r.state].filter(Boolean).join(", ").toUpperCase() || null;
    const [row] = await trx("vehicle")
      .insert({
        vin: r.base_vin,
        stock_number: r.stock_number?.trim() || null,
        purchase_price: Number.isFinite(price) ? price : null,
        purchase_date: date,
        channel: crmChannel,
        origin: where,
        from_raw: r.buy_center ? r.buy_center.toUpperCase() : "CRM",
        created_by: "crm feed",
      })
      .returning("id");
    const id: string = typeof row === "object" ? row.id : row;
    inBook.add(r.base_vin);
    added.push(r.base_vin);
    for (const field of ["purchase_price", "stock_number", "purchase_date"] as const) {
      const value = field === "purchase_price" ? (Number.isFinite(price) ? price : null) : field === "stock_number" ? r.stock_number?.trim() || null : date;
      if (value !== null) changes.push({ vehicleId: id, field, oldValue: null, newValue: value, source: "crm", by: `crm feed, new purchase (${by})`, runId });
    }
    changes.push({ vehicleId: id, field: "created", oldValue: null, newValue: `added from the CRM (${[r.year, r.make, r.model].filter(Boolean).join(" ")})`, source: "crm", by: `crm feed (${by})`, runId });
  }
  await recordChanges(trx, changes);
  return { carsAdded: added.length, added };
}

/** Cars the CRM feed added, newest first, for the review list on the CRM page. */
export async function recentlyAddedFromCrm(limit = 100) {
  return db("vehicle")
    .where({ created_by: "crm feed" })
    .orderBy("created_at", "desc")
    .limit(limit)
    .select("id", "vin", "stock_number", "purchase_price", "purchase_date", "channel", "origin", "from_raw", "created_at");
}
