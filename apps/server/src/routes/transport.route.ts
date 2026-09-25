import { Router } from "express";
import db from "../lib/db";

const router = Router();

// Transport: in/out (real cost_type values) + kicked (stored as 'other'
// with a "[KICKED]" description prefix - see the import script for why).
// The handoff doc asks for PHX and DAL as separate TABS, not a filter - this
// first cut gives a location breakdown within one summary instead
// (see VB-819); splitting into genuinely separate views is a follow-up.
router.get("/summary", async (_req, res) => {
  try {
    const rows = await db("vehicle_cost_line")
      .join("vehicle", "vehicle.id", "vehicle_cost_line.vehicle_id")
      .whereIn("vehicle_cost_line.cost_type", ["transport_in", "transport_out", "other"])
      .select(
        "vehicle_cost_line.cost_type",
        "vehicle_cost_line.description",
        "vehicle_cost_line.amount",
        "vehicle.location",
      );

    const kicked = rows.filter((r) => (r.description || "").startsWith("[KICKED]"));
    const inTrans = rows.filter((r) => r.cost_type === "transport_in");
    const outTrans = rows.filter((r) => r.cost_type === "transport_out");

    function summarize(list: typeof rows) {
      const total = list.reduce((s, r) => s + Number(r.amount), 0);
      const byLocation = new Map<string, { total: number; count: number }>();
      list.forEach((r) => {
        const loc = (r.location || "Unknown").toUpperCase().includes("PHOENIX")
          ? "Phoenix"
          : (r.location || "Unknown").toUpperCase().includes("DALLAS")
            ? "Dallas"
            : "Other";
        const entry = byLocation.get(loc) || { total: 0, count: 0 };
        entry.total += Number(r.amount);
        entry.count += 1;
        byLocation.set(loc, entry);
      });
      return {
        total,
        count: list.length,
        byLocation: Array.from(byLocation.entries()).map(([location, v]) => ({ location, ...v })),
      };
    }

    return res.json({
      success: true,
      data: {
        in: summarize(inTrans),
        out: summarize(outTrans),
        kicked: summarize(kicked),
      },
    });
  } catch (error) {
    console.error("Failed to build transport summary", error);
    return res.status(500).json({ success: false, message: "Failed to build transport summary" });
  }
});

export default router;
