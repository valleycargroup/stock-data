import db from "./db";
import { namesOf, typedNeedsWhy, typedWords } from "./typedBefore";
import { ownerLabel, recordChanges, sameValue, type Change } from "./vehicleChanges";
import type { VehicleUpdateInput } from "../schemas/vehicle.schema";

// One edit of a car's fields by a person, as the car page saves it (routes/vehicle.route.ts PUT /:id) and as an
// approved proposed change applies it (lib/proposals.ts). A field edited this way is the person's from now on: no
// feed overwrites it (lib/vehicleChanges.ts). The caller checks permissions and writes the Activity change log.
// An override (opts.overrideReason, 16 Dec review meeting): the fields changed become overrides with that reason, and
// nothing writes over them (lib/vehicleChanges.ts). A plain edit of an overridden field hands it back to the normal rules.
// opts.changeReason: why a value that came in by itself was changed (autoValuesChanged below); kept on every field changed.
export async function editVehicle(id: string, data: VehicleUpdateInput, by: string | null, opts: { overrideReason?: string | null; changeReason?: string | null } = {}) {
  return db.transaction(async (trx) => {
    // every date column as YYYY-MM-DD, so a date typed again is not seen as a change
    const before = await trx("vehicle")
      .where({ id })
      .first("*", ...[...DATE_COLS].map((c) => trx.raw(`to_char(${c}, 'YYYY-MM-DD') as ${c}`)));
    if (!before) return null;
    const [updated] = await trx("vehicle")
      .where({ id })
      // a channel changed by hand is a checked channel (titles-dealers-reps package: "check channel" on the CRM page)
      .update({
        ...data,
        ...(data.channel !== undefined && data.channel !== before.channel ? { channel_check: null, channel_checked_by: by, channel_checked_at: trx.fn.now() } : {}),
        updated_at: trx.fn.now(),
      })
      .returning("*");
    const changes: Change[] = Object.entries(data)
      .filter(([field, value]) => value !== undefined && !sameValue(before[field], value))
      .map(([field, value]): Change => ({ vehicleId: before.id, field, oldValue: before[field], newValue: value, source: opts.overrideReason ? "override" : "hand", by, reason: opts.overrideReason ?? opts.changeReason ?? null }));
    await recordChanges(trx, changes);
    return { before, updated, changes };
  });
}

// Darren (16 Dec review meeting), Michael 2026-12-22: a value that came in by itself, from an app (CRM, Fleet Command,
// Auction, QuickBooks) or the sheet upload, is changed only by people with "Change a value from an app or the sheet",
// and always with a reason. Changing what a person typed needs no permission of its own, but a reason when someone else
// typed it or it was typed before today (lib/typedBefore.ts). Filling an empty box needs neither. An override is its own
// thing (Override a value). A value nobody has claimed came in with the sheet before sources were recorded.
const AUTO_SOURCES = new Set(["crm", "auction", "fleet_command", "quickbooks", "csv"]);
export const DATE_COLS = new Set(["purchase_date", "sale_date", "funded_at", "paid_for_at", "delivered_at", "dealer_paid_at", "cfas_funded_at", "grounded_at", "kicked_at", "back_on_ground_at", "title_sent_at"]);

export interface AutoChange {
  field: string;
  owner: string; // the source, e.g. "crm" or "csv"
  from: string; // in words, e.g. "from the CRM"
  typed?: true; // a person typed it: the reason is asked for, the permission is not
}

export interface FieldOwner {
  source: string;
  set_by: string | null;
  set_at: Date | string | null;
}
/** A car a person added: its values are theirs until something else writes them. */
export const addedByHand = (car: { created_by: string | null; created_at: Date | string | null }): FieldOwner | undefined =>
  car.created_by?.includes("@") ? { source: "hand", set_by: car.created_by, set_at: car.created_at } : undefined;

/** For a car's Edit page: where each field's value came from, and the words for the ones a person typed that need a reason. */
export async function fieldOwners(car: { id: string; created_by: string | null; created_at: Date | string | null }, me: string | null) {
  const rows = (await db("vehicle_field_source").where({ vehicle_id: car.id }).select("field", "source", "set_by", "set_at")) as ({ field: string } & FieldOwner)[];
  const added = addedByHand(car);
  const names = await namesOf(db, [...rows.map((r) => r.set_by), added?.set_by ?? null]);
  const words = (o: FieldOwner) => (!AUTO_SOURCES.has(o.source) && typedNeedsWhy({ by: o.set_by, at: o.set_at }, me) ? typedWords({ by: o.set_by, at: o.set_at }, me, names) : null);
  return {
    owners: Object.fromEntries(rows.map((r) => [r.field, r.source])),
    typed: Object.fromEntries(rows.flatMap((r) => (words(r) ? [[r.field, words(r)!]] : []))),
    added: added ? { typed: words(added) } : null, // a field with no record of its own, on a car added by hand
  };
}

/** The fields this edit would change whose current value came in by itself, or that a person typed and that need a reason. */
export async function autoValuesChanged(id: string, data: Record<string, unknown>, me: string | null): Promise<AutoChange[] | null> {
  const fields = Object.keys(data).filter((k) => data[k] !== undefined);
  if (!fields.length) return [];
  const row = await db("vehicle")
    .where({ id })
    .first([...fields.map((f) => (DATE_COLS.has(f) ? db.raw(`to_char(${f}, 'YYYY-MM-DD') as ${f}`) : f)), "created_by as car_added_by", "created_at as car_added_at"]);
  if (!row) return null;
  const owners = new Map<string, FieldOwner>(
    ((await db("vehicle_field_source").where({ vehicle_id: id }).whereIn("field", fields).select("field", "source", "set_by", "set_at")) as ({ field: string } & FieldOwner)[]).map((r) => [r.field, r]),
  );
  const addedBy = addedByHand({ created_by: row.car_added_by, created_at: row.car_added_at });
  const typed: { field: string; owner: FieldOwner }[] = [];
  const out: AutoChange[] = [];
  for (const f of fields) {
    const current = row[f];
    if (current === null || current === undefined || current === "") continue; // filling an empty box
    if (sameValue(current, data[f])) continue; // not changed
    if (typeof current === "boolean" && !current && !data[f]) continue;
    const by = owners.get(f) ?? addedBy;
    const owner = by?.source ?? "csv";
    if (AUTO_SOURCES.has(owner)) out.push({ field: f, owner, from: ownerLabel(owner) });
    else if (by && typedNeedsWhy({ by: by.set_by, at: by.set_at }, me)) typed.push({ field: f, owner: by }); // typed or overridden
  }
  if (typed.length) {
    const names = await namesOf(db, typed.map((t) => t.owner.set_by));
    for (const t of typed) out.push({ field: t.field, owner: t.owner.source, from: typedWords({ by: t.owner.set_by, at: t.owner.set_at }, me, names), typed: true });
  }
  return out;
}
