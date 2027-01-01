import { parseSheet } from "./csvSheet";
import db from "./db";
import { ensureRepColumns } from "./reps";
import { markSheetCars } from "./wholesaleRates";
import type { ReportLine } from "./importReport";
import { ensureCommissionPaymentTable, layTypedPayments } from "./payroll/commissionPayments";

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
  rawRows: number;
  // what the upload did not take, and why (lib/importReport.ts)
  report: ReportLine[];
}

const COMM_DATE_COLUMNS = ["BUYER COMM PD", "SELLER COMM PD", "D.O.G.", "KICKED", "DATE TITLE SENT"];
const COMM_MONEY_COLUMNS = ["BUYER COMM", "SELLER COMM"];

export async function ingestWholesaleCommCsv(csvText: string): Promise<WholesaleCommResult> {
  await ensureRepColumns();
  await ensureCommissionPaymentTable();
  const rows: Record<string, string>[] = parseSheet(csvText, { columns: true });
  const report: ReportLine[] = [];
  const cell = (row: Record<string, string>, col: string) => (row[col] ?? "").trim() || null;
  const rowNumberOf = new Map<Record<string, string>, number>();
  rows.forEach((r, i) => {
    rowNumberOf.set(r, i + 2); // the header is row 1
    const vin = (r["VIN"] || "").trim();
    if (!vin) {
      if (Object.values(r).some((v) => (v ?? "").trim())) {
        report.push({ kind: "skipped", rowNumber: i + 2, vin: null, stock: cell(r, "STOCK #"), column: "VIN", sheetValue: null, bookValue: null, reason: "No VIN: a row is matched to its car by VIN." });
      }
    } else if ((r["MAKE"] || "").trim().toUpperCase() === "DUMMY") {
      report.push({ kind: "skipped", rowNumber: i + 2, vin, stock: cell(r, "STOCK #"), column: "MAKE", sheetValue: "DUMMY", bookValue: null, reason: "A DUMMY row (MAKE is DUMMY): not a car." });
    }
  });
  const withVin = rows.filter((r) => (r["VIN"] || "").trim() && (r["MAKE"] || "").trim().toUpperCase() !== "DUMMY");

  const vins = Array.from(new Set(withVin.map((r) => r["VIN"].trim())));
  const vehicles = vins.length ? await db("vehicle").whereIn("vin", vins).select("id", "vin") : [];
  const vehicleByVin = new Map(vehicles.map((v) => [v.vin, v.id]));

  let unmatchedVehicle = 0;
  const sheetCars = new Set<string>();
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
        .update({ staff_id: staffId, amount, paid_at: paidAt, check_number: null, payment_typed_by: null }); // the sheet has no check number; a typed payment goes back on below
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

  try {
    for (const row of withVin) await loadRow(row);
  } finally {
    await layTypedPayments(db, ["wholesale_buyer", "wholesale_seller"], report);
  }

  async function loadRow(row: Record<string, string>) {
    const rowNumber = rowNumberOf.get(row) ?? null;
    const vin = row["VIN"].trim();
    const stock = cell(row, "STOCK #");
    const vehicleId = vehicleByVin.get(vin);
    if (!vehicleId) {
      unmatchedVehicle += 1;
      report.push({ kind: "unmatched", rowNumber, vin, stock, column: "VIN", sheetValue: vin, bookValue: null, reason: "This VIN is not in Stock Data, so its commission and people were not loaded. Upload STOCK_DATA first, or check the VIN." });
      return;
    }
    sheetCars.add(vehicleId);
    for (const col of COMM_DATE_COLUMNS) {
      if (cell(row, col) && !dateOf(row[col])) report.push({ kind: "unreadable", rowNumber, vin, stock, column: col, sheetValue: cell(row, col), bookValue: null, reason: "Not a date the upload can read, so it was taken as blank." });
    }
    for (const col of COMM_MONEY_COLUMNS) {
      if (cell(row, col) && money(row[col]) === null) report.push({ kind: "unreadable", rowNumber, vin, stock, column: col, sheetValue: cell(row, col), bookValue: null, reason: "Not an amount the upload can read, so no commission line was written for it." });
    }
    for (const [commCol, personCol] of [["BUYER COMM", "BUYER"], ["SELLER COMM", "SELLER"]] as const) {
      if (money(row[commCol]) && !(row[personCol] || "").trim()) {
        report.push({ kind: "skipped", rowNumber, vin, stock, column: commCol, sheetValue: cell(row, commCol), bookValue: null, reason: `${commCol} has an amount but ${personCol} is blank, so no commission line was written (and an unpaid one from an earlier upload was removed).` });
      }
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
  // the spreadsheet has these cars: the apps' wholesale commission rule leaves them alone (lib/wholesaleRates.ts)
  await markSheetCars([...sheetCars]);

  return { rowsWithVin: withVin.length, unmatchedVehicle, inserted, updated, removed, rawRows: rows.length, report };
}
