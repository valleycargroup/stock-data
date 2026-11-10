import { Router } from "express";
import db from "../lib/db";
import { ensureVehicleAuditColumns } from "../lib/schema";

const router = Router();

const FLEET_ACCOUNTS = new Set(["UNITED RENTALS", "EZ K LIQUIDATORS", "HERC RENTALS", "GOLF CART FARM"]);

// Fleet audit: every value seen in the raw FLEET BC column, what our own
// classifyChannel() (scripts/import-stock-data.js) ruled it as, flagged if
// it doesn't match a known fleet account and isn't blank - "ruled" but
// worth a human glance, not a full "unruled, red panel" per the handoff doc
// (that needs the full spelling-variant fold table, not built here).
router.get("/fleet-audit", async (_req, res) => {
  try {
    await ensureVehicleAuditColumns();
    const rows = await db("vehicle").select("fleet_bc_raw", "from_raw", "channel");

    const byValue = new Map<string, { value: string; count: number; channels: Set<string> }>();
    rows.forEach((r) => {
      const value = r.fleet_bc_raw || "(blank)";
      const entry = byValue.get(value) || { value, count: 0, channels: new Set() };
      entry.count += 1;
      entry.channels.add(r.channel || "Unknown");
      byValue.set(value, entry);
    });

    const values = Array.from(byValue.values())
      .map((v) => ({ value: v.value, count: v.count, channels: Array.from(v.channels) }))
      .sort((a, b) => b.count - a.count);

    const worthReviewing = values.filter(
      (v) => v.value !== "(blank)" && !FLEET_ACCOUNTS.has(v.value.toUpperCase()) && v.channels.includes("BC fleet"),
    );

    return res.json({ success: true, data: { values, worthReviewing } });
  } catch (error) {
    console.error("Failed to build fleet audit", error);
    return res.status(500).json({ success: false, message: "Failed to build fleet audit" });
  }
});

// Re-verifies money rules against whatever's currently loaded, comparing
// OUR computed values against the main sheet's OWN TOTAL COST/GROSS/NET
// columns (source_total_cost/source_gross/source_net, backfilled
// separately) - two independent readings of the same source, not our own
// arithmetic checked against itself.
router.get("/verify", async (_req, res) => {
  try {
    await ensureVehicleAuditColumns();

    const vehicles = await db("vehicle")
      .whereNotNull("sale_price")
      .whereNotNull("source_total_cost")
      .select("id", "purchase_price", "pack_amount", "sale_price", "source_total_cost", "source_gross", "source_net", "buy_fee");

    const vehicleIds = vehicles.map((v) => v.id);
    const costRows = vehicleIds.length
      ? await db("vehicle_cost_line")
          .whereIn("vehicle_id", vehicleIds)
          .whereIn("cost_type", ["recon", "retail_pdi", "pdi", "transport_in", "transport_out", "other"])
          .select("vehicle_id")
          .sum("amount as total")
          .groupBy("vehicle_id")
      : [];
    const otherCostByVehicle = new Map(costRows.map((r) => [r.vehicle_id, Number(r.total)]));

    const commRows = vehicleIds.length
      ? await db("vehicle_commission")
          .whereIn("vehicle_id", vehicleIds)
          .whereIn("commission_type", ["wholesale_buyer", "wholesale_seller"])
          .select("vehicle_id")
          .sum("amount as total")
          .groupBy("vehicle_id")
      : [];
    const commByVehicle = new Map(commRows.map((r) => [r.vehicle_id, Number(r.total)]));

    const TOLERANCE = 1;
    let totalCostChecked = 0;
    let totalCostMatch = 0;
    let grossChecked = 0;
    let grossMatch = 0;
    let netChecked = 0;
    let netMatch = 0;

    for (const v of vehicles) {
      const otherCosts = otherCostByVehicle.get(v.id) || 0;
      const computedTotalCost = Number(v.purchase_price || 0) + Number(v.pack_amount || 0) + otherCosts;

      totalCostChecked++;
      if (Math.abs(computedTotalCost - Number(v.source_total_cost)) <= TOLERANCE) totalCostMatch++;

      if (v.source_gross !== null) {
        grossChecked++;
        const computedGross = Number(v.sale_price) - computedTotalCost - Number(v.buy_fee || 0);
        if (Math.abs(computedGross - Number(v.source_gross)) <= TOLERANCE) grossMatch++;
      }

      if (v.source_net !== null) {
        netChecked++;
        const commTotal = commByVehicle.get(v.id) || 0;
        const computedGross = Number(v.sale_price) - computedTotalCost - Number(v.buy_fee || 0);
        const computedNet = computedGross - commTotal;
        if (Math.abs(computedNet - Number(v.source_net)) <= TOLERANCE) netMatch++;
      }
    }

    return res.json({
      success: true,
      data: {
        rules: [
          { name: "TOTAL COST = purchase + pack + recon + in/out trans", checked: totalCostChecked, matched: totalCostMatch },
          { name: "GROSS = SALE PRICE - TOTAL COST - BUY FEE", checked: grossChecked, matched: grossMatch },
          { name: "NET = GROSS - SELLER COMM - BUYER COMM", checked: netChecked, matched: netMatch },
        ],
      },
    });
  } catch (error) {
    console.error("Failed to run rules verification", error);
    return res.status(500).json({ success: false, message: "Failed to run rules verification" });
  }
});

// Data-quality checks re-run against whatever's currently in the db -
// deliberately live queries, not stats cached from import time.
router.get("/data-check", async (_req, res) => {
  try {
    await ensureVehicleAuditColumns();

    const totalVehicles = await db("vehicle").count("* as n").first();
    const duplicateVins = await db("vehicle").select("vin").count("* as n").groupBy("vin").having(db.raw("count(*) > 1"));
    const missingOrigin = await db("vehicle").whereNull("origin").count("* as n").first();
    const missingChannel = await db("vehicle").whereNull("channel").count("* as n").first();
    const placeholderTitleDates = await db("vehicle")
      .where({ title_shipped_at: "2001-01-01" })
      .orWhere({ title_present_at: "2001-01-01" })
      .count("* as n")
      .first();
    const noPaymentRecord = await db("vehicle")
      .whereNotNull("sale_price")
      .whereNull("dealer_paid_at")
      .whereNull("delivered_at")
      .count("* as n")
      .first();

    return res.json({
      success: true,
      data: {
        totalVehicles: Number(totalVehicles?.n ?? 0),
        duplicateVinCount: duplicateVins.length,
        missingOrigin: Number(missingOrigin?.n ?? 0),
        missingChannel: Number(missingChannel?.n ?? 0),
        placeholderTitleDates: Number(placeholderTitleDates?.n ?? 0),
        soldNoDeliveryOrPaymentSignal: Number(noPaymentRecord?.n ?? 0),
      },
    });
  } catch (error) {
    console.error("Failed to run data check", error);
    return res.status(500).json({ success: false, message: "Failed to run data check" });
  }
});

export default router;
