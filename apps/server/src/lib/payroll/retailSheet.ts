import type { Knex } from "knex";
import db from "../db";
import { fieldSources, recordChanges, sameValue, sheetMayWrite, type Change } from "../vehicleChanges";
import { dateOf, ensureRetailColumns, money, normalizeRow } from "./sheetTables";

// payroll package (2026-12-04): the retail columns of the STOCK_DATA upload.
//   RETAIL GROSS   Darren's retail pool (his buildRun: v.retailGross !== 0). Read when the sheet has the column;
//                  a blank cell leaves the book's value alone.
//   FUNDED DATE    (or FUNDED) the retail gate, when the sheet has such a column. Darren's sample sheet has none,
//                  so today the gate falls back to SALE PAID DATE (Settings > Book Rules (Payroll)). Same rule as the other sheet
//                  fields: a blank cell never wipes a date, and a date a full admin typed on the car stays.

export const FUNDED_HEADINGS = ["FUNDED DATE", "FUNDED"];

export interface RetailSheetResult {
  hasRetailGross: boolean;
  hasFunded: boolean;
  retailGrossSet: number; // cars whose RETAIL GROSS changed
  retailCars: number; // cars in the file with a RETAIL GROSS
  fundedSet: number;
  fundedKeptHand: number; // a different funded date in the sheet, left because a person typed one
}

export async function applyRetailColumns(rows: Record<string, string>[], q: Knex | Knex.Transaction = db): Promise<RetailSheetResult> {
  const norm = rows.map(normalizeRow);
  const heads = new Set(Object.keys(norm[0] ?? {}));
  const hasRetailGross = heads.has("RETAIL GROSS");
  const fundedCol = FUNDED_HEADINGS.find((h) => heads.has(h)) ?? null;
  const out: RetailSheetResult = { hasRetailGross, hasFunded: !!fundedCol, retailGrossSet: 0, retailCars: 0, fundedSet: 0, fundedKeptHand: 0 };
  if (!hasRetailGross && !fundedCol) return out;
  await ensureRetailColumns(q);

  const existing: { id: string; vin: string; retail_gross: string | null; funded_at: string | null }[] = await q("vehicle").select("id", "vin", "retail_gross", db.raw("to_char(funded_at, 'YYYY-MM-DD') as funded_at"));
  const byVin = new Map(existing.map((v) => [v.vin, v]));
  const owners = fundedCol ? await fieldSources(q, ["funded_at"]) : new Map<string, Map<string, string>>();
  const changes: Change[] = [];

  for (const r of norm) {
    const vin = (r["VIN"] || "").trim();
    const car = vin ? byVin.get(vin) : undefined;
    if (!car) continue;
    const patch: Record<string, unknown> = {};
    if (hasRetailGross) {
      // a blank cell leaves the book's value alone (the Dashboard package's retail columns read the same heading
      // into the same column, by the same rule, so the two never disagree)
      const gross = money(r["RETAIL GROSS"]);
      if (gross) out.retailCars++;
      if (gross !== null && !sameValue(car.retail_gross, gross)) {
        patch.retail_gross = gross;
        changes.push({ vehicleId: car.id, field: "retail_gross", oldValue: car.retail_gross, newValue: gross, source: "csv", by: "sheet upload" });
        out.retailGrossSet++;
      }
    }
    if (fundedCol) {
      const d = dateOf(r[fundedCol]);
      const owner = owners.get(car.id)?.get("funded_at");
      if (sheetMayWrite(car.funded_at, d, owner, "funded_at", false)) {
        patch.funded_at = d;
        changes.push({ vehicleId: car.id, field: "funded_at", oldValue: car.funded_at, newValue: d, source: "csv", by: "sheet upload" });
        out.fundedSet++;
      } else if (d && owner === "hand" && !sameValue(car.funded_at, d)) out.fundedKeptHand++;
    }
    if (Object.keys(patch).length) {
      await q("vehicle").where({ id: car.id }).update(patch);
      // the change is applied to the in-memory row too, so a VIN repeated in the file is compared with the new value
      Object.assign(car, patch);
    }
  }
  await recordChanges(q, changes);
  return out;
}
