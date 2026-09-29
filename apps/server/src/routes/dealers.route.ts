import { Router } from "express";
import db from "../lib/db";
import { ensureVehiclePayrollColumns, ensureVehicleSoldToColumn, ensureVehicleTitleColumns } from "../lib/schema";

const router = Router();

// Every dealer who owes: sold, a dealer name on file, and dealer_paid_at
// still null. "Fully exposed" (per the handoff doc's money-on-the-street
// language) means both the car and the title have gone - delivered_at set
// and the title shipped out.
//
// Bug fix 2026-09-29: this used to check title_status === "Sent" - "Sent"
// was never a real status (confirmed with Darren, see title.schema.ts's
// TITLE_STATUSES) and never appeared in the data, so this branch never
// actually fired. Fixed to check title_shipped_at, the real date field that
// records exactly this event - "read from dates, not flags" per the 8 Sept
// handoff's own warning about trusting status/checkbox fields.
router.get("/summary", async (_req, res) => {
  try {
    await ensureVehiclePayrollColumns();
    await ensureVehicleSoldToColumn();
    await ensureVehicleTitleColumns();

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
      const titleGone = Boolean(v.title_shipped_at) || v.title_status === "Clear";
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
    await ensureVehicleTitleColumns();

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
