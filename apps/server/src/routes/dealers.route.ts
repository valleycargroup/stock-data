import { Router } from "express";
import db from "../lib/db";
import { ensureVehiclePayrollColumns, ensureVehicleSoldToColumn } from "../lib/schema";

const router = Router();

// Every dealer who owes: sold, a dealer name on file, and dealer_paid_at
// still null. "Fully exposed" (per the handoff doc's money-on-the-street
// language) means both the car and the title have gone - delivered_at set
// and title_status showing it left (Sent or Clear).
router.get("/summary", async (_req, res) => {
  try {
    await ensureVehiclePayrollColumns();
    await ensureVehicleSoldToColumn();

    const owed = await db("vehicle")
      .whereNotNull("sold_to")
      .whereNotNull("sale_price")
      .whereNull("dealer_paid_at");

    const byDealer = new Map<
      string,
      { dealer: string; count: number; total: number; fullyExposedCount: number }
    >();

    for (const v of owed) {
      const dealer = v.sold_to as string;
      const entry = byDealer.get(dealer) || { dealer, count: 0, total: 0, fullyExposedCount: 0 };
      entry.count += 1;
      entry.total += Number(v.sale_price);
      const titleGone = v.title_status === "Sent" || v.title_status === "Clear";
      if (v.delivered_at && titleGone) entry.fullyExposedCount += 1;
      byDealer.set(dealer, entry);
    }

    const dealers = Array.from(byDealer.values()).sort((a, b) => b.total - a.total);
    const totalReceivable = dealers.reduce((s, d) => s + d.total, 0);
    const totalVehicles = dealers.reduce((s, d) => s + d.count, 0);

    return res.json({
      success: true,
      data: { dealers, totalReceivable, totalVehicles, dealerCount: dealers.length },
    });
  } catch (error) {
    console.error("Failed to build dealers summary", error);
    return res.status(500).json({ success: false, message: "Failed to build dealers summary" });
  }
});

router.get("/:dealer", async (req, res) => {
  try {
    await ensureVehiclePayrollColumns();
    await ensureVehicleSoldToColumn();

    const dealer = req.params.dealer;
    const vehicles = await db("vehicle")
      .where({ sold_to: dealer })
      .whereNotNull("sale_price")
      .whereNull("dealer_paid_at")
      .select("id", "vin", "stock_number", "sale_price", "sale_date", "delivered_at", "title_status")
      .orderBy("sale_date", "asc");

    if (vehicles.length === 0) {
      return res.status(404).json({ success: false, message: "No outstanding vehicles found for this dealer" });
    }

    return res.json({ success: true, data: { dealer, vehicles } });
  } catch (error) {
    console.error("Failed to load dealer detail", error);
    return res.status(500).json({ success: false, message: "Failed to load dealer detail" });
  }
});

export default router;
