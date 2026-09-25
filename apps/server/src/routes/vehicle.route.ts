import { Router } from "express";
import db from "../lib/db";
import {
  vehicleCreateSchema,
  vehicleListQuerySchema,
  vehicleUpdateSchema,
} from "../schemas/vehicle.schema";

const router = Router();

const UNIQUE_VIOLATION = "23505";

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

router.post("/", async (req, res) => {
  const parsed = vehicleCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.message });
  }

  try {
    const [vehicle] = await db("vehicle").insert(parsed.data).returning("*");
    return res.status(201).json({ success: true, data: vehicle });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return res.status(409).json({ success: false, message: "A vehicle with this VIN already exists" });
    }
    console.error("Failed to create vehicle", error);
    return res.status(500).json({ success: false, message: "Failed to create vehicle" });
  }
});

router.put("/:id", async (req, res) => {
  const parsed = vehicleUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.message });
  }

  try {
    const [vehicle] = await db("vehicle")
      .where({ id: req.params.id })
      .update({ ...parsed.data, updated_at: db.fn.now() })
      .returning("*");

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
