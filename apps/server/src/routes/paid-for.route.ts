import { Router, type Request, type Response } from "express";
import { z } from "zod";
import db from "../lib/db";
import { isBuyCenter, loadBookConfig } from "../lib/bookConfig";
import { setCarDate } from "../lib/carDates";
import { ensureCrmFeedTables } from "../lib/schema";
import { requirePermission } from "../middleware/requireAuth";

// Seller Payments (Accounts Payable): cars bought that the book has no "date we paid for the car" for, oldest first, and the
// ones paid in the last 30 days. Setting the date here is the same as on the car's Edit page (a hand edit, in the
// car's history and the Activity log); for a Buy Center car it is what lets the buyer's commission go on a pay run.
// A car the lender (CFAS) funded is marked: the lender paid for it. A car whose buyer recorded in the CRM that they
// paid the seller on the spot (company card, check, wire…) shows that day, how and who, to confirm with one click (Settings > Book Rules
// can let the CRM set the date itself).
const router = Router();

router.get("/", async (_req, res) => {
  try {
    const cfg = await loadBookConfig();
    // a book that never had the lender's file has no cfas_funded table
    const hasCfas = !!(await db.raw("select to_regclass('cfas_funded') as t")).rows[0]?.t;
    const cfasSql = hasCfas
      ? `exists (select 1 from cfas_funded f where upper(trim(f.vin)) = regexp_replace(upper(trim(v.vin)), '(BB[2-9]{0,1})+$', '')
           or (v.stock_number is not null and f.stock_number = v.stock_number))`
      : "false";
    await ensureCrmFeedTables();
    // the CRM's "Paid the seller now": from the CRM's copy of the same car (the base VIN, a buyback's BB taken off)
    const crmPaid = (col: string) =>
      `(select ${col} from crm_vehicle cv where cv.base_vin = regexp_replace(upper(trim(v.vin)), '(BB[2-9]{0,1})+$', '')
         and cv.seller_paid_at is not null order by cv.purchase_date desc nulls last limit 1)`;
    const waiting = await db("vehicle as v")
      .whereNull("v.paid_for_at")
      .whereNotNull("v.purchase_date")
      .orderBy("v.purchase_date", "asc")
      .select(
        "v.id", "v.vin", "v.stock_number", "v.channel", "v.from_raw", "v.purchase_price", "v.location",
        db.raw("to_char(v.purchase_date, 'YYYY-MM-DD') as purchase_date"),
        db.raw("(current_date - v.purchase_date)::int as days_waiting"),
        db.raw(`${cfasSql} as cfas_funded`),
        db.raw(`${crmPaid("to_char(cv.seller_paid_at, 'YYYY-MM-DD')")} as crm_paid_at`),
        db.raw(`${crmPaid("cv.seller_paid_by")} as crm_paid_by`),
        db.raw(`${crmPaid("cv.seller_paid_method")} as crm_paid_method`),
      );
    // paid in the last 30 days, with who set the date (the car's history)
    const recent = await db("vehicle as v")
      .whereNotNull("v.paid_for_at")
      .where("v.paid_for_at", ">=", db.raw("current_date - 30"))
      .orderBy("v.paid_for_at", "desc")
      .limit(5000)
      .select(
        "v.id", "v.vin", "v.stock_number", "v.channel", "v.from_raw", "v.purchase_price",
        db.raw("to_char(v.purchase_date, 'YYYY-MM-DD') as purchase_date"),
        db.raw("to_char(v.paid_for_at, 'YYYY-MM-DD') as paid_for_at"),
        db.raw(
          `(select c.changed_by from vehicle_change c where c.vehicle_id = v.id and c.field = 'paid_for_at'
             order by c.changed_at desc limit 1) as set_by`,
        ),
        // a date a person typed can be changed without saying why; one from an app or the sheet can't
        db.raw(
          `not exists (select 1 from vehicle_field_source s where s.vehicle_id = v.id and s.field = 'paid_for_at'
             and s.source in ('hand', 'override')) as came_in`,
        ),
      )
      .catch(() => []);
    const bc = (c: { channel: string | null }) => isBuyCenter(cfg, c.channel);
    return res.json({
      success: true,
      data: {
        waiting: waiting.map((c: { channel: string | null }) => ({ ...c, buy_center: bc(c) })),
        recent: recent.map((c: { channel: string | null }) => ({ ...c, buy_center: bc(c) })),
      },
    });
  } catch (error) {
    console.error("Failed to load Seller Payments", error);
    return res.status(500).json({ success: false, message: "Failed to load the cars to pay" });
  }
});

// Set (or clear) the date we paid for the car. Changing or clearing a date that came from an app or the sheet needs a
// reason, the same as on the car's Edit page (lib/carDates.ts).
async function save(req: Request, res: Response, ids: string[]) {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
  const date = req.body?.date === null ? null : String(req.body?.date ?? "").trim();
  try {
    const result = await setCarDate(req, "paid_for_at", ids, date, { reason, mayChangeAuto: true });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message, needsReason: result.needsReason ? ["paid_for_at"] : undefined });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to set the date we paid for the car", error);
    return res.status(500).json({ success: false, message: "Failed to save the date. Nothing was changed." });
  }
}

const idsSchema = z.array(z.string().uuid()).min(1, "Tick at least one car").max(500, "That is more than 500 cars at once");
// POST /many { ids, date, reason? }: the same date on several cars, all of them or none
router.post("/many", requirePermission("vehicles.paid_for"), (req, res) => {
  const ids = idsSchema.safeParse(req.body?.ids);
  if (!ids.success) return res.status(400).json({ success: false, message: ids.error.issues[0]?.message || "Tick at least one car" });
  return save(req, res, [...new Set(ids.data)]);
});
// POST /:id { date: "YYYY-MM-DD" | null, reason? }
router.post("/:id", requirePermission("vehicles.paid_for"), (req, res) =>
  z.string().uuid().safeParse(req.params.id).success ? save(req, res, [req.params.id as string]) : res.status(404).json({ success: false, message: "Vehicle not found" }),
);

export default router;
