import db from "./db";
import { foldName } from "./nameFold";
import { applyWholesaleCommissions, ensureWsRateTables } from "./wholesaleRates";

// Wholesale commission typed in by hand on a car's page (Michael 2026-12-16: "yes build it", for when the spreadsheet
// goes away and the rule from the apps misses a car: no Buyer in Fleet Command, no rep on the Auction purchase order, a
// one-off extra). One typed line per side (seller / buyer) per car: typing again changes it while it is unpaid.
// - A typed line is never touched by the rule ("Wholesale commission lines from the apps"): typing over a line the rule
//   made takes it over. A typed seller line also counts as the seller's commission in the rule's buyer half.
// - A wholesale commission sheet upload that has the car still writes over it (the sheet wins while it is uploaded).
// - Removing a typed line (only while unpaid) hands the side back to the rule on the spot.

export type WsSide = "seller" | "buyer";
export const WS_TYPE: Record<WsSide, "wholesale_seller" | "wholesale_buyer"> = { seller: "wholesale_seller", buyer: "wholesale_buyer" };

let ensured: Promise<void> | null = null;
export function ensureWsEntryTable(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await ensureWsRateTables();
      await db.raw(`
        CREATE TABLE IF NOT EXISTS ws_commission_entry (
          commission_id uuid PRIMARY KEY REFERENCES vehicle_commission(id) ON DELETE CASCADE,
          added_by text,
          added_by_email text,
          note text,
          added_at timestamptz NOT NULL DEFAULT now()
        );
      `);
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

/** The ids of a car's wholesale lines typed in by hand. */
export async function typedWsLineIds(vehicleId: string): Promise<Set<string>> {
  await ensureWsEntryTable();
  const ids = (await db("ws_commission_entry as e")
    .join("vehicle_commission as c", "c.id", "e.commission_id")
    .where("c.vehicle_id", vehicleId)
    .pluck("e.commission_id")) as string[];
  return new Set(ids);
}

export async function addWsEntry(
  input: { vehicleId: string; side: WsSide; person: string; amount: number; note: string | null },
  by: { name: string; email: string },
): Promise<{ id: string; replaced: { person: string; amount: number; from: "typed" | "rule" | "sheet" } | null }> {
  await ensureWsEntryTable();
  const type = WS_TYPE[input.side];
  const person = foldName(input.person);
  const result = await db.transaction(async (trx) => {
    // the car's unpaid line on this side, if any (typed, made by the rule, or from the sheet)
    const current = await trx("vehicle_commission as c")
      .leftJoin("ws_commission_entry as e", "e.commission_id", "c.id")
      .leftJoin("ws_rate_line as w", "w.commission_id", "c.id")
      .where({ "c.vehicle_id": input.vehicleId, "c.commission_type": type })
      .whereNull("c.paid_at")
      .whereNull("c.payment_id")
      .orderBy("c.created_at", "asc")
      .first("c.id", "c.staff_id", "c.amount", "e.commission_id as typed", "w.commission_id as rule");
    if (current) {
      await trx("vehicle_commission").where({ id: current.id }).update({ staff_id: person, amount: input.amount });
      await trx("ws_rate_line").where({ commission_id: current.id }).del(); // the rule lets go of it
      await trx("ws_commission_entry")
        .insert({ commission_id: current.id, added_by: by.name, added_by_email: by.email, note: input.note })
        .onConflict("commission_id")
        .merge({ added_by: by.name, added_by_email: by.email, note: input.note, added_at: trx.fn.now() });
      return {
        id: current.id as string,
        replaced: { person: current.staff_id as string, amount: Number(current.amount), from: (current.typed ? "typed" : current.rule ? "rule" : "sheet") as "typed" | "rule" | "sheet" },
      };
    }
    const [line] = await trx("vehicle_commission")
      .insert({ vehicle_id: input.vehicleId, payment_id: null, commission_type: type, staff_id: person, amount: input.amount, eligible_at: null, paid_at: null })
      .returning(["id"]);
    await trx("ws_commission_entry").insert({ commission_id: line.id, added_by: by.name, added_by_email: by.email, note: input.note });
    return { id: line.id as string, replaced: null };
  });
  // a typed seller line changes the rule's buyer half on this car: work it out again now, not at the next pull
  await applyWholesaleCommissions().catch((e) => console.error("[ws-entry] rule after a typed line failed", e));
  return result;
}

/** Only a typed line, not yet paid, can be removed; the rule then fills that side again if it can. */
export async function removeWsEntry(commissionId: string): Promise<boolean> {
  await ensureWsEntryTable();
  const entry = await db("ws_commission_entry").where({ commission_id: commissionId }).first();
  if (!entry) return false;
  const n = await db("vehicle_commission")
    .where({ id: commissionId })
    .whereIn("commission_type", ["wholesale_seller", "wholesale_buyer"])
    .whereNull("paid_at")
    .whereNull("payment_id")
    .del();
  if (n > 0) await applyWholesaleCommissions().catch((e) => console.error("[ws-entry] rule after a removal failed", e));
  return n > 0;
}
