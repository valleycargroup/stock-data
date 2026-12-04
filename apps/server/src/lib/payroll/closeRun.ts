import db from "../db";
import type { Lane, Sweep } from "./schema";
import { buildRun } from "./buildRun";

// Closing a run is the write his file could not do: it stamps paid_at on the commission lines,
// saves the run, its sheets and every line, and marks the bonuses/chargebacks as taken. Nothing
// is ever deleted: a removed bonus or a waived buyback is marked, not dropped.

export async function closeRun(lane: Lane, payDate: string, sweep: Sweep, expectedTotal: number, closedBy: string, today: string): Promise<{ ok: true; run_id: string; stamped: number; total: number; sheets: number } | { ok: false; message: string; problems?: string[] }> {
  if (lane === "retail") return { ok: false, message: "There is nothing to pay in the retail lane." };
  const run = await buildRun(lane, payDate, sweep, today);
  if (!run.sheets.length) return { ok: false, message: "There is nothing on this run to close." };
  if (Math.abs(run.total - expectedTotal) > 0.005) {
    return { ok: false, message: `The run changed since this page was loaded (now ${run.total.toFixed(2)}, the page showed ${expectedTotal.toFixed(2)}). Reload and check it again before closing.` };
  }
  const problems = run.sheets.filter((s) => s.missing.length).map((s) => `${s.staff_id}: ${s.missing.join(", ")}`);
  if (problems.length) return { ok: false, message: `${problems.length} pay sheet${problems.length === 1 ? " is" : "s are"} missing payment details.`, problems };

  const accounts: { id: string; account_name: string | null; bank: string | null; last_four: string | null }[] = await db("bank_account").select("id", "account_name", "bank", "last_four");
  const acctLabel = (id: string | null) => {
    const a = accounts.find((x) => x.id === id);
    return a ? `${a.account_name || a.bank || ""}${a.last_four ? ` ****${a.last_four}` : ""}` : null;
  };

  return db.transaction(async (trx) => {
    const [runRow] = await trx("pay_run")
      .insert({
        lane,
        pay_date: run.pay_date,
        scheduled_date: run.scheduled_date,
        sweep,
        window_start: run.window.start,
        window_end: run.window.end,
        sheet_count: run.sheets.length,
        line_count: run.line_count,
        total: run.total,
        closed_by: closedBy,
      })
      .returning("id");
    const runId: string = runRow.id ?? runRow;
    let stamped = 0;
    for (const s of run.sheets) {
      const [sheetRow] = await trx("pay_run_sheet")
        .insert({
          pay_run_id: runId,
          staff_id: s.staff_id,
          method: s.detail.method,
          reference: s.detail.reference,
          paid_date: s.detail.paid_date,
          account_id: s.detail.account_id,
          account_label: acctLabel(s.detail.account_id),
          email: s.detail.email,
          total: s.total,
        })
        .returning("id");
      const sheetId: string = sheetRow.id ?? sheetRow;
      const lineRows = s.lines.map((l) => ({
        pay_run_id: runId,
        sheet_id: sheetId,
        staff_id: s.staff_id,
        kind: "commission",
        commission_id: l.commission_id,
        commission_type: l.commission_type,
        vehicle_id: l.vehicle_id,
        vin: l.vin,
        stock_number: l.stock_number,
        role: l.role,
        sold_to: l.other_party,
        delivered_at: l.delivered_at,
        dealer_paid_at: l.dealer_paid_at,
        paid_for_at: l.paid_for_at,
        amount: l.amount,
      }));
      const adjRows = s.adjustments.map((a) => ({
        pay_run_id: runId,
        sheet_id: sheetId,
        staff_id: s.staff_id,
        kind: a.kind,
        adjustment_id: a.id,
        vehicle_id: a.vehicle_id,
        vin: a.vin,
        stock_number: a.stock_number,
        amount: a.amount,
        reason: a.reason,
      }));
      for (let i = 0; i < lineRows.length; i += 500) await trx("pay_run_line").insert(lineRows.slice(i, i + 500));
      if (adjRows.length) await trx("pay_run_line").insert(adjRows);
      const ids = s.lines.map((l) => l.commission_id);
      for (let i = 0; i < ids.length; i += 500) {
        stamped += await trx("vehicle_commission").whereIn("id", ids.slice(i, i + 500)).whereNull("paid_at").update({ paid_at: run.pay_date });
      }
      if (s.adjustments.length) {
        await trx("pay_adjustment").whereIn("id", s.adjustments.map((a) => a.id)).whereNull("pay_run_id").update({ pay_run_id: runId });
      }
      // keep how this person is paid for next time; the reference and date belong to this run only
      await trx("pay_sheet_detail").where({ lane, staff_id: s.staff_id }).update({ reference: null, paid_date: null });
    }
    return { ok: true as const, run_id: runId, stamped, total: run.total, sheets: run.sheets.length };
  });
}
