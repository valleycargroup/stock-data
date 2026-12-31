import db from "../db";
import { ensureVehiclePayrollColumns, ensureVehicleSoldToColumn, ensureUserTable, ensureBankAccountTables } from "../schema";

// The pay run's tables (see lib/payrollRuns.ts for what the pay run is).

export type Lane = "wholesale" | "bc" | "retail";
export type Sweep = "all" | "period";
export type PayMethod = "pay_velocity" | "ach" | "check";

let payrollRunTablesEnsured = false;

export async function ensurePayrollRunTables() {
  if (payrollRunTablesEnsured) return;
  await ensureUserTable();
  await ensureVehiclePayrollColumns();
  await ensureVehicleSoldToColumn();
  await ensureBankAccountTables();
  await db.raw(`
    -- Payroll is its own permission on top of full admin (Darren, 8 Sept). Tech Support always has it.
    ALTER TABLE app_user ADD COLUMN IF NOT EXISTS payroll_access boolean NOT NULL DEFAULT false;

    CREATE TABLE IF NOT EXISTS pay_run (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      lane text NOT NULL,
      pay_date date NOT NULL,
      scheduled_date date,
      sweep text NOT NULL,
      window_start date,
      window_end date,
      sheet_count integer NOT NULL DEFAULT 0,
      line_count integer NOT NULL DEFAULT 0,
      total numeric(12,2) NOT NULL DEFAULT 0,
      closed_by text,
      closed_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_pay_run_pay_date ON pay_run(pay_date);

    CREATE TABLE IF NOT EXISTS pay_run_sheet (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pay_run_id uuid NOT NULL REFERENCES pay_run(id),
      staff_id text NOT NULL,
      method text NOT NULL,
      reference text,
      paid_date date,
      account_id uuid,
      account_label text,
      email text,
      total numeric(12,2) NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_pay_run_sheet_run ON pay_run_sheet(pay_run_id);

    -- A copy of every line as it went out. commission_id / vehicle_id are deliberately not
    -- foreign keys: a commission upload replaces its lines, and the record of what was paid
    -- must outlive that.
    CREATE TABLE IF NOT EXISTS pay_run_line (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pay_run_id uuid NOT NULL REFERENCES pay_run(id),
      sheet_id uuid NOT NULL REFERENCES pay_run_sheet(id),
      staff_id text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('commission', 'bonus', 'chargeback', 'buyback')),
      commission_id uuid,
      commission_type text,
      adjustment_id uuid,
      vehicle_id uuid,
      vin text,
      stock_number text,
      role text,
      sold_to text,
      delivered_at date,
      dealer_paid_at date,
      paid_for_at date,
      amount numeric(12,2) NOT NULL,
      reason text
    );
    CREATE INDEX IF NOT EXISTS idx_pay_run_line_run ON pay_run_line(pay_run_id);

    -- Bonuses and chargebacks keyed on the run before it closes (pay_run_id null = on the next run).
    CREATE TABLE IF NOT EXISTS pay_adjustment (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      lane text NOT NULL,
      staff_id text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('bonus', 'chargeback', 'buyback')),
      amount numeric(12,2) NOT NULL,
      reason text NOT NULL,
      vehicle_id uuid,
      vin text,
      stock_number text,
      bb_vehicle_id uuid,
      created_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      removed_at timestamptz,
      removed_by text,
      pay_run_id uuid REFERENCES pay_run(id)
    );
    CREATE INDEX IF NOT EXISTS idx_pay_adjustment_open ON pay_adjustment(lane) WHERE pay_run_id IS NULL AND removed_at IS NULL;

    -- How each person is paid, kept between visits (one row per lane and person).
    CREATE TABLE IF NOT EXISTS pay_sheet_detail (
      lane text NOT NULL,
      staff_id text NOT NULL,
      method text,
      reference text,
      paid_date date,
      account_id uuid,
      email text,
      updated_by text,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (lane, staff_id)
    );

    -- A suggested $100 buyback chargeback someone said not to take (settled some other way).
    CREATE TABLE IF NOT EXISTS pay_buyback_waive (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bb_vehicle_id uuid NOT NULL,
      staff_id text NOT NULL,
      reason text,
      created_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      removed_at timestamptz,
      removed_by text
    );
  `);
  payrollRunTablesEnsured = true;
}

// Payroll permission: "Open and close pay runs" (payroll.run) in Settings > Access. The old payroll_access column
// was moved into it once (lib/access.ts) and is no longer read.

export const round2 = (n: number) => Math.round(n * 100) / 100;
