import type { Knex } from "knex";

// Stock Data is the source of truth, and its data comes in from the apps (CRM, Fleet Command,
// Auction), from the spreadsheet upload while that still runs, and from people editing a car.
// These helpers keep the two records that make that safe (tables in schema.ts,
// ensureVehicleChangeTables):
//
//   vehicle_field_source  who owns a field now. A field a person edited by hand stays theirs:
//                         no feed overwrites it. A feed keeps a field up to date only while it is
//                         the one that set it.
//   vehicle_change        every change: old value, new value, and which feed or person.
export type ChangeSource = "auction" | "crm" | "fleet_command" | "csv" | "hand";

export function asText(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
}

// "24470.00" from Postgres and 24470 from a feed are the same price.
export function sameValue(a: unknown, b: unknown): boolean {
  const x = asText(a);
  const y = asText(b);
  if (x === null || y === null) return x === y;
  const nx = Number(x);
  const ny = Number(y);
  if (Number.isFinite(nx) && Number.isFinite(ny) && /^-?[\d.]+$/.test(x) && /^-?[\d.]+$/.test(y)) return Math.abs(nx - ny) < 0.005;
  return x.trim().toUpperCase() === y.trim().toUpperCase();
}

export interface Change {
  vehicleId: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
  source: ChangeSource;
  by: string | null;
  runId?: string | null;
}

// Logs the changes and makes their source the field's owner.
export async function recordChanges(trx: Knex | Knex.Transaction, changes: Change[]): Promise<void> {
  for (let i = 0; i < changes.length; i += 200) {
    const chunk = changes.slice(i, i + 200);
    await trx("vehicle_change").insert(
      chunk.map((c) => ({
        vehicle_id: c.vehicleId,
        field: c.field,
        old_value: asText(c.oldValue),
        new_value: asText(c.newValue),
        source: c.source,
        changed_by: c.by,
        feed_run_id: c.runId ?? null,
      })),
    );
    await trx("vehicle_field_source")
      .insert(chunk.map((c) => ({ vehicle_id: c.vehicleId, field: c.field, source: c.source, set_by: c.by, set_at: trx.fn.now() })))
      .onConflict(["vehicle_id", "field"])
      .merge(["source", "set_by", "set_at"]);
  }
}

// WHO WINS (Michael, 2026-11-18: Stock Data replaces the spreadsheet; the data "should come from this app or
// Fleet Command"). Each field has one app that owns it, the system where it happens: the Auction the sale (price,
// date, buy fee, sold to), the CRM the purchase (price, stock number), Fleet Command the delivery and the recon /
// transport costs. Highest first:
//   1. a person's edit in Stock Data (recorded with their name): never overwritten; a feed lists its own value
//      beside it instead, for someone to look at;
//   2. the app that owns the field;
//   3. the spreadsheet upload: only fills what the app has not, and keeps up to date what the sheet itself set.
// Every change any of them makes is in vehicle_change (old value, new value, who), so nothing is lost.
// Settings > Connections "When an app and the sheet disagree" (appsBeatSheet, on by default) is the switch back to
// the old order, where the sheet beat the apps.
//
// The rule a feed follows when it wants a field to hold `next` and the book has `current`:
//   - a blank is filled;
//   - a value this same feed set before is kept up to date;
//   - a value that came from the sheet (or nobody claimed: the first load came from the sheet) is replaced, when
//     appsWin (the setting above);
//   - a hand edit, or a value another feed set, is left alone and the feed's page lists the difference.
// blankOnly: fill a blank and nothing more, not even a correction (for a field the feed is not trusted to keep
// current, e.g. the CRM's purchase date, which is the last time the car was set to Purchased).
export function feedMayWrite(
  current: unknown,
  next: unknown,
  owner: string | undefined,
  source: ChangeSource,
  opts: { blankOnly?: boolean; appsWin?: boolean } = {},
): boolean {
  if (next === null || next === undefined || sameValue(current, next)) return false;
  const blank = current === null || current === undefined || current === "";
  if (blank) return true;
  if (opts.blankOnly) return false;
  if (owner === source) return true;
  return !!opts.appsWin && (owner === undefined || owner === "csv");
}

// Fields the sheet upload may still overwrite even when an app set them: the CRM's purchase date is only a
// blank-fill (see blankOnly above), so a date keyed in the sheet is better than the CRM's.
export const SHEET_BEATS_APP: Partial<Record<string, ChangeSource>> = { purchase_date: "crm" };
const APP_SOURCES = new Set<string>(["auction", "crm", "fleet_command"]);

// The sheet upload's side of the same rule: may the sheet put `next` over `current`, owned by `owner`?
export function sheetMayWrite(current: unknown, next: unknown, owner: string | undefined, field: string, appsWin: boolean): boolean {
  if (next === null || next === undefined) return false; // a blank cell never wipes a value
  if (sameValue(current, next)) return false;
  if (owner === "hand") return false; // a person's edit stays
  const blank = current === null || current === undefined || current === "";
  if (blank) return true; // nothing there yet: the sheet fills it
  if (appsWin && owner && APP_SOURCES.has(owner) && SHEET_BEATS_APP[field] !== owner) return false; // the app owns it
  return true;
}

export const OWNER_LABEL: Record<string, string> = {
  hand: "edited by hand",
  csv: "from the sheet upload",
  auction: "from the Auction",
  crm: "from the CRM",
  fleet_command: "from Fleet Command",
};

// A field nobody has claimed came in with the sheet before any of this was recorded.
export const ownerLabel = (owner: string | undefined): string => OWNER_LABEL[owner ?? "csv"] ?? owner ?? "";

export interface FeedChangeRow {
  vin: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  changedAt: string;
}

// The latest values a feed wrote into the book, for its page.
export async function recentFeedChanges(trx: Knex | Knex.Transaction, source: ChangeSource, limit = 50): Promise<FeedChangeRow[]> {
  const rows = await trx("vehicle_change as c")
    .join("vehicle as v", "v.id", "c.vehicle_id")
    .where("c.source", source)
    .orderBy("c.changed_at", "desc")
    .limit(limit)
    .select("v.vin", "c.field", "c.old_value", "c.new_value", "c.changed_at");
  return rows.map((r) => ({
    vin: r.vin,
    field: r.field,
    oldValue: r.old_value,
    newValue: r.new_value,
    changedAt: new Date(r.changed_at).toISOString(),
  }));
}

// vehicle id -> field -> source, for the given fields.
export async function fieldSources(trx: Knex | Knex.Transaction, fields: string[]): Promise<Map<string, Map<string, string>>> {
  const rows: { vehicle_id: string; field: string; source: string }[] = await trx("vehicle_field_source")
    .whereIn("field", fields)
    .select("vehicle_id", "field", "source");
  const out = new Map<string, Map<string, string>>();
  for (const row of rows) {
    if (!out.has(row.vehicle_id)) out.set(row.vehicle_id, new Map());
    out.get(row.vehicle_id)!.set(row.field, row.source);
  }
  return out;
}
