import db from "./db";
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
    const before = await trx("vehicle")
      .where({ id })
      .first(
        "*",
        trx.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
        trx.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"),
        trx.raw("to_char(funded_at, 'YYYY-MM-DD') as funded_at"),
        trx.raw("to_char(paid_for_at, 'YYYY-MM-DD') as paid_for_at"),
      );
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
// and always with a reason. Filling an empty box, or changing what a person typed, needs neither. An override is its own
// thing (Override a value). A value nobody has claimed came in with the sheet before sources were recorded.
const AUTO_SOURCES = new Set(["crm", "auction", "fleet_command", "quickbooks", "csv"]);
const DATE_COLS = new Set(["purchase_date", "sale_date", "funded_at", "paid_for_at", "delivered_at", "dealer_paid_at", "cfas_funded_at", "grounded_at", "kicked_at", "back_on_ground_at", "title_sent_at"]);

export interface AutoChange {
  field: string;
  owner: string; // the source, e.g. "crm" or "csv"
  from: string; // in words, e.g. "from the CRM"
}

/** The fields this edit would change whose current value came in by itself. */
export async function autoValuesChanged(id: string, data: Record<string, unknown>): Promise<AutoChange[] | null> {
  const fields = Object.keys(data).filter((k) => data[k] !== undefined);
  if (!fields.length) return [];
  const row = await db("vehicle")
    .where({ id })
    .first(fields.map((f) => (DATE_COLS.has(f) ? db.raw(`to_char(${f}, 'YYYY-MM-DD') as ${f}`) : f)));
  if (!row) return null;
  const owners = new Map<string, string>(
    ((await db("vehicle_field_source").where({ vehicle_id: id }).whereIn("field", fields).select("field", "source")) as { field: string; source: string }[]).map((r) => [r.field, r.source]),
  );
  const out: AutoChange[] = [];
  for (const f of fields) {
    const current = row[f];
    if (current === null || current === undefined || current === "") continue; // filling an empty box
    if (sameValue(current, data[f])) continue; // not changed
    if (typeof current === "boolean" && !current && !data[f]) continue;
    const owner = owners.get(f) ?? "csv";
    if (!AUTO_SOURCES.has(owner)) continue; // a person's value (typed or overridden)
    out.push({ field: f, owner, from: ownerLabel(owner) });
  }
  return out;
}
