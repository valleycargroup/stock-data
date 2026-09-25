import { Router } from "express";
import db from "../lib/db";

const router = Router();

// Grouped BC commission lines by person. See VB-817: the hand-entry form for
// new BC commission lines (per the handoff doc - this is entirely manual,
// "Michelle keys it in the sheet") is deliberately not built in this pass,
// read-only grouping only.
router.get("/", async (_req, res) => {
  try {
    const grouped = await db("vehicle_commission")
      .where({ commission_type: "bc_buyer" })
      .select("staff_id")
      .sum("amount as total")
      .count("* as count")
      .groupBy("staff_id")
      .orderByRaw("sum(amount) desc");

    return res.json({
      success: true,
      data: grouped.map((row) => ({ staff_id: row.staff_id, count: Number(row.count), total: Number(row.total) })),
    });
  } catch (error) {
    console.error("Failed to load buy center commissions", error);
    return res.status(500).json({ success: false, message: "Failed to load buy center commissions" });
  }
});

router.get("/:staffId", async (req, res) => {
  try {
    const staffId = req.params.staffId;
    const lines = await db("vehicle_commission")
      .where({ commission_type: "bc_buyer", staff_id: staffId })
      .join("vehicle", "vehicle.id", "vehicle_commission.vehicle_id")
      .select(
        "vehicle_commission.id",
        "vehicle_commission.amount",
        "vehicle_commission.paid_at",
        "vehicle.id as vehicle_id",
        "vehicle.vin",
        "vehicle.stock_number",
        "vehicle.purchase_date",
      )
      .orderBy("vehicle_commission.paid_at", "desc");

    if (lines.length === 0) {
      return res.status(404).json({ success: false, message: "No BC commission lines found for this staff ID" });
    }

    return res.json({ success: true, data: { staff_id: staffId, lines } });
  } catch (error) {
    console.error("Failed to load buy center rep detail", error);
    return res.status(500).json({ success: false, message: "Failed to load buy center rep detail" });
  }
});

export default router;
