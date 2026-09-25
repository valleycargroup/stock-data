import { Router } from "express";
import db from "../lib/db";
import { ensureVehicleTitleColumns } from "../lib/schema";

const router = Router();

// Title state across the book - what's owed and who owes us. A vehicle is
// "title owed" once it's sold and nothing shows the title has left (no
// shipped/present date and title_status isn't Sent/Clear).
router.get("/summary", async (_req, res) => {
  try {
    await ensureVehicleTitleColumns();

    const sold = await db("vehicle")
      .whereNotNull("sale_date")
      .select(
        "id",
        "vin",
        "stock_number",
        "sale_date",
        "title_status",
        "title_shipped_at",
        "title_present_at",
        "title_number",
        "title_state",
      );

    const owed = sold.filter(
      (v) => !v.title_shipped_at && !v.title_present_at && v.title_status !== "Sent" && v.title_status !== "Clear",
    );

    const counts = {
      shipped: sold.filter((v) => v.title_shipped_at).length,
      present: sold.filter((v) => v.title_present_at).length,
      inHouse: sold.filter((v) => v.title_number).length,
      owed: owed.length,
    };

    return res.json({
      success: true,
      data: {
        counts,
        totalSold: sold.length,
        owed: owed.slice(0, 200).map((v) => ({
          id: v.id,
          vin: v.vin,
          stock_number: v.stock_number,
          sale_date: v.sale_date,
          title_status: v.title_status,
        })),
      },
    });
  } catch (error) {
    console.error("Failed to build titles summary", error);
    return res.status(500).json({ success: false, message: "Failed to build titles summary" });
  }
});

export default router;
