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
//
// OVERRIDE (16 Dec review meeting, VB-906): "if they hit the override button, it is what it is". A person with "Override
// a value" can set a field as an override, with a reason. Nothing writes over it: no feed (not even the PO), not the
// sheet, whatever Who wins says. Only another edit on the car changes it, and every override is in the car's History
// with who, when and why.
export type ChangeSource = "auction" | "crm" | "fleet_command" | "csv" | "hand" | "quickbooks" | "override";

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
  reason?: string | null; // an override's reason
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
        reason: c.reason ?? null,
      })),
    );
    await trx("vehicle_field_source")
      .insert(chunk.map((c) => ({ vehicle_id: c.vehicleId, field: c.field, source: c.source, set_by: c.by, set_at: trx.fn.now(), reason: c.reason ?? null })))
      .onConflict(["vehicle_id", "field"])
      .merge(["source", "set_by", "set_at", "reason"]);
  }
}

// WHO WINS (Michael, 2026-11-18: Stock Data replaces the spreadsheet; the data "should come from this app or
// Fleet Command"). Each field has one app that owns it, the system where it happens: the Auction the sale (price,
// date, buy fee, sold to), the CRM the purchase (price, stock number), Fleet Command the delivery and the recon /
// transport costs. The starting order, highest first:
//   1. a person's edit in Stock Data (recorded with their name); a feed lists its own value beside it instead;
//   2. the app that owns the field;
//   3. the spreadsheet upload: only fills what the app has not, and keeps up to date what the sheet itself set.
// Every change any of them makes is in vehicle_change (old value, new value, who), so nothing is lost.
//
// WHO WINS ORDER (Michael 2026-12-15: "the hierarchy rule should be consistent across the site", one setting for
// "sheet, human edit, app"): Settings > Book Rules "Who wins when they disagree" ranks a person's edit, the app that owns
// the field, and the spreadsheet upload; 1 = highest. It decides only what a feed or the upload may write over: a
// person typing on a car always changes it. A blank is always filled. Before it existed the order was fixed: a person,
// then the app, then the sheet ("The apps win over the spreadsheet" on) or a person, the sheet, the app (off).
export interface WhoWins {
  hand: number;
  app: number;
  sheet: number;
  // "Whichever changed last" (Michael 2026-12-15): no ranking; a feed or the upload writes over anything when its value
  // is new, i.e. not what that same source last wrote on this car (feeds and the sheet send everything every time, so
  // an unchanged value is not a change). A person's edit is newest until the app or the sheet changes its value.
  last?: boolean;
}
export const WHO_WINS_ORDERS: Record<number, WhoWins> = {
  1: { hand: 1, app: 2, sheet: 3 },
  2: { hand: 1, sheet: 2, app: 3 },
  3: { app: 1, hand: 2, sheet: 3 },
  4: { sheet: 1, hand: 2, app: 3 },
  5: { app: 1, sheet: 2, hand: 3 },
  6: { sheet: 1, app: 2, hand: 3 },
  7: { hand: 1, app: 1, sheet: 1, last: true },
};
/** The old on / off switch as an order (true = the apps beat the sheet). */
export const orderFrom = (o: WhoWins | boolean): WhoWins => (typeof o === "boolean" ? WHO_WINS_ORDERS[o ? 1 : 2] : o);
/** The apps beat the sheet under this order (Fleet Command's cost lines setting the sheet's aside, and the like). */
export const appsBeatSheet = (o: WhoWins | boolean): boolean => {
  const r = orderFrom(o);
  return r.last ? true : r.app < r.sheet; // last: Fleet Command's cost lines are newer than an old sheet's
};

