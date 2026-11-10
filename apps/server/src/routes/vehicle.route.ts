import { Router } from "express";
import db from "../lib/db";
import { baseVin } from "../lib/vin";
import { foldName } from "../lib/nameFold";
import { ensureVehicleChangeTables } from "../lib/schema";
import { recordChanges, sameValue, type Change } from "../lib/vehicleChanges";
import { requireRole } from "../middleware/requireAuth";
import {
  vehicleCreateSchema,
  vehicleListQuerySchema,
  vehicleUpdateSchema,
} from "../schemas/vehicle.schema";

const router = Router();

const UNIQUE_VIOLATION = "23505";

const WHOLESALE_COMMISSION_TYPES = ["wholesale_buyer", "wholesale_seller"];

// Universal single-vehicle lookup, ahead of the paginated list/detail so a
// wholesale_rep session can "look up any single vehicle by VIN/stock #"
// (per the 8 Sept handoff and VB-829) without going through the row-filtered
// GET /. Deliberately returns a narrow, non-financial field set - this is a
// lookup carve-out, not a second way to see someone else's numbers.
router.get("/lookup/:query", async (req, res) => {
  try {
    const q = req.params.query;
    const vehicle = await db("vehicle")
      .select("id", "vin", "stock_number", "location", "channel", "title_status")
      .where((builder) => {
        builder.whereILike("vin", `%${q}%`).orWhereILike("stock_number", `%${q}%`);
      })
      .first();

    if (!vehicle) {
      return res.status(404).json({ success: false, message: "Vehicle not found" });
    }

    return res.json({ success: true, data: vehicle });
  } catch (error) {
    console.error("Failed to look up vehicle", error);
    return res.status(500).json({ success: false, message: "Failed to look up vehicle" });
  }
});

// Wholesale reps see only vehicles they're attached to as buyer or seller -
// "scope server-side, never client-filtered" per the 8 Sept handoff. See
// VB-829. Every other role is unrestricted here for now.
//
// Folds in JS (via the same foldName() reps.route.ts and payroll.route.ts
// use), not in SQL, so a raw DB value like "TREVOR" correctly matches the
// canonical "TREVER OSTRANDER" staffId on the JWT - a plain SQL
// upper()/trim() comparison would miss every name-variant case, not just
// whitespace.
async function ownedVehicleIds(staffId: string): Promise<string[]> {
  const rows = await db("vehicle_commission")
    .select("vehicle_id", "staff_id")
    .whereIn("commission_type", WHOLESALE_COMMISSION_TYPES);
  return rows.filter((r) => foldName(r.staff_id) === staffId).map((r) => r.vehicle_id);
}

router.get("/", async (req, res) => {
  const parsed = vehicleListQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.message });
  }
  const { page, pageSize, search, location, channel, title_status } = parsed.data;

  try {
    const query = db("vehicle");
    if (search) {
      query.where((builder) => {
        builder.whereILike("vin", `%${search}%`).orWhereILike("stock_number", `%${search}%`);
      });
    }
    if (location) query.where({ location });
    if (channel) query.where({ channel });
    if (title_status) query.where({ title_status });
    if (req.user!.role === "wholesale_rep") {
      const ids = await ownedVehicleIds(req.user!.staffId ?? "");
      query.whereIn("id", ids);
    }

    const countQuery = query.clone().clearSelect().count<{ count: string }[]>({ count: "*" });

    const [rows, countResult] = await Promise.all([
      query
        .clone()
        .orderBy("created_at", "desc")
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      countQuery,
    ]);

    const total = Number(countResult[0]?.count ?? 0);

    return res.json({
      success: true,
      data: rows,
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  } catch (error) {
    console.error("Failed to list vehicles", error);
    return res.status(500).json({ success: false, message: "Failed to list vehicles" });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const vehicle = await db("vehicle").where({ id: req.params.id }).first();
    if (!vehicle) {
      return res.status(404).json({ success: false, message: "Vehicle not found" });
    }

    if (req.user!.role === "wholesale_rep") {
      const ids = await ownedVehicleIds(req.user!.staffId ?? "");
      // 404, not 403 - a wholesale_rep shouldn't be able to distinguish
      // "not yours" from "doesn't exist" by probing IDs.
      if (!ids.includes(vehicle.id)) {
        return res.status(404).json({ success: false, message: "Vehicle not found" });
      }
    }

    const [costLines, commissions] = await Promise.all([
      db("vehicle_cost_line").where({ vehicle_id: vehicle.id }).orderBy("line_date", "desc"),
      db("vehicle_commission").where({ vehicle_id: vehicle.id }).orderBy("created_at", "desc"),
    ]);

    return res.json({ success: true, data: { ...vehicle, costLines, commissions } });
  } catch (error) {
    console.error("Failed to load vehicle", error);
    return res.status(500).json({ success: false, message: "Failed to load vehicle" });
  }
});

