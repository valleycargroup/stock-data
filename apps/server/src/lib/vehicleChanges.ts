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
