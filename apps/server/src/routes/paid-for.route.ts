import { Router } from "express";
import db from "../lib/db";
import { isBuyCenter, loadBookConfig } from "../lib/bookConfig";
import { recordChanges } from "../lib/vehicleChanges";
import { autoValuesChanged } from "../lib/vehicleEdit";
import { ensureCrmFeedTables, ensureVehicleChangeTables } from "../lib/schema";
import { carLabel, diffFields, noteChange } from "../lib/activityLog";
import { requirePermission } from "../middleware/requireAuth";

// Seller Payments (Accounts Payable): cars bought that the book has no "date we paid for the car" for, oldest first, and the
// ones paid in the last 30 days. Setting the date here is the same as on the car's Edit page (a hand edit, in the
// car's history and the Activity log); for a Buy Center car it is what lets the buyer's commission go on a pay run.
// A car the lender (CFAS) funded is marked: the lender paid for it. A car whose buyer recorded in the CRM that they
// paid the seller on the spot (company card, check, wire…) shows that day, how and who, to confirm with one click (Settings > Book Rules
// can let the CRM set the date itself).
const router = Router();

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);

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

// POST /:id { date: "YYYY-MM-DD" | null, reason? }: set (or clear) the date we paid for the car. Changing or clearing a
// date that came from an app or the sheet needs a reason, the same as on the car's Edit page
router.post("/:id", requirePermission("vehicles.paid_for"), async (req, res) => {
  const date = req.body?.date === null ? null : String(req.body?.date ?? "").trim();
  if (date !== null && !DAY.test(date)) return res.status(400).json({ success: false, message: "Pick the date the seller was paid" });
  if (date !== null && date > today()) return res.status(400).json({ success: false, message: "The date can't be in the future" });
  try {
    await ensureVehicleChangeTables();
    const car = await db("vehicle").where({ id: req.params.id }).first("id", "vin", "stock_number", db.raw("to_char(paid_for_at, 'YYYY-MM-DD') as paid_for_at"), db.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"));
    if (!car) return res.status(404).json({ success: false, message: "Vehicle not found" });
    if (date !== null && car.purchase_date && date < car.purchase_date) {
      return res.status(400).json({ success: false, message: `The car was bought on ${car.purchase_date}; the seller can't have been paid before that` });
    }
    if ((car.paid_for_at ?? null) === date) return res.json({ success: true });
    const by = req.user?.email ?? null;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    const auto = (await autoValuesChanged(car.id, { paid_for_at: date }))?.[0];
    if (auto && reason.length < 3) {
      return res.status(400).json({ success: false, message: `Say why: the date we paid came ${auto.from}`, needsReason: ["paid_for_at"] });
    }
    await db.transaction(async (trx) => {
      await trx("vehicle").where({ id: car.id }).update({ paid_for_at: date, updated_at: trx.fn.now() });
      await recordChanges(trx, [{ vehicleId: car.id, field: "paid_for_at", oldValue: car.paid_for_at ?? null, newValue: date, source: "hand", by, reason: reason || null }]);
    });
    noteChange(req, { recordType: "vehicle", recordId: car.id, recordLabel: carLabel(car), changes: diffFields({ paid_for_at: car.paid_for_at ?? null }, { paid_for_at: date }).map((c) => (reason ? { ...c, label: `${c.label} (reason: ${reason})` } : c)) });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to set the date we paid for the car", error);
    return res.status(500).json({ success: false, message: "Failed to save the date" });
  }
});

export default router;
