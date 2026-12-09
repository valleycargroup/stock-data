import { parse } from "csv-parse/sync";
import { carMatcher } from "./vin";
import { fromAppRow } from "./sheetExports";
import db from "./db";
import { claimCsvImportKey, hashRow } from "./idempotency";
import { ensureBcEntryTable } from "./buyCenter";
// payroll package (2026-12-04): CHECK # is kept on the line, and the BC_PAID packet is laid over the new lines
import { applyBcPaid } from "./payroll/packet";
import { ensurePayrollSheetTables } from "./payroll/sheetTables";

// Real ingestion path for the BUY_CENTER_COMM feed, replacing
// scripts/import-buy-center-comm.js's manual, insert-only run.
//
// Unlike wholesale commissions (upserted by vehicle+role - see
// ingestWholesaleComm.ts), a vehicle can legitimately carry several BC
// commission lines (a multi-person split), and the feed has no per-row
// unique key: CHECK # covers many lines per check (2,143 rows, only 324
// distinct check numbers in the 17 Sept export) and there's no invoice-
// style column at all. So this can't upsert by a natural key - it instead
// hashes each row's own stable fields (stock, person, amount, check #, date
// paid, vendor/region) into an idempotency_key (source_system =
// 'csv_import', see lib/idempotency.ts) and skips any row already seen.
// Re-uploading the identical export is then a no-op; a new real line
// (even for the same person/car) still gets inserted, since its content -
// and therefore its hash - differs.
//
// Same limitations as the original script (see VB-817): commission_type is
// always 'bc_buyer' (no booker/buyer distinction in the feed), staff_id is
// the raw typed name, matched to `vehicle` by VIN when the sheet has a VIN
// column, otherwise by stock number with the fallbacks in lib/vin.ts.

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

export interface BuyCenterCommResult {
  rawRows: number;
  validRows: number;
  unmatchedVehicle: number;
  inserted: number;
  // Identical lines within this one file, collapsed to one.
  skippedDuplicate: number;
  // Lines from the previous upload that this upload replaced.
  replaced: number;
  // of the unmatched: a stock number that could be more than one car, left unmatched rather than guessed
  ambiguousStock: number;
  // how each kept row found its car: the sheet's VIN, its stock number, or the stock number read from a VIN's last 8
  matchedBy: { vin: number; stock: number; stockFromVin: number };
  // payroll package (2026-12-04): open lines the uploaded BC_PAID packet then gave a cheque number and paid date
  bcPaid?: { filled: number; already: number; clash: number; orphan: number };
}

export async function ingestBuyCenterCommCsv(csvText: string): Promise<BuyCenterCommResult> {
  const rows: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });
  // a row needs a VIN or a stock number, and a name; the VIN is used first when the sheet has one (lib/vin.ts)
  // a line exported from Stock Data that was typed in Stock Data (SOURCE column) is kept as it is: skipped
  const validRows = rows.filter((r) => !fromAppRow(r) && ((r["VIN"] || "").trim() || (r["STOCK"] || "").trim()) && (r["COMMISSIONS"] || "").trim());
  const matcher = await carMatcher();
  await ensurePayrollSheetTables();
  const matchedBy = { vin: 0, stock: 0, stockFromVin: 0 };
  let ambiguousStock = 0;

  // AN UPLOAD IS THE WHOLE FEED, so it replaces what the last upload left -
  // same reasoning as ingestCostLines.ts: the hash below only recognises a
  // line identical to one already seen, so a line edited in the sheet would
  // otherwise be added beside its old self and a deleted one would stay for
  // ever. A line already tied to a payment is kept: it has been paid out and
  // is no longer just a copy of the sheet.
  // Lines a full admin typed in by hand on the Buy Center tab (lib/buyCenter.ts) are not the sheet's, so
  // an upload leaves them too.
  let replaced = 0;
  if (validRows.length) {
    await ensureBcEntryTable();
    replaced = await db("vehicle_commission")
      .where({ commission_type: "bc_buyer" })
      .whereNull("payment_id")
      .whereNotIn("id", db("bc_commission_entry").select("commission_id"))
      .del();
    await db("idempotency_key").where({ source_system: "csv_import", event_type: "buy_center_comm" }).del();
  }

  let unmatchedVehicle = 0;
  let inserted = 0;
  let skippedDuplicate = 0;

  for (const row of validRows) {
    const m = matcher.match({ vin: row["VIN"], stock: row["STOCK"] });
    if (!m.id) {
      unmatchedVehicle += 1;
      if ("why" in m && m.why === "ambiguous") ambiguousStock += 1;
      continue;
    }
    const vehicleId = m.id;
    if (m.by === "vin") matchedBy.vin += 1;
    else if (m.by === "stock") matchedBy.stock += 1;
    else matchedBy.stockFromVin += 1;

    const amount = money(row["AMOUNT"]) ?? 0;
    const paidAt = dateOf(row["DATE PAID"]);
    const key = hashRow([
      (row["STOCK"] || row["VIN"] || "").trim(),
      row["COMMISSIONS"].trim(),
      amount,
      row["CHECK #"]?.trim() || "",
      paidAt,
      row["VENDOR"]?.trim() || "",
    ]);

    const claimed = await claimCsvImportKey("buy_center_comm", key);
    if (!claimed) {
      skippedDuplicate += 1;
      continue;
    }

    await db("vehicle_commission").insert({
      vehicle_id: vehicleId,
      payment_id: null,
      commission_type: "bc_buyer",
      staff_id: row["COMMISSIONS"].trim(),
      amount,
      eligible_at: null,
      paid_at: paidAt,
      check_number: row["CHECK #"]?.trim() || null,
    });
    inserted += 1;
  }

  const bcPaid = validRows.length ? await applyBcPaid() : undefined;
  return { rawRows: rows.length, validRows: validRows.length, unmatchedVehicle, ambiguousStock, matchedBy, inserted, skippedDuplicate, replaced, bcPaid };
}
