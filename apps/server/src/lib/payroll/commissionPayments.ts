import type { Knex } from "knex";
import db from "../db";
import { foldName } from "../nameFold";
import type { ReportLine } from "../importReport";
import { ensurePayrollSheetTables } from "./sheetTables";

// The check number and paid date of a commission line, typed on Payroll > Sheet view (lib/payroll/commissionSheet.ts).
//
// The commission uploads write the paid dates from the sheets (the wholesale one over the line, the Buy Center one by
// replacing its lines, BC_PAID by filling blanks), so what a person typed is kept here, apart from the line, and laid back
// on after each of them, on the line for the same car, kind, person and amount. A typed value wins over the sheet's.
//
// If the sheet has since changed the amount or the person, the payment is NOT guessed onto the new line. It stays here and
// the line is held off the pay run (bookLines.ts "paid_before") until a person types its payment or says it is still owed,
// so nobody is paid twice because a sheet changed.

export interface CommissionPayment {
  check_number?: string | null;
  paid_date?: string | null; // YYYY-MM-DD
}
export interface KeptPayment {
  id: string;
  commission_id: string;
  vehicle_id: string;
  commission_type: string;
  staff: string;
  amount: string;
  typed: CommissionPayment;
  sheet_had: CommissionPayment & { paid_from?: string | null };
  typed_by: string | null;
  typed_at: Date;
}

let ensured: Promise<void> | null = null;
export function ensureCommissionPaymentTable(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await ensurePayrollSheetTables();
      await db.raw(`
        CREATE TABLE IF NOT EXISTS commission_payment (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          commission_id uuid NOT NULL UNIQUE, -- the line it is on now (an upload can replace the line, so no foreign key)
          vehicle_id uuid NOT NULL REFERENCES vehicle(id) ON DELETE CASCADE,
          commission_type text NOT NULL,
          staff text NOT NULL,
          amount numeric(12,2) NOT NULL,
          typed jsonb NOT NULL,
          sheet_had jsonb NOT NULL DEFAULT '{}'::jsonb,
          typed_by text,
          typed_at timestamptz NOT NULL DEFAULT now()
        );
        -- who typed the payment; set = what was typed is on the line now
        ALTER TABLE vehicle_commission ADD COLUMN IF NOT EXISTS payment_typed_by text;
      `);
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

type Line = { id: string; vehicle_id: string; commission_type: string; staff_id: string; amount: string; paid_at: string | null; check_number: string | null; paid_from: string | null; payment_typed_by: string | null };
const key = (vehicle: string, type: string, staff: string, amount: unknown) => `${vehicle}|${type}|${foldName(staff)}|${Number(amount).toFixed(2)}`;

// BC_PAID fills only blank lines, so the typed payments come off first: what it finds is what the sheets say
export async function liftTypedPayments(q: Knex | Knex.Transaction, types: string[]): Promise<void> {
  await ensureCommissionPaymentTable();
  await q.raw(
    `update vehicle_commission c set paid_at = (p.sheet_had->>'paid_date')::date, check_number = p.sheet_had->>'check_number',
            paid_from = p.sheet_had->>'paid_from', payment_typed_by = null
       from commission_payment p where p.commission_id = c.id and c.payment_typed_by is not null and c.commission_type = any(?)`,
    [types],
  );
}

// Lay the typed payments on the lines that do not carry them (an upload wrote over or replaced the line)
export async function layTypedPayments(q: Knex | Knex.Transaction, types: string[], report: ReportLine[] = []): Promise<void> {
  await ensureCommissionPaymentTable();
  const kept: KeptPayment[] = await q("commission_payment").whereIn("commission_type", types).orderBy("typed_at");
  if (!kept.length) return;
  const lines: Line[] = await q("vehicle_commission")
    .whereIn("vehicle_id", [...new Set(kept.map((k) => k.vehicle_id))])
    .whereIn("commission_type", types)
    .select("id", "vehicle_id", "commission_type", "staff_id", "amount", "check_number", "paid_from", "payment_typed_by", q.raw("to_char(paid_at, 'YYYY-MM-DD') as paid_at"));
  const byId = new Map(lines.map((l) => [l.id, l]));
  const todo = kept.filter((k) => !byId.get(k.commission_id)?.payment_typed_by);
  if (!todo.length) return;
  const cars = new Map((await q("vehicle").whereIn("id", todo.map((k) => k.vehicle_id)).select("id", "vin", "stock_number")).map((c) => [c.id, c]));
  const free = new Map<string, Line[]>();
  for (const l of lines) {
    if (l.payment_typed_by) continue;
    const k = key(l.vehicle_id, l.commission_type, l.staff_id, l.amount);
    free.set(k, [...(free.get(k) ?? []), l]);
  }
  for (const k of todo) {
    const same = free.get(key(k.vehicle_id, k.commission_type, k.staff, k.amount)) ?? [];
    const line = same.find((l) => l.id === k.commission_id) ?? same[0];
    const car = cars.get(k.vehicle_id);
    const where = { kind: "kept" as const, rowNumber: null, vin: car?.vin ?? null, stock: car?.stock_number ?? null };
    const by = k.typed_by ? ` by ${k.typed_by}` : "";
    if (!line) {
      if (k.typed.paid_date) {
        report.push({ ...where, column: "AMOUNT", sheetValue: null, bookValue: `${k.staff} ${Number(k.amount).toFixed(2)}, ${paymentText(k.typed)}`, reason: `This payment was typed in Stock Data${by}, and the sheet no longer has the commission as it was. Any new line for it waits on Payroll > Sheet view for someone to check, so it is not paid twice.` });
      }
      continue;
    }
    same.splice(same.indexOf(line), 1);
    if (k.typed.paid_date && line.paid_at && line.paid_at !== k.typed.paid_date) {
      report.push({ ...where, column: "PAID DATE", sheetValue: line.paid_at, bookValue: k.typed.paid_date, reason: `The paid date of ${k.staff}'s commission was typed in Stock Data${by}, so Stock Data kept it.` });
    }
    await q("vehicle_commission")
      .where({ id: line.id })
      .update({
        ...("paid_date" in k.typed ? { paid_at: k.typed.paid_date, paid_from: null } : {}),
        ...("check_number" in k.typed ? { check_number: k.typed.check_number } : {}),
        payment_typed_by: k.typed_by ?? "someone",
      });
    await q("commission_payment")
      .where({ id: k.id })
      .update({ commission_id: line.id, sheet_had: JSON.stringify({ paid_date: line.paid_at, check_number: line.check_number, paid_from: line.paid_from }) });
  }
}

export const paymentText = (p: CommissionPayment) => [p.check_number ? `check ${p.check_number}` : null, p.paid_date ? `paid ${p.paid_date}` : null].filter(Boolean).join(", ") || "not paid";

// The typed payments whose line is gone or changed: they hold what replaced it off the pay run
export async function paymentsOffTheirLine(vehicleId?: string): Promise<KeptPayment[]> {
  await ensureCommissionPaymentTable();
  return db("commission_payment as p")
    .whereRaw("p.typed->>'paid_date' is not null")
    .whereNotExists(db("vehicle_commission as c").whereRaw("c.id = p.commission_id and c.payment_typed_by is not null"))
    .modify((q) => void (vehicleId && q.where("p.vehicle_id", vehicleId)))
    .select("p.*");
}
