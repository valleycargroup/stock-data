import { parse } from "csv-parse/sync";
import db from "./db";

// Real ingestion path for wholesale buyer/seller commission lines, replacing
// scripts/import-wholesale-comm.js's manual, insert-only run. Read out of
// the SAME main STOCK_DATA export already used for the vehicle import (it
// carries BUYER/SELLER/BUYER COMM/SELLER COMM/*_COMM_PD columns directly -
// no separate feed for this).
//
// Upserts by (vehicle_id, commission_type) instead of blindly inserting -
// verified against real data before writing this that a vehicle never has
// more than one wholesale_buyer or wholesale_seller row, so this key is
// safe (unlike BC commissions or cost lines, which can have many lines per
// vehicle and have no natural per-row key - see ingestBuyCenterComm.ts).
// This also means a later day's export correctly updates PD (paid) dates
// as they land, not just the first import.
//
// Only writes a line when the commission amount is > 0, which naturally
// excludes the two documented placeholder cases (Darren as BUYER on Buy
// Center cars, Darren as SELLER meaning no rep wholesaled it) - both are
// $0.00 by the handoff doc's own account.

function money(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(String(v).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function dateOf(v: string | undefined): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export interface WholesaleCommResult {
  rowsWithVin: number;
  unmatchedVehicle: number;
  inserted: number;
  updated: number;
}

export async function ingestWholesaleCommCsv(csvText: string): Promise<WholesaleCommResult> {
  const rows: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });
  const withVin = rows.filter((r) => (r["VIN"] || "").trim() && (r["MAKE"] || "").trim().toUpperCase() !== "DUMMY");

  const vins = Array.from(new Set(withVin.map((r) => r["VIN"].trim())));
  const vehicles = vins.length ? await db("vehicle").whereIn("vin", vins).select("id", "vin") : [];
  const vehicleByVin = new Map(vehicles.map((v) => [v.vin, v.id]));

  let unmatchedVehicle = 0;
  let inserted = 0;
  let updated = 0;

  async function upsertLine(
    vehicleId: string,
    commissionType: "wholesale_buyer" | "wholesale_seller",
    staffId: string,
    amount: number,
    paidAt: string | null,
  ) {
    const existing = await db("vehicle_commission")
      .where({ vehicle_id: vehicleId, commission_type: commissionType })
      .first();
    if (existing) {
      await db("vehicle_commission")
        .where({ id: existing.id })
        .update({ staff_id: staffId, amount, paid_at: paidAt });
      updated += 1;
    } else {
      await db("vehicle_commission").insert({
        vehicle_id: vehicleId,
        payment_id: null,
        commission_type: commissionType,
        staff_id: staffId,
        amount,
        eligible_at: null,
        paid_at: paidAt,
      });
      inserted += 1;
    }
  }

  for (const row of withVin) {
    const vehicleId = vehicleByVin.get(row["VIN"].trim());
    if (!vehicleId) {
      unmatchedVehicle += 1;
      continue;
    }

    const buyerComm = money(row["BUYER COMM"]);
    if (buyerComm && buyerComm > 0 && (row["BUYER"] || "").trim()) {
      await upsertLine(vehicleId, "wholesale_buyer", row["BUYER"].trim(), buyerComm, dateOf(row["BUYER COMM PD"]));
    }

    const sellerComm = money(row["SELLER COMM"]);
    if (sellerComm && sellerComm > 0 && (row["SELLER"] || "").trim()) {
      await upsertLine(vehicleId, "wholesale_seller", row["SELLER"].trim(), sellerComm, dateOf(row["SELLER COMM PD"]));
    }
  }

  return { rowsWithVin: withVin.length, unmatchedVehicle, inserted, updated };
}