// The rule a feed follows when it wants a field to hold `next` and the book has `current`:
//   - a blank is filled;
//   - a value this same feed set before is kept up to date;
//   - a person's edit is replaced only when the order puts the apps above a person;
//   - a value that came from the sheet (or nobody claimed: the first load came from the sheet) is replaced when the
//     order puts the apps above the sheet;
//   - a value another feed set is left alone and the feed's page lists the difference.
// blankOnly: fill a blank and nothing more, not even a correction (for a field the feed is not trusted to keep
// current, e.g. the CRM's purchase date, which is the last time the car was set to Purchased).
export function feedMayWrite(
  current: unknown,
  next: unknown,
  owner: string | undefined,
  source: ChangeSource,
  opts: { blankOnly?: boolean; appsWin?: boolean; order?: WhoWins; lastSent?: string | null } = {},
): boolean {
  if (owner === "override") return false; // an override stays, even a blank one
  if (next === null || next === undefined || sameValue(current, next)) return false;
  const blank = current === null || current === undefined || current === "";
  if (blank) return true;
  if (opts.blankOnly) return false;
  if (owner === source) return true;
  const r = opts.order ?? orderFrom(!!opts.appsWin);
  if (r.last) return isNewFromSource(next, opts.lastSent);
  if (owner === "hand") return r.app < r.hand;
  if (owner === undefined || owner === "csv") return r.app < r.sheet;
  return false;
}

// "Whichever changed last": the source's value is new when it is not what that source last wrote on the car (lastSent
// undefined = it never wrote this field: its value is new to the book).
const isNewFromSource = (next: unknown, lastSent: string | null | undefined): boolean => lastSent === undefined || !sameValue(lastSent, next);

/** What `source` last wrote into each car's field, "vehicleId:field" -> value (only needed for "Whichever changed last"). */
export async function lastWrittenBy(q: Knex | Knex.Transaction, source: ChangeSource, fields: readonly string[]): Promise<Map<string, string | null>> {
  const rows: { vehicle_id: string; field: string; new_value: string | null }[] = await q
    .select(q.raw("DISTINCT ON (vehicle_id, field) vehicle_id, field, new_value"))
    .from("vehicle_change")
    .where("source", source)
    .whereIn("field", [...fields])
    .orderByRaw("vehicle_id, field, changed_at DESC");
  return new Map(rows.map((r) => [`${r.vehicle_id}:${r.field}`, r.new_value]));
}

// Fields the sheet upload may still overwrite even when an app set them: the CRM's purchase date is only a
// blank-fill (see blankOnly above), so a date keyed in the sheet is better than the CRM's.
export const SHEET_BEATS_APP: Partial<Record<string, ChangeSource>> = { purchase_date: "crm" };
const APP_SOURCES = new Set<string>(["auction", "crm", "fleet_command", "quickbooks"]);

// The sheet upload's side of the same rule: may the sheet put `next` over `current`, owned by `owner`?
// `order` may still be the old true / false (the apps beat the sheet).
export function sheetMayWrite(current: unknown, next: unknown, owner: string | undefined, field: string, order: WhoWins | boolean, lastSent?: string | null): boolean {
  if (owner === "override") return false; // an override stays
  if (next === null || next === undefined) return false; // a blank cell never wipes a value
  if (sameValue(current, next)) return false;
  const blank = current === null || current === undefined || current === "";
  if (blank) return true; // nothing there yet: the sheet fills it
  const r = orderFrom(order);
  if (r.last) return owner === "csv" || owner === undefined || isNewFromSource(next, lastSent);
  if (owner === "hand") return r.sheet < r.hand; // a person's edit, unless the order puts the sheet above people
  if (owner && APP_SOURCES.has(owner) && SHEET_BEATS_APP[field] !== owner) return r.sheet < r.app; // the app owns it
  return true;
}
// THE PO WINS (16 Dec review meeting, Book Rules "The Auction's PO", on by default): a price or fee that changes is
// re-PO'd, never typed into Stock Data, so for the fields the PO sets the Auction comes first, above a person's edit
// and the sheet, whatever Who wins says. Only an override stays (above).
export const PO_FIELDS = ["sale_price", "sale_date", "buy_fee", "sold_to"] as const;
export const PO_FIRST: WhoWins = { app: 1, hand: 2, sheet: 3 };

export const OWNER_LABEL: Record<string, string> = {
  override: "overridden",
  hand: "edited by hand",
  csv: "from the sheet upload",
  auction: "from the Auction",
  crm: "from the CRM",
  fleet_command: "from Fleet Command",
  quickbooks: "from QuickBooks",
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