// GET /:id/story - the whole car in one place (VB-811): what each app says about it (the last pull's
// copy from the CRM, Fleet Command and the Auction, matched on the base VIN so a buyback row sees the
// same car), the costs and commissions in the book, CFAS money, which source set each book field,
// and the change history. Full admin only: it shows other systems' data.
router.get("/:id/story", requireRole("full_admin"), async (req, res) => {
  try {
    const vehicle = await db("vehicle").where({ id: req.params.id }).first();
    if (!vehicle) return res.status(404).json({ success: false, message: "Vehicle not found" });
    const base = baseVin(vehicle.vin || "");
    const stock = (vehicle.stock_number || "").trim();
    const safe = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback); // a feed never pulled yet has no table
    await ensureVehicleChangeTables();
    const [crm, fleetCommand, auction, rows, costLines, commissions, changes, sources, cfasFunded, cfasSettled, d2d] = await Promise.all([
      safe(db("crm_vehicle").where({ base_vin: base }).orderBy("crm_updated_at", "desc").first(), undefined),
      safe(db("fleet_command_vehicle").where({ base_vin: base }).orderBy("fc_updated_at", "desc").first(), undefined),
      safe(db("auction_sale").where({ base_vin: base }).orderBy("po_created_at", "desc"), []),
      db("vehicle").whereRaw("regexp_replace(upper(trim(vin)), '(BB)+$', '') = ?", [base]).select("id", "vin", "stock_number", "purchase_date", "sale_date", "sale_price").orderBy("purchase_date", "asc"),
      db("vehicle_cost_line").where({ vehicle_id: vehicle.id }).orderBy("line_date", "desc"),
      db("vehicle_commission").where({ vehicle_id: vehicle.id }).orderBy("created_at", "desc"),
      db("vehicle_change").where({ vehicle_id: vehicle.id }).orderBy("changed_at", "desc").limit(200),
      safe(db("vehicle_field_source").where({ vehicle_id: vehicle.id }), []),
      safe(db("cfas_funded").where((q) => { q.whereRaw("upper(trim(vin)) = ?", [base]); if (stock) q.orWhere({ stock_number: stock }); }).orderBy("funded_date"), []),
      safe(db("cfas_settled").where((q) => { q.whereRaw("upper(trim(vin)) = ?", [base]); if (stock) q.orWhere({ stock_number: stock }); }).orderBy("paid_date"), []),
      safe(db("d2d_deal").whereRaw("upper(trim(vin)) = ?", [base]), []),
    ]);
    // links back into each app, when its web address is set (.env CRM_WEB_URL etc.)
    const web = (name: string) => (process.env[name] || "").trim().replace(/\/+$/, "");
    const links = {
      crm: crm?.crm_vehicle_id && web("CRM_WEB_URL") ? `${web("CRM_WEB_URL")}/purchasing/vehicles/detail/${crm.crm_vehicle_id}` : null,
      // Fleet Command opens a car with ?vehicle=db_<its id>
      fleetCommand: fleetCommand && web("FLEET_COMMAND_WEB_URL")
        ? fleetCommand.fc_id ? `${web("FLEET_COMMAND_WEB_URL")}/?vehicle=db_${fleetCommand.fc_id}` : web("FLEET_COMMAND_WEB_URL")
        : null,
      auction: auction[0]?.auction_vehicle_id && web("AUCTION_WEB_URL") ? `${web("AUCTION_WEB_URL")}/dashboard/vehicles/${auction[0].auction_vehicle_id}/edit` : null,
    };
    return res.json({
      success: true,
      data: { baseVin: base, rows, crm: crm || null, fleetCommand: fleetCommand || null, auction, costLines, commissions, changes, sources, cfasFunded, cfasSettled, d2d, links },
    });
  } catch (error) {
    console.error("Failed to build the vehicle story", error);
    return res.status(500).json({ success: false, message: "Failed to build the vehicle story" });
  }
});

// "They cannot edit anything. At all." - the 8 Sept handoff on wholesale
// buyer/seller. The mount-level gate in app.ts lets wholesale_rep reach this
// router for its scoped GETs; create/edit stay full_admin-only. See VB-830.
router.post("/", requireRole("full_admin"), async (req, res) => {
  const parsed = vehicleCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.message });
  }

  try {
    // created_by: who added it by hand (the CRM feed writes "crm feed", the sheet upload leaves it empty)
    const [vehicle] = await db("vehicle").insert({ ...parsed.data, created_by: req.user?.email ?? "hand" }).returning("*");
    return res.status(201).json({ success: true, data: vehicle });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return res.status(409).json({ success: false, message: "A vehicle with this VIN already exists" });
    }
    console.error("Failed to create vehicle", error);
    return res.status(500).json({ success: false, message: "Failed to create vehicle" });
  }
});

router.put("/:id", requireRole("full_admin"), async (req, res) => {
  const parsed = vehicleUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.message });
  }

  try {
    await ensureVehicleChangeTables();
    // A field edited here is the person's from now on: no feed overwrites it (lib/vehicleChanges.ts).
    const vehicle = await db.transaction(async (trx) => {
      const before = await trx("vehicle")
        .where({ id: req.params.id })
        .first("*", trx.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"), trx.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"));
      if (!before) return null;
      const [updated] = await trx("vehicle")
        .where({ id: req.params.id })
        .update({ ...parsed.data, updated_at: trx.fn.now() })
        .returning("*");
      const changes: Change[] = Object.entries(parsed.data)
        .filter(([field, value]) => value !== undefined && !sameValue(before[field], value))
        .map(([field, value]) => ({ vehicleId: before.id, field, oldValue: before[field], newValue: value, source: "hand", by: req.user?.email ?? null }));
      await recordChanges(trx, changes);
      return updated;
    });

    if (!vehicle) {
      return res.status(404).json({ success: false, message: "Vehicle not found" });
    }

    return res.json({ success: true, data: vehicle });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return res.status(409).json({ success: false, message: "A vehicle with this VIN already exists" });
    }
    console.error("Failed to update vehicle", error);
    return res.status(500).json({ success: false, message: "Failed to update vehicle" });
  }
});

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === UNIQUE_VIOLATION;
}

export default router;
