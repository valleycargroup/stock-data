import { parse } from "csv-parse/sync";
import db from "./db";
import { ensureDrivewayRegisterColumns } from "./titleBook";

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

// A bare "8/11" takes the sale's year (a pickup is at or after the sale, never months before it), as in
// Darren's reader; without this a bare day/month would be read as 2001.
function pickupDateOf(v: string | undefined, sold: string | null): string | null {
  const t = (v || "").trim();
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(t);
  if (!m) return dateOf(t);
  if (!sold) return null;
  let y = Number(sold.slice(0, 4));
  const mk = (yy: number) => `${yy}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  if (mk(y) < sold) y += 1;
  return mk(y);
}

export interface DrivewayResult {
  rawRows: number;
  withVin: number;
  inserted: number;
  updated: number;
}

export async function ingestDrivewayCsv(csvText: string): Promise<DrivewayResult> {
  await ensureDrivewayRegisterColumns();

  // The register's chase note sits in an unheadered column right after PICKUP DATE ("GET WITH DERREK",
  // "THEY PICKUP", "OLD SD"), so the header is read by position rather than by name (2026-11-10).
  const grid: string[][] = parse(csvText, { bom: true, relax_column_count: true, skip_empty_lines: true });
  const header = (grid[0] || []).map((h) => String(h || "").trim());
  const pickupCol = header.indexOf("PICKUP DATE");
  const noteCol = pickupCol >= 0 && header[pickupCol + 1] === "" ? pickupCol + 1 : header.indexOf("NOTE");
  const rows: Record<string, string>[] = grid.slice(1).map((cells) => {
    const r: Record<string, string> = {};
    header.forEach((h, i) => {
      if (h) r[h] = cells[i] ?? "";
    });
    r.__NOTE = noteCol >= 0 ? cells[noteCol] ?? "" : "";
    return r;
  });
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
      // the register writes TRUE / FALSE (Darren's reader tests TRUE); YES is accepted too
      marked_delivered: ["TRUE", "YES"].includes((row["MARKED DELIVERED?"] || "").trim().toUpperCase()),
      pickup_date: pickupDateOf(row["PICKUP DATE"], dateOf(row["SOLD DATE"])),
      // the pickup box holds a date when there is one and a chase note when there is not
      pickup_text: row["PICKUP DATE"]?.trim() || null,
      note: row.__NOTE?.trim() || null,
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
