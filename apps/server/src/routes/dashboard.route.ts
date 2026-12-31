import { Router } from "express";
import db from "../lib/db";
import { carsBehind, dashboardPanels } from "../lib/dashboardPanels";
import { dashboardRetail } from "../lib/retailLeg";
import { auctionFeeCounts, auctionFeeOf, ensureBookExtras } from "../lib/bookExtras";

const router = Router();

// TOTAL COST per the handoff spec is purchase + pack + recon + in-trans +
// out-trans + kicked-trans (all now in vehicle_cost_line as of VB-819).
// GROSS also takes off the buy fee (the sheet's BUY FEE, or the Auction's), the
// same as the sheet's own GROSS column: SALE PRICE - TOTAL COST - BUY FEE held
// for all 3,751 sold rows of the 17 Sept export.
router.get("/summary", async (req, res) => {
  try {
    const yearsRows = await db("vehicle")
      .whereNotNull("sale_date")
      .distinct(db.raw("EXTRACT(YEAR FROM sale_date)::int as year"))
      .orderBy("year", "desc");
    const years = yearsRows.map((r) => r.year);

    const requestedYear = req.query.year ? Number(req.query.year) : undefined;
    const year = requestedYear && years.includes(requestedYear) ? requestedYear : years[0];

    if (!year) {
      return res.json({
        success: true,
        data: { years: [], year: null, units: 0, revenue: 0, gross: 0, grossPack: 0, gpu: 0, gpuPack: 0, channelMix: [], monthlyGpu: [], unsoldCount: 0, unsoldCost: 0 },
      });
    }

    // titles-dealers-reps package (2026-12-04): the auction fee paid counts in cost while Settings > Book Rules says so
    await ensureBookExtras();
    const feeCounts = await auctionFeeCounts();
    const yearRows = await db("vehicle")
      .whereNotNull("sale_date")
      .whereNotNull("sale_price")
      .whereRaw("EXTRACT(YEAR FROM sale_date) = ?", [year]);

    const vehicleIds = yearRows.map((v) => v.id);
    const costRows = vehicleIds.length
      ? await db("vehicle_cost_line")
          .whereIn("vehicle_id", vehicleIds)
          .whereIn("cost_type", ["recon", "retail_pdi", "pdi", "transport_in", "transport_out", "other"])
          .select("vehicle_id")
          .sum("amount as total")
          .groupBy("vehicle_id")
      : [];
    const costByVehicle = new Map(costRows.map((r) => [r.vehicle_id, Number(r.total)]));

    const feeBy = new Map(yearRows.map((v) => [v.id, auctionFeeOf(v, feeCounts)]));
    function otherCosts(vehicleId: string): number {
      return (costByVehicle.get(vehicleId) || 0) + (feeBy.get(vehicleId) || 0);
    }

    const units = yearRows.length;
    const revenue = yearRows.reduce((s, v) => s + Number(v.sale_price), 0);
    const grossPack = yearRows.reduce(
      (s, v) => s + (Number(v.sale_price) - Number(v.purchase_price || 0) - Number(v.buy_fee || 0) - otherCosts(v.id)),
      0,
    );
    const gross = yearRows.reduce(
      (s, v) =>
        s + (Number(v.sale_price) - Number(v.purchase_price || 0) - Number(v.pack_amount || 0) - Number(v.buy_fee || 0) - otherCosts(v.id)),
      0,
    );

    const channelCounts = new Map<string, number>();
    yearRows.forEach((v) => {
      const key = v.channel || "Unknown";
      channelCounts.set(key, (channelCounts.get(key) || 0) + 1);
    });
    const channelMix = Array.from(channelCounts.entries())
      .map(([channel, count]) => ({ channel, units: count }))
      .sort((a, b) => b.units - a.units);

    const monthBuckets = new Map<string, { units: number; gross: number }>();
    yearRows.forEach((v) => {
      const d = new Date(v.sale_date);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      const g = Number(v.sale_price) - Number(v.purchase_price || 0) - Number(v.pack_amount || 0) - Number(v.buy_fee || 0) - otherCosts(v.id);
      const existing = monthBuckets.get(key) || { units: 0, gross: 0 };
      monthBuckets.set(key, { units: existing.units + 1, gross: existing.gross + g });
    });
    const monthlyGpu = Array.from(monthBuckets.entries())
      .map(([month, { units: u, gross: g }]) => ({ month, units: u, gpu: u > 0 ? g / u : 0 }))
      .sort((a, b) => a.month.localeCompare(b.month));

    const unsold = await db("vehicle").whereNull("sale_price");
    const unsoldCount = unsold.length;
    const unsoldCostRows = unsold.length
      ? await db("vehicle_cost_line")
          .whereIn(
            "vehicle_id",
            unsold.map((v) => v.id),
          )
          .whereIn("cost_type", ["recon", "retail_pdi", "pdi", "transport_in", "transport_out", "other"])
          .select("vehicle_id")
          .sum("amount as total")
          .groupBy("vehicle_id")
      : [];
    const unsoldCostByVehicle = new Map(unsoldCostRows.map((r) => [r.vehicle_id, Number(r.total)]));
    const unsoldCost = unsold.reduce(
      (s, v) => s + Number(v.purchase_price || 0) + Number(v.pack_amount || 0) + (unsoldCostByVehicle.get(v.id) || 0) + auctionFeeOf(v, feeCounts),
      0,
    );

    return res.json({
      success: true,
      data: {
        years,
        year,
        units,
        revenue,
        gross,
        grossPack,
        gpu: units > 0 ? gross / units : 0,
        gpuPack: units > 0 ? grossPack / units : 0,
        channelMix,
        monthlyGpu,
        unsoldCount,
        unsoldCost,
      },
    });
  } catch (error) {
    console.error("Failed to build dashboard summary", error);
    return res.status(500).json({ success: false, message: "Failed to build dashboard summary" });
  }
});

// The rest of Darren's Main tab (lib/dashboardPanels.ts)
router.get("/panels", async (req, res) => {
  try {
    const year = Number(req.query.year) || new Date().getFullYear();
    return res.json({ success: true, data: await dashboardPanels(year) });
  } catch (error) {
    console.error("Failed to build dashboard panels", error);
    return res.status(500).json({ success: false, message: "Failed to build dashboard panels" });
  }
});

// dashboard-d2d package (2026-12-04): the retail back-end tiles and the retail second leg (lib/retailLeg.ts)
router.get("/retail", async (req, res) => {
  try {
    const year = Number(req.query.year) || new Date().getFullYear();
    return res.json({ success: true, data: await dashboardRetail(year) });
  } catch (error) {
    console.error("Failed to build the retail figures", error);
    return res.status(500).json({ success: false, message: "Failed to build the retail figures" });
  }
});

// The cars behind a number on the Dashboard
router.get("/cars", async (req, res) => {
  try {
    const year = Number(req.query.year) || new Date().getFullYear();
    const set = String(req.query.set || "");
    const cars = await carsBehind(set, year, String(req.query.q || ""));
    return res.json({ success: true, data: { total: cars.length, cars: cars.slice(0, 1000) } });
  } catch (error) {
    console.error("Failed to list the cars behind a dashboard number", error);
    return res.status(500).json({ success: false, message: "Failed to list the cars" });
  }
});

export default router;
