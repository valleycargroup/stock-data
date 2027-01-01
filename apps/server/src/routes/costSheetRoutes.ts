import type { Request, Router } from "express";
import { z } from "zod";
import { costVendors, filtersFrom, type CostArea } from "../lib/costReports";
import { setPayments } from "../lib/costPayments";
import { carLabel, noteChange } from "../lib/activityLog";
import { can, requirePermission } from "../middleware/requireAuth";

// The Sheet view of Recon and Transport: its vendor list, and typing a check number and paid date on the lines
// (lib/costPayments.ts). The lines themselves are the page's own GET /lines.
const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the paid date").refine((d) => {
  const t = Date.parse(`${d}T00:00:00Z`);
  // a check can be dated a few days ahead; a slip of the year can't get in
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d && d >= "2015-01-01" && t < Date.now() + 31 * 86400000;
}, "Check the paid date: it is too far away");
export const payFields = {
  check_number: z.string().trim().max(60).transform((v) => v || null).nullable().optional(),
  paid_date: dayString.nullable().optional(),
};
export const reasonField = z.string().trim().max(500).optional();
// ?q=&paid=&sort=&limit=&offset=… of the Payroll and Dealers Sheet views
export function sheetPage(req: Request) {
  const f: Record<string, string> = {};
  for (const k of ["q", "person", "dealer", "type", "paid", "month", "sort", "dir"]) if (typeof req.query[k] === "string" && req.query[k]) f[k] = (req.query[k] as string).slice(0, 200);
  return { f, limit: Math.min(500, Math.max(1, Number(req.query.limit) || 100)), offset: Math.max(0, Math.floor(Number(req.query.offset) || 0)) };
}
const schema = z
  .object({
    ids: z.array(z.string().uuid()).min(1, "Tick at least one line").max(500, "That is more than 500 lines at once"),
    ...payFields,
    reason: reasonField,
  })
  .refine((b) => b.check_number !== undefined || b.paid_date !== undefined, "Type a check number or pick a paid date");

export function addCostSheetRoutes(router: Router, area: CostArea) {
  router.get("/vendors", async (req, res) => {
    try {
      return res.json({ success: true, data: await costVendors(area, filtersFrom(req.query as Record<string, unknown>)) });
    } catch (error) {
      console.error(`Failed to list the ${area} vendors`, error);
      return res.status(500).json({ success: false, message: "Failed to list the vendors" });
    }
  });

  router.put("/lines/payment", requirePermission(`${area}.payments`), async (req, res) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the payment" });
    const { ids, check_number, paid_date, reason } = parsed.data;
    try {
      const result = await setPayments(
        area,
        [...new Set(ids)],
        { ...(check_number !== undefined ? { check_number } : {}), ...(paid_date !== undefined ? { paid_date } : {}) },
        { by: req.user?.email ?? null, reason: reason ?? "", mayChangeSheet: can(req, "vehicles.change_auto_values") },
      );
      if (!result.ok) return res.status(result.status).json({ success: false, message: result.message, needsReason: result.needsReason });
      for (const c of result.changes) noteChange(req, { recordType: "vehicle", recordId: c.vehicleId, recordLabel: carLabel({ vin: c.vin, stock_number: c.stock }), summary: c.text });
      return res.json({ success: true, data: { lines: result.lines } });
    } catch (error) {
      console.error(`Failed to save a ${area} payment`, error);
      return res.status(500).json({ success: false, message: "Failed to save. Nothing was changed." });
    }
  });
}
