import { Router } from "express";
import db from "../lib/db";
import { ensureVehiclePayrollColumns } from "../lib/schema";
import { foldName } from "../lib/nameFold";

const router = Router();

// Commission gates per the handoff doc:
//   wholesale (wholesale_buyer/wholesale_seller): delivered AND dealer paid
//   buy center (bc_buyer): we paid for the vehicle
//   retail: funded - not modeled yet, no retail commission_type exists in
//     this schema and no retail feed has been ingested (see VB-819/VB-824)
//
// Three numbers per person, same definitions as the handoff doc:
//   earned  - the commission the car generated, whatever state it's in
//   paid    - a paid_at date is keyed on the commission line
//   due     - earned, unpaid, and the gate is met
//   waiting - earned, unpaid, gate not met (not a debt yet)
//
// Deliberately NOT built here: the pay calendar (semi-monthly/biweekly
// rollforward), a real payroll_run table/workflow, and chargebacks/buybacks
// - see VB-818's ticket for what's deferred.
router.get("/summary", async (req, res) => {
  try {
    await ensureVehiclePayrollColumns();

    const rows = await db("vehicle_commission")
      .join("vehicle", "vehicle.id", "vehicle_commission.vehicle_id")
      .select(
        "vehicle_commission.staff_id",
        "vehicle_commission.commission_type",
        "vehicle_commission.amount",
        "vehicle_commission.paid_at",
        "vehicle.delivered_at",
        "vehicle.dealer_paid_at",
        "vehicle.paid_for_at",
      );

    const byStaff = new Map<
      string,
      { staff_id: string; earned: number; paid: number; due: number; waiting: number }
    >();

    for (const row of rows) {
      // Folded, but NOT BC_EXCLUDE-filtered - that exclusion is about the
      // Buy Center leaderboard display specifically ("leave him out" of the
      // board), not about the money itself. Payroll tracks every real
      // dollar earned/paid/due, same as the 17 Sept source keeps excluded
      // BC lines in a side list (bccEx) so "the data checks can count every
      // dollar paid, not just the dollars we chose to report on."
      const staffId = foldName(row.staff_id as string);
      const amount = Number(row.amount);
      const isPaid = row.paid_at !== null;
      const gateMet =
        row.commission_type === "bc_buyer"
          ? row.paid_for_at !== null
          : row.delivered_at !== null && row.dealer_paid_at !== null;

      const entry = byStaff.get(staffId) || { staff_id: staffId, earned: 0, paid: 0, due: 0, waiting: 0 };
      entry.earned += amount;
      if (isPaid) {
        entry.paid += amount;
      } else if (gateMet) {
        entry.due += amount;
      } else {
        entry.waiting += amount;
      }
      byStaff.set(staffId, entry);
    }

    let summary = Array.from(byStaff.values()).sort((a, b) => b.earned - a.earned);

    // A wholesale_rep sees only their own row - "no other reps" per the
    // 8 Sept handoff, same rule as the leaderboard. See VB-829.
    if (req.user!.role === "wholesale_rep") {
      summary = summary.filter((row) => row.staff_id === req.user!.staffId);
    }

    return res.json({ success: true, data: summary });
  } catch (error) {
    console.error("Failed to build payroll summary", error);
    return res.status(500).json({ success: false, message: "Failed to build payroll summary" });
  }
});

export default router;
