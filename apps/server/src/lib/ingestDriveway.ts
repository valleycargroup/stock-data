import { parse } from "csv-parse/sync";
import db from "./db";
import { ensureDrivewayRegisterTable } from "./schema";

// Real ingestion path for the DRIVEWAY feed, replacing
// scripts/import-driveway.js's manual, insert-only run. Upserts by VIN,
// most-current SOLD DATE wins (same rule as the main book's own ingestion)
// - checked against the real export first: 178 of 179 VIN'd rows are
// already unique, one VIN appears twice, so a straight insert-only script
// would leave a stray duplicate row in the chase list on any re-upload.

function dateOf(v: string | undefined): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export interface DrivewayResult {
  rawRows: number;
  withVin: number;
  inserted: number;
  updated: number;
}

export async function ingestDrivewayCsv(csvText: string): Promise<DrivewayResult> {
  await ensureDrivewayRegisterTable();

  const rows: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });
  const byVin = new Map<string, { row: Record<string, string>; soldDate: string }>();
  rows.forEach((row) => {
    const vin = (row["VIN"] || "").trim();
    if (!vin) return;
    const soldDate = dateOf(row["SOLD DATE"]) || "";
    const existing = byVin.get(vin);
    if (!existing || soldDate >= existing.soldDate) {
      byVin.set(vin, { row, soldDate });
    }
  });

  let inserted = 0;
  let updated = 0;

  for (const [vin, { row }] of byVin) {
    const values = {
      vin,
      sold_date: dateOf(row["SOLD DATE"]),
      year: row["YEAR"]?.trim() || null,
      make: row["MAKE"]?.trim() || null,
      model: row["MODEL"]?.trim() || null,
      state: row["STATE"]?.trim() || null,
      seller: row["SELLER"]?.trim() || null,
      marked_delivered: (row["MARKED DELIVERED?"] || "").trim().toUpperCase() === "YES",
      pickup_date: dateOf(row["PICKUP DATE"]),
    };

    const existing = await db("driveway_register").where({ vin }).first();
    if (existing) {
      await db("driveway_register").where({ id: existing.id }).update(values);
      updated += 1;
    } else {
      await db("driveway_register").insert(values);
      inserted += 1;
    }
  }

  return { rawRows: rows.length, withVin: byVin.size, inserted, updated };
}
