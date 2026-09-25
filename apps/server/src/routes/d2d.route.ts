import { Router } from "express";
import db from "../lib/db";
import { ensureD2dDealTable } from "../lib/schema";

const router = Router();

// D2D: 10% of each fee to its side (per the handoff doc); this reports the
// fees themselves rather than computing the commission split, since no
// commission_type exists yet for d2d_rep against this separate deal book.
router.get("/summary", async (_req, res) => {
  try {
    await ensureD2dDealTable();

    const deals = await db("d2d_deal").orderBy("sale_date", "desc");

    const totalSaleFee = deals.reduce((s, d) => s + Number(d.sale_fee || 0), 0);
    const totalBuyFee = deals.reduce((s, d) => s + Number(d.buy_fee || 0), 0);
    const totalGoodwill = deals.reduce((s, d) => s + Number(d.goodwill || 0), 0);

    const monthBuckets = new Map<string, { count: number; saleFee: number; buyFee: number }>();
    deals.forEach((d) => {
      if (!d.sale_date) return;
      const date = new Date(d.sale_date);
      const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
      const entry = monthBuckets.get(key) || { count: 0, saleFee: 0, buyFee: 0 };
      entry.count += 1;
      entry.saleFee += Number(d.sale_fee || 0);
      entry.buyFee += Number(d.buy_fee || 0);
      monthBuckets.set(key, entry);
    });
    const monthly = Array.from(monthBuckets.entries())
      .map(([month, v]) => ({ month, ...v }))
      .sort((a, b) => a.month.localeCompare(b.month));

    return res.json({
      success: true,
      data: {
        dealCount: deals.length,
        totalSaleFee,
        totalBuyFee,
        totalGoodwill,
        monthly,
        deals: deals.map((d) => ({
          id: d.id,
          vin: d.vin,
          stock_number: d.stock_number,
          seller: d.seller,
          sold_to: d.sold_to,
          sale_date: d.sale_date,
          vehicle_price: d.vehicle_price,
          sale_fee: d.sale_fee,
          buy_fee: d.buy_fee,
          goodwill: d.goodwill,
        })),
      },
    });
  } catch (error) {
    console.error("Failed to build D2D summary", error);
    return res.status(500).json({ success: false, message: "Failed to build D2D summary" });
  }
});

export default router;
