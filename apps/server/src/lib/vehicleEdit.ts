import db from "./db";
import { recordChanges, sameValue, type Change } from "./vehicleChanges";
import type { VehicleUpdateInput } from "../schemas/vehicle.schema";

// One edit of a car's fields by a person, as the car page saves it (routes/vehicle.route.ts PUT /:id) and as an
// approved proposed change applies it (lib/proposals.ts). A field edited this way is the person's from now on: no
// feed overwrites it (lib/vehicleChanges.ts). The caller checks permissions and writes the Activity change log.
// An override (opts.overrideReason, 16 Dec review meeting): the fields changed become overrides with that reason, and
// nothing writes over them (lib/vehicleChanges.ts). A plain edit of an overridden field hands it back to the normal rules.
export async function editVehicle(id: string, data: VehicleUpdateInput, by: string | null, opts: { overrideReason?: string | null } = {}) {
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
      .map(([field, value]): Change => ({ vehicleId: before.id, field, oldValue: before[field], newValue: value, source: opts.overrideReason ? "override" : "hand", by, reason: opts.overrideReason ?? null }));
    await recordChanges(trx, changes);
    return { before, updated, changes };
  });
}
