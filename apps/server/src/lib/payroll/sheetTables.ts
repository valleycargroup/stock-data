import type { Knex } from "knex";
import db from "../db";

// payroll package (2026-12-04): the tables behind the three payroll sheets Darren's build loads (his 17 Sept
// handoff, export-09-17/): PAYROLL (the run as it went out: base, commission, other, hours per cheque), BC_PAID
// (cheque number and pay date per Buy Center commission line, off the signed pay sheets) and CHG_COLLECTED
// (chargebacks already taken off people). Each upload replaces that sheet's previous upload. Plus the retail
// columns on the car (RETAIL GROSS from STOCK_DATA, the funded date).

let retailEnsured = false;
/** vehicle.retail_gross (the sheet's RETAIL GROSS) and vehicle.funded_at (the retail gate). */
export async function ensureRetailColumns(q: Knex | Knex.Transaction = db) {
  if (retailEnsured) return;
  await q.raw(`
    ALTER TABLE vehicle
    ADD COLUMN IF NOT EXISTS retail_gross numeric(12,2),
    ADD COLUMN IF NOT EXISTS funded_at date
  `);
  retailEnsured = true;
}

let sheetsEnsured = false;
export async function ensurePayrollSheetTables() {
  if (sheetsEnsured) return;
  await db.raw(`
    -- which cheque paid a commission line, and which sheet filled its paid date (BC_PAID fills only a blank)
    ALTER TABLE vehicle_commission
    ADD COLUMN IF NOT EXISTS check_number text,
    ADD COLUMN IF NOT EXISTS paid_from text;

    -- every payroll sheet upload: what it was and what it did
    CREATE TABLE IF NOT EXISTS payroll_sheet_upload (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      sheet text NOT NULL,
      file_name text,
      rows integer NOT NULL DEFAULT 0,
      result jsonb,
      uploaded_by text,
      uploaded_at timestamptz NOT NULL DEFAULT now()
    );

    -- PAYROLL: one row per cheque (Darren's packet, half two). Hours carry no dollars: the sheets have no rate.
    CREATE TABLE IF NOT EXISTS payroll_packet_row (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      row_no integer NOT NULL,
      pay_date date,
      check_number text,
      entity text,
      person text NOT NULL,
      person_raw text,
      channel text NOT NULL,
      base numeric(12,2),
      commission numeric(12,2),
      other numeric(12,2),
      other_note text,
      hours numeric(10,4),
      ot numeric(10,4),
      holiday numeric(10,4),
      hourly boolean NOT NULL DEFAULT false,
      note text,
      uploaded_at timestamptz NOT NULL DEFAULT now()
    );

    -- BC_PAID: cheque number and pay date per Buy Center commission line (Darren's packet, half one)
    CREATE TABLE IF NOT EXISTS bc_paid_row (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      row_no integer NOT NULL,
      stock text,
      vin text,
      person text NOT NULL,
      person_raw text,
      amount numeric(12,2) NOT NULL,
      check_number text,
      date_paid date NOT NULL,
      vendor text,
      source text,
      vehicle_text text,
      vehicle_id uuid,
      matched_by text,
      status text,
      commission_id uuid,
      line_paid_at date,
      line_check text,
      uploaded_at timestamptz NOT NULL DEFAULT now()
    );

    -- CHG_COLLECTED: chargebacks already taken off people. SCOPE ALL = a blanket (every buyback that came back on
    -- or before THROUGH); otherwise one car (STOCK or VIN), optionally one person.
    CREATE TABLE IF NOT EXISTS chg_collected_row (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      row_no integer NOT NULL,
      scope text NOT NULL,
      through date,
      stock text,
      vin text,
      who text,
      amount numeric(12,2),
      source text,
      vehicle_id uuid,
      base_vin text,
      uploaded_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  sheetsEnsured = true;
}

export type PayrollSheet = "PAYROLL" | "BC_PAID" | "CHG_COLLECTED";

export async function logSheetUpload(q: Knex | Knex.Transaction, sheet: PayrollSheet, fileName: string | null, rows: number, result: unknown, by: string | null) {
  await q("payroll_sheet_upload").insert({ sheet, file_name: fileName, rows, result: JSON.stringify(result), uploaded_by: by });
}

export async function lastSheetUploads(q: Knex | Knex.Transaction = db): Promise<Record<PayrollSheet, { file_name: string | null; rows: number; uploaded_by: string | null; uploaded_at: string } | null>> {
  await ensurePayrollSheetTables();
  const rows = await q("payroll_sheet_upload").distinctOn("sheet").orderBy([{ column: "sheet" }, { column: "uploaded_at", order: "desc" }]).select("sheet", "file_name", "rows", "uploaded_by", "uploaded_at");
  const out: Record<PayrollSheet, { file_name: string | null; rows: number; uploaded_by: string | null; uploaded_at: string } | null> = { PAYROLL: null, BC_PAID: null, CHG_COLLECTED: null };
  for (const r of rows) out[r.sheet as PayrollSheet] = { file_name: r.file_name, rows: r.rows, uploaded_by: r.uploaded_by, uploaded_at: new Date(r.uploaded_at).toISOString() };
  return out;
}

// ---------------------------------------------------------------- reading sheet cells (as the other uploads do)

export function money(v: string | undefined): number | null {
  if (v === undefined || v === null) return null;
  const t = String(v).trim();
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || /^-/.test(t.replace(/[$\s]/g, ""));
  const n = Number(t.replace(/[$,()\s-]/g, ""));
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

export function dateOf(v: string | undefined): string | null {
  if (!v || !String(v).trim()) return null;
  const t = String(v).trim();
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export const text = (v: string | undefined) => {
  const t = String(v ?? "").trim();
  return t || null;
};

/** the row with its headings trimmed and upper-cased, so "Check # " and "CHECK #" are the same column */
export function normalizeRow(row: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(row)) out[k.trim().toUpperCase()] = row[k];
  return out;
}
