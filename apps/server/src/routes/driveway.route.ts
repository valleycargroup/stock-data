import { Router } from "express";
import db from "../lib/db";
import { ensureDrivewayRegisterTable, ensureVehiclePayrollColumns } from "../lib/schema";

const router = Router();

// Reconciliation rule from the handoff doc: "the book CLOSES a row; a
// hand-kept register only RAISES one." A delivery date in vehicle.delivered_at
// beats an unticked register checkbox - it does NOT work in reverse. A
// register row marked delivered with no book date stays open, because a
// missing date in the book is precisely what the chase list exists to find.
router.get("/summary", async (_req, res) => {
  try {
    await ensureDrivewayRegisterTable();
    await ensureVehiclePayrollColumns();

    const register = await db("driveway_register").select("*");
    const vins = register.map((r) => r.vin);
    const vehicles = vins.length
      ? await db("vehicle").whereIn("vin", vins).select("vin", "delivered_at")
      : [];
    const deliveredByVin = new Map(vehicles.map((v) => [v.vin, v.delivered_at]));

    const rows = register.map((r) => {
      const bookDelivered = deliveredByVin.get(r.vin) ?? null;
      // Open only if the book has no delivery date - the register's own tick
      // never closes a row by itself.
      const open = !bookDelivered;
      return { ...r, book_delivered_at: bookDelivered, open };
    });

    const chaseList = rows.filter((r) => r.open);
    const falsePositives = rows.filter((r) => !r.marked_delivered && !r.open);

    return res.json({
      success: true,
      data: {
        totalRegisterRows: rows.length,
        chaseListCount: chaseList.length,
        chaseList: chaseList.slice(0, 200),
        falsePositiveCount: falsePositives.length,
      },
    });
  } catch (error) {
    console.error("Failed to build driveway summary", error);
    return res.status(500).json({ success: false, message: "Failed to build driveway summary" });
  }
});

export default router;
