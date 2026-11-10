import { parse } from "csv-parse/sync";
import db from "./db";
import { ensureRepColumns } from "./reps";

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
// Writes a line whenever the commission is not zero (Darren's own test,
// buyerComm !== 0, in his payroll run and rep face): a negative BUYER COMM is
// a loss charged back to the buyer and is real money (475 such rows in the
// 30 Sept export; before 10 Nov 2026 only amounts above zero were loaded).
// Zero still excludes the two placeholder cases (Darren as BUYER on Buy
// Center cars, Darren as SELLER meaning no rep wholesaled it).
//
// Also copies onto the car the sheet columns Buyers & Sellers needs and the
// book had nowhere else (lib/reps.ts): BUYER and SELLER as typed (so a car
// with no commission still has its people), D.O.G. (on the ground), KICKED
// and DATE TITLE SENT. These are sheet-only fields: no feed writes them.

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
  // unpaid lines from an earlier upload where the sheet now shows no commission
  removed: number;
}

export async function ingestWholesaleCommCsv(csvText: string): Promise<WholesaleCommResult> {
  await ensureRepColumns();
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

  // The sheet now shows no commission (or no person) on a side that has a line from an earlier upload:
  // the line came from the sheet, so it goes, unless it has been paid or tied to a payment.
  let removed = 0;
  async function dropUnpaidLine(vehicleId: string, commissionType: "wholesale_buyer" | "wholesale_seller") {
    removed += await db("vehicle_commission")
      .where({ vehicle_id: vehicleId, commission_type: commissionType })
      .whereNull("paid_at")
      .whereNull("payment_id")
      .del();
  }

  for (const row of withVin) {
    const vehicleId = vehicleByVin.get(row["VIN"].trim());
    if (!vehicleId) {
      unmatchedVehicle += 1;
      continue;
    }

    await db("vehicle")
      .where({ id: vehicleId })
      .update({
        buyer_rep: (row["BUYER"] || "").trim() || null,
        seller_rep: (row["SELLER"] || "").trim() || null,
        grounded_at: dateOf(row["D.O.G."]),
        kicked_at: dateOf(row["KICKED"]),
        // 1/1/2001 is the sheet's placeholder for "not sent", not a date
        title_sent_at: ((d) => (d && d >= "2005-01-01" ? d : null))(dateOf(row["DATE TITLE SENT"])),
      });

    const buyerComm = money(row["BUYER COMM"]);
    if (buyerComm && (row["BUYER"] || "").trim()) {
      await upsertLine(vehicleId, "wholesale_buyer", row["BUYER"].trim(), buyerComm, dateOf(row["BUYER COMM PD"]));
    } else {
      await dropUnpaidLine(vehicleId, "wholesale_buyer");
    }

    const sellerComm = money(row["SELLER COMM"]);
    if (sellerComm && (row["SELLER"] || "").trim()) {
      await upsertLine(vehicleId, "wholesale_seller", row["SELLER"].trim(), sellerComm, dateOf(row["SELLER COMM PD"]));
    } else {
      await dropUnpaidLine(vehicleId, "wholesale_seller");
    }
  }

  return { rowsWithVin: withVin.length, unmatchedVehicle, inserted, updated, removed };
}
