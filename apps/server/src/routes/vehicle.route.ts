import { CAR_COST_TYPES } from "../lib/carCost";
import { Router } from "express";
import db from "../lib/db";
import { baseVin } from "../lib/vin";
import { foldName } from "../lib/nameFold";
import { ensureVehicleChangeTables } from "../lib/schema";
import { ensureRetailColumns } from "../lib/payroll/sheetTables";
import { loadBookLines, payStatus } from "../lib/payroll/bookLines";
import { addWsEntry, removeWsEntry, typedWsLineIds, commissionHow, type WsSide } from "../lib/wsEntry";
import { z } from "zod";
import { carLabel, diffFields, fieldLabel, noteChange, valueText } from "../lib/activityLog";
import { can, requirePermission } from "../middleware/requireAuth";
import { ensureBookExtras } from "../lib/bookExtras";
import { autoValuesChanged, editVehicle, fieldOwners } from "../lib/vehicleEdit";
import { ensureVehicleSheetColumns } from "../lib/schema";
import { saveSheetViewSettings, sheetViewSettings } from "../lib/sheetViewSettings";
import { stockDataView } from "../lib/stockDataView";
import { lookupInApps } from "../lib/appLookup";
import { carMoney } from "../lib/rulesBook";
import { activeMarkets, foldLocation, loadBookConfig, marketLocations } from "../lib/bookConfig";
import { randomUUID } from "crypto";
import { sheetGroup } from "../lib/fleetCommandCosts";
import {
  costLineSchema,
  type CostLineInput,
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
//
// Darren, 8 Sept: a rep can "look up any vehicle in the system - by last six of the VIN, stock number,
// or full VIN - and see what we are in it and whose it is", and it "must not become a query that can
// be walked". So the match is EXACT (full VIN, stock #, or exactly the last six), never a partial
// search, and the answer is that car only: what we are in it WITHOUT pack (pack never appears on a
// rep's numbers), and whose it is (buyer and seller). No sale price, gross or commission amounts.
router.get("/lookup/:query", requirePermission("vehicles.lookup_any"), async (req, res) => {
  try {
    const q = String(req.params.query || "").trim().toUpperCase().replace(/\s+/g, "");
    if (q.length < 5) return res.status(400).json({ success: false, message: "Enter a full VIN, a stock number, or the last six of the VIN" });
    const rows = await db("vehicle")
      .select("id", "vin", "stock_number", "location", "channel", "purchase_price", "purchase_date", "sale_date", "sold_to", "title_status")
      .where((b) => {
        b.whereRaw("upper(trim(vin)) = ?", [q]).orWhereRaw("upper(trim(stock_number)) = ?", [q]);
        if (/^[A-Z0-9]{6}$/.test(q)) b.orWhereRaw("right(regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', ''), 6) = ?", [q]);
      })
      .orderBy("purchase_date", "desc")
      .limit(5);
    if (!rows.length) return res.status(404).json({ success: false, message: "No car with that VIN, stock number or last six" });

    const ids = rows.map((r) => r.id);
    const baseVins = rows.map((r) => String(r.vin || "").toUpperCase().replace(/(BB[2-9]{0,1})+$/, ""));
    const [costs, people, crmRows, fcRows] = await Promise.all([
      db("vehicle_cost_line").whereIn("vehicle_id", ids).whereIn("cost_type", CAR_COST_TYPES).select("vehicle_id").sum("amount as total").groupBy("vehicle_id"),
      db("vehicle_commission").whereIn("vehicle_id", ids).whereIn("commission_type", WHOLESALE_COMMISSION_TYPES).select("vehicle_id", "commission_type", "staff_id"),
      db("crm_vehicle").whereIn("base_vin", baseVins).select("base_vin", "year", "make", "model").catch(() => []),
      // Darren 2026-12-16: a rep selling a teammate's car needs to see where it is and whether recon is done
      db("fleet_command_vehicle").whereIn("base_vin", baseVins).select("base_vin", "status", "on_ground", "ready_for_delivery", "outbound_delivered", "kicked", "location").catch(() => []),
    ]);
    const fcBy = new Map((fcRows as FcLookupRow[]).map((c) => [c.base_vin, c]));
    const costBy = new Map(costs.map((c) => [c.vehicle_id, Number(c.total) || 0]));
    const carBy = new Map((crmRows as { base_vin: string; year: string; make: string; model: string }[]).map((c) => [c.base_vin, [c.year, c.make, c.model].filter(Boolean).join(" ")]));
    const data = rows.map((r) => {
      const who = (type: string) => Array.from(new Set(people.filter((p) => p.vehicle_id === r.id && p.commission_type === type).map((p) => foldName(p.staff_id)))).join(", ") || null;
      return {
        vin: r.vin,
        stock_number: r.stock_number,
        car: carBy.get(String(r.vin || "").toUpperCase().replace(/(BB[2-9]{0,1})+$/, "")) || null,
        location: r.location,
        channel: r.channel,
        purchase_date: r.purchase_date,
        in_it: r.purchase_price === null ? null : Number(r.purchase_price) + (costBy.get(r.id) || 0),
        buyer: who("wholesale_buyer"),
        seller: who("wholesale_seller"),
        sold: !!r.sale_date,
        sold_to: r.sold_to,
        title_status: r.title_status,
        fleet_command: fleetCommandStatus(fcBy.get(String(r.vin || "").toUpperCase().replace(/(BB[2-9]{0,1})+$/, ""))),
        fleet_command_location: fcBy.get(String(r.vin || "").toUpperCase().replace(/(BB[2-9]{0,1})+$/, ""))?.location || null,
      };
    });
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Failed to look up vehicle", error);
    return res.status(500).json({ success: false, message: "Failed to look up vehicle" });
  }
});

interface FcLookupRow {
  base_vin: string;
  status: string | null;
  on_ground: boolean;
  ready_for_delivery: boolean;
  outbound_delivered: boolean;
  kicked: boolean;
  location: string | null;
}

// Where the car is in Fleet Command, in plain words, for the rep look-up
function fleetCommandStatus(fc: FcLookupRow | undefined): string {
  if (!fc) return "Not in Fleet Command";
  if (fc.outbound_delivered || fc.status === "delivered") return "Delivered to the buyer";
  if (fc.kicked) return "Kicked";
  if (!fc.on_ground) return "Not on the ground yet";
  if (fc.ready_for_delivery) return "On the ground, recon done: ready to ship";
  return "On the ground, recon not done yet";
}

// The values in the book for the Vehicles filters (picked from a list, not typed).
// GET /in-apps?vin=: Add Vehicle fills its blank boxes from what the CRM, the Auction and Fleet Command (in that
// order) already know about the VIN, from Stock Data's own copies of them (lib/appLookup.ts)
router.get("/in-apps", requirePermission("vehicles.add"), async (req, res) => {
  const vin = typeof req.query.vin === "string" ? req.query.vin.trim() : "";
  if (vin.length < 8) return res.status(400).json({ success: false, message: "Type the VIN first" });
  try {
    return res.json({ success: true, data: await lookupInApps(vin) });
  } catch (error) {
    console.error("Failed to look the VIN up in the apps", error);
    return res.status(500).json({ success: false, message: "Failed to look the VIN up in the apps" });
  }
});

// GET /sheet-view: every car in the STOCK DATA sheet's own columns (lib/stockDataView.ts), for accounting. It carries
// pack and everyone's commission, so never for someone limited to their own cars.
router.get("/sheet-view", requirePermission("vehicles.sheet_view"), async (req, res) => {
  if (can(req, "vehicles.own_only")) return res.status(403).json({ success: false, message: "Not permitted to open the Sheet view" });
  try {
    return res.json({ success: true, data: await stockDataView() });
  } catch (error) {
    console.error("Failed to build the Sheet view", error);
    return res.status(500).json({ success: false, message: "Failed to build the Sheet view" });
  }
});

// GET / PUT /sheet-view/settings: the signed-in person's own columns (lib/sheetViewSettings.ts)
const sheetViewSettingsSchema = z.object({ hidden: z.array(z.string().max(60)).max(300), pin: z.boolean() });
router.get("/sheet-view/settings", requirePermission("vehicles.sheet_view"), async (req, res) => {
  try {
    return res.json({ success: true, data: await sheetViewSettings(req.user!.sub) });
  } catch (error) {
    console.error("Failed to load the Sheet view settings", error);
    return res.status(500).json({ success: false, message: "Failed to load your columns" });
  }
});
router.put("/sheet-view/settings", requirePermission("vehicles.sheet_view"), async (req, res) => {
  const parsed = sheetViewSettingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Those columns can't be saved" });
  req.skipChangeLog = true; // how a page looks for one person, not a change to the book
  try {
    await saveSheetViewSettings(req.user!.sub, parsed.data);
    return res.json({ success: true, data: null });
  } catch (error) {
    console.error("Failed to save the Sheet view settings", error);
    return res.status(500).json({ success: false, message: "Failed to save your columns" });
  }
});

router.get("/filter-options", async (_req, res) => {
  try {
    const distinct = async (col: string) =>
      (await db("vehicle").whereNotNull(col).whereNot(col, "").distinct(col).orderBy(col)).map((r) => r[col] as string);
    const [rawLocations, channels, titleStatuses, cfg] = await Promise.all([distinct("location"), distinct("channel"), distinct("title_status"), loadBookConfig()]);
    // a market's other spellings are offered as the one market (Settings > Book setup)
    const locations = Array.from(new Set(rawLocations.map((l) => foldLocation(cfg, l))));
    // "Bought from" names already in the book, most used first: the pick list on the car form (a new name can still be typed)
    const fromNames = (
      await db("vehicle")
        .whereNotNull("from_raw")
        .whereRaw("trim(from_raw) <> ''")
        .groupByRaw("upper(trim(from_raw))")
        .select(db.raw("upper(trim(from_raw)) as name"), db.raw("count(*)::int as cars"))
        .orderBy([{ column: "cars", order: "desc" }, { column: "name" }])
        .limit(300)
    ).map((r: { name: string }) => r.name);
    return res.json({ success: true, data: { locations, channels, titleStatuses, fromNames } });
  } catch (error) {
    console.error("Failed to load filter options", error);
    return res.status(500).json({ success: false, message: "Failed to load filter options" });
  }
});

// Pack is a company charge and never appears on a rep's numbers (Darren, 8 Sept).
const withoutPack = <T extends Record<string, unknown>>(row: T) => {
  const { pack_amount: _p, pack_override: _o, ...rest } = row;
  return rest;
};

// Someone with "Only their own cars" (vehicles.own_only: the wholesale rep group) sees only vehicles they're attached to as buyer or seller -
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
      // Admins: Darren's Vehicle search also took the dealer (SOLD TO), make / model, the buyer, the seller and
      // FROM, with a 3-character minimum. Make and model aren't in the book, so they come from the CRM's and
      // Fleet Command's copy of the car (matched on the base VIN). People match any commission line on the car.
      const wide = search.length >= 3 && !can(req, "vehicles.own_only");
      const like = `%${search}%`;
      // a feed never pulled yet has no table; leave its make / model out rather than fail the list
      const reg = wide ? (await db.raw("select to_regclass('crm_vehicle') as crm, to_regclass('fleet_command_vehicle') as fc")).rows[0] : {};
      const carSources = [
        reg.crm ? "select base_vin from crm_vehicle where concat_ws(' ', year, make, model, trim) ilike :like" : null,
        reg.fc ? "select base_vin from fleet_command_vehicle where concat_ws(' ', year, make, model) ilike :like" : null,
      ].filter(Boolean);
      query.where((builder) => {
        builder.whereILike("vin", like).orWhereILike("stock_number", like);
        if (wide) {
          builder
            .orWhereILike("sold_to", like)
            .orWhereILike("auction_buyer", like)
            .orWhereILike("from_raw", like)
            .orWhereIn("id", db("vehicle_commission").whereILike("staff_id", like).select("vehicle_id"));
          if (carSources.length)
            builder.orWhereRaw(`regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') in (${carSources.join(" union ")})`, { like });
        }
      });
    }
    if (location) {
      // a market also finds the cars whose location is one of its other spellings
      const mk = activeMarkets(await loadBookConfig()).find((m) => m.name === location);
      const spellings = mk ? marketLocations(mk).slice(1) : [];
      if (spellings.length) query.where((w) => w.where({ location }).orWhereRaw("upper(trim(location)) = any(?)", [spellings]));
      else query.where({ location });
    }
    if (channel) query.where({ channel });
    if (title_status) query.where({ title_status });
    if (can(req, "vehicles.own_only")) {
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
      data: can(req, "vehicles.own_only") ? rows.map(withoutPack) : rows,
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  } catch (error) {
    console.error("Failed to list vehicles", error);
    return res.status(500).json({ success: false, message: "Failed to list vehicles" });
  }
});

// GET /:id/money - Darren's money waterfall for one car (gross → seller flat → split → buyer's half → Buy Center
// commission → what the company keeps), with what each rule says the flat and the buyer's half should be, and the
// lead / retail / buyback / kicked bands where the book has them. Full admin only: it carries every person's
// commission and the pack, which a rep never sees (Darren, 8 Sept).
router.get("/:id/money", requirePermission("vehicles.money"), async (req, res) => {
  try {
    const data = await carMoney(req.params.id);
    if (!data) return res.status(404).json({ success: false, message: "Vehicle not found" });
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Failed to build the car's money", error);
    return res.status(500).json({ success: false, message: "Failed to build the car's money" });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const vehicle = await db("vehicle").where({ id: req.params.id }).first();
    if (!vehicle) {
      return res.status(404).json({ success: false, message: "Vehicle not found" });
    }

    if (can(req, "vehicles.own_only")) {
      const ids = await ownedVehicleIds(req.user!.staffId ?? "");
      // 404, not 403 - a wholesale_rep shouldn't be able to distinguish
      // "not yours" from "doesn't exist" by probing IDs.
      if (!ids.includes(vehicle.id)) {
        return res.status(404).json({ success: false, message: "Vehicle not found" });
      }
    }

    await ensureVehicleChangeTables();
    const [costLines, rawCommissions, bookLines, typedWs, howOf, overrides] = await Promise.all([
      db("vehicle_cost_line").where({ vehicle_id: vehicle.id }).orderBy("line_date", "desc"),
      db("vehicle_commission").where({ vehicle_id: vehicle.id }).orderBy("created_at", "desc"),
      loadBookLines(vehicle.id),
      typedWsLineIds(vehicle.id),
      commissionHow(vehicle.id),
      // the fields overridden on this car (Edit shows them; nothing writes over them)
      db("vehicle_field_source").where({ vehicle_id: vehicle.id, source: "override" }).select("field", "set_by", "set_at", "reason"),
    ]);
    // where each field's value came from (Edit shows which ones need a reason to change)
    const { owners, typed: typedBy, added: addedBy } = await fieldOwners(vehicle, req.user?.email ?? null);
    // each line's standing with Payroll (paid / ready to pay / waiting on ...), by the pay run's own lanes and gates
    const statusOf = new Map(bookLines.map((l) => [l.id, payStatus(l)]));
    const commissions = rawCommissions.map((c: { id: string; staff_id: string }) => {
      const s = statusOf.get(c.id);
      return { ...c, pay_status: s?.status ?? null, pay_status_date: s?.date ?? null, pay_status_note: s?.note ?? null, typed_wholesale: typedWs.has(c.id), how: howOf ? howOf.get(c.id) ?? null : null };
    });

    if (can(req, "vehicles.own_only")) {
      // a rep sees their own commission on the car, not the other person's, and no pack
      const me = req.user!.staffId ?? "";
      const mine = commissions.filter((c) => foldName(c.staff_id) === me);
      return res.json({ success: true, data: { ...withoutPack(vehicle), costLines, commissions: mine } });
    }
    // everyone's commission on the car: only for someone who may see it elsewhere (payroll totals, a car's money) or types
    // it in here. Accounts Payable opens a car to pay for it, so they get the car without it.
    const seesCommissions =
      (can(req, "payroll.view") && !can(req, "payroll.own_row_only")) ||
      can(req, "vehicles.money") ||
      can(req, "vehicles.ws_hand_entry") ||
      can(req, "buy_center.hand_entry");
    if (!seesCommissions) return res.json({ success: true, data: { ...vehicle, costLines, commissions: [], commissionsHidden: true, overrides, owners, typedBy, addedBy } });
    return res.json({ success: true, data: { ...vehicle, costLines, commissions, overrides, owners, typedBy, addedBy } });
  } catch (error) {
    console.error("Failed to load vehicle", error);
    return res.status(500).json({ success: false, message: "Failed to load vehicle" });
  }
});

// Wholesale commission typed in by hand on the car's page (lib/wsEntry.ts): one line per side, never touched by the rule
const wsEntrySchema = z.object({
  side: z.enum(["seller", "buyer"]),
  person: z.string().trim().min(2).max(80),
  amount: z.coerce.number().refine((n) => Number.isFinite(n) && n !== 0 && Math.abs(n) < 100000, "Enter an amount other than zero"),
  note: z.string().trim().max(500).nullable().optional(),
});

router.post("/:id/wholesale-commission", requirePermission("vehicles.ws_hand_entry"), async (req, res) => {
  const parsed = wsEntrySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the entry" });
  try {
    const car = await db("vehicle").where({ id: req.params.id }).first("id", "vin", "stock_number");
    if (!car) return res.status(404).json({ success: false, message: "That car is not in the book" });
    const me = await db("app_user").where({ id: req.user!.sub }).first("full_name", "email");
    const side = parsed.data.side as WsSide;
    const { id, replaced } = await addWsEntry(
      { vehicleId: car.id, side, person: parsed.data.person, amount: parsed.data.amount, note: parsed.data.note || null },
      { name: me?.full_name || me?.email || req.user!.email, email: me?.email || req.user!.email },
    );
    const person = foldName(parsed.data.person);
    noteChange(req, {
      recordType: "vehicle",
      recordId: car.id,
      recordLabel: carLabel(car),
      summary: replaced
        ? `Wholesale ${side} commission typed in: ${person} ${parsed.data.amount} (was ${replaced.person} ${replaced.amount})`
        : `Wholesale ${side} commission typed in: ${person} ${parsed.data.amount}`,
      changes: diffFields(replaced ? { person: replaced.person, amount: replaced.amount } : null, { person, amount: parsed.data.amount, note: parsed.data.note || null }),
    });
    return res.json({ success: true, data: { id, replaced } });
  } catch (error) {
    console.error("Failed to type in a wholesale commission", error);
    return res.status(500).json({ success: false, message: "Failed to save the commission" });
  }
});

// Cost lines typed in on the car's page (2026-12-22, step 4: what the sheet's PDI / RETAIL PDI / IN / OUT / KICKED
// TRANS tabs hold). Each carries source_event_id "hand:<id>", so neither a cost sheet upload (it replaces only its own
// lines, which have none) nor Fleet Command's pull (only "fc:" lines) ever touches it. Only these lines can be changed
// or removed here; Fleet Command's and the uploads' stay as they came. Each add / change / remove is in the car's
// History (vehicle_change, field "cost_line") and the Change log.
const KIND_WORDS: Record<CostLineInput["kind"], string> = { pdi: "Recon (PDI)", retail_pdi: "Retail PDI", transport_in: "Inbound transport", transport_out: "Outbound transport", kicked: "Kicked transport" };
const KICKED = "[KICKED]";
const kindOf = (l: { cost_type: string; description: string | null }): CostLineInput["kind"] | null =>
  l.cost_type === "other" ? ((l.description || "").startsWith(KICKED) ? "kicked" : null) : (["pdi", "retail_pdi", "transport_in", "transport_out"].includes(l.cost_type) ? (l.cost_type as CostLineInput["kind"]) : null);
function costRow(d: CostLineInput) {
  const desc = d.description?.trim() || null;
  return {
    cost_type: d.kind === "kicked" ? "other" : d.kind,
    description: d.kind === "kicked" ? `${KICKED} ${desc || "transport"}` : desc,
    amount: d.amount,
    line_date: d.line_date || null,
    vendor: d.vendor?.trim() || null,
    invoice_number: d.invoice_number?.trim() || null,
    check_number: d.check_number?.trim() || null,
    paid_date: d.paid_date || null,
  };
}
function lineText(l: { cost_type: string; description: string | null; amount: unknown; vendor?: string | null; line_date?: unknown; invoice_number?: string | null }): string {
  const k = kindOf(l);
  const date = l.line_date instanceof Date ? l.line_date.toISOString().slice(0, 10) : l.line_date ? String(l.line_date).slice(0, 10) : null;
  const desc = (l.description || "").replace(KICKED, "").trim();
  return [`${k ? KIND_WORDS[k] : l.cost_type} ${Number(l.amount).toFixed(2)}`, l.vendor, desc && desc !== "transport" ? desc : null, l.invoice_number ? `inv ${l.invoice_number}` : null, date]
    .filter(Boolean)
    .join(" · ");
}
async function costLineHistory(vehicleId: string, by: string | null, oldText: string | null, newText: string | null) {
  await ensureVehicleChangeTables();
  await db("vehicle_change").insert({ vehicle_id: vehicleId, field: "cost_line", old_value: oldText, new_value: newText, source: "hand", changed_by: by, reason: null });
}
// Fleet Command already sends this car's costs of the same kind (the typed line still counts; the page says so)
async function fleetCommandHasKind(vehicleId: string, kind: CostLineInput["kind"]): Promise<boolean> {
  const fc: { cost_type: string; description: string | null }[] = await db("vehicle_cost_line").where({ vehicle_id: vehicleId }).where("source_event_id", "like", "fc:%").select("cost_type", "description");
  const want = sheetGroup(kind === "kicked" ? "other" : kind, kind === "kicked" ? KICKED : null);
  return fc.some((l) => sheetGroup(l.cost_type, l.description) === want);
}

router.post("/:id/cost-lines", requirePermission("vehicles.cost_lines"), async (req, res) => {
  const parsed = costLineSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the line" });
  try {
    const car = await db("vehicle").where({ id: req.params.id }).first("id", "vin", "stock_number");
    if (!car) return res.status(404).json({ success: false, message: "That car is not in the book" });
    const row = costRow(parsed.data);
    const [line] = await db("vehicle_cost_line")
      .insert({ ...row, vehicle_id: car.id, payment_id: null, source_event_id: `hand:${randomUUID()}` })
      .returning("*");
    await costLineHistory(car.id, req.user?.email ?? null, null, lineText(line));
    noteChange(req, { recordType: "vehicle", recordId: car.id, recordLabel: carLabel(car), summary: `Cost line added: ${lineText(line)}` });
    return res.json({ success: true, data: { line, fleetCommandHas: await fleetCommandHasKind(car.id, parsed.data.kind) } });
  } catch (error) {
    console.error("Failed to add a cost line", error);
    return res.status(500).json({ success: false, message: "Failed to add the line" });
  }
});

router.put("/:id/cost-lines/:lineId", requirePermission("vehicles.cost_lines"), async (req, res) => {
  const parsed = costLineSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the line" });
  try {
    const before = await db("vehicle_cost_line").where({ id: req.params.lineId, vehicle_id: req.params.id }).first();
    if (!before) return res.status(404).json({ success: false, message: "That line is not on this car" });
    if (!String(before.source_event_id || "").startsWith("hand:")) {
      return res.status(400).json({ success: false, message: "Only a line added by hand can be changed here. Fleet Command's lines change in Fleet Command; an upload's lines change with the next upload." });
    }
    const [line] = await db("vehicle_cost_line").where({ id: before.id }).update(costRow(parsed.data)).returning("*");
    const car = await db("vehicle").where({ id: req.params.id }).first("id", "vin", "stock_number");
    if (lineText(before) !== lineText(line)) await costLineHistory(before.vehicle_id, req.user?.email ?? null, lineText(before), lineText(line));
    noteChange(req, { recordType: "vehicle", recordId: req.params.id, recordLabel: car ? carLabel(car) : null, summary: `Cost line changed: ${lineText(before)} → ${lineText(line)}` });
    return res.json({ success: true, data: { line } });
  } catch (error) {
    console.error("Failed to change a cost line", error);
    return res.status(500).json({ success: false, message: "Failed to change the line" });
  }
});

router.delete("/:id/cost-lines/:lineId", requirePermission("vehicles.cost_lines"), async (req, res) => {
  try {
    const before = await db("vehicle_cost_line").where({ id: req.params.lineId, vehicle_id: req.params.id }).first();
    if (!before) return res.status(404).json({ success: false, message: "That line is not on this car" });
    if (!String(before.source_event_id || "").startsWith("hand:")) {
      return res.status(400).json({ success: false, message: "Only a line added by hand can be removed here." });
    }
    if (before.payment_id) return res.status(400).json({ success: false, message: "This line is on a payment, so it stays." });
    await db("vehicle_cost_line").where({ id: before.id }).del();
    const car = await db("vehicle").where({ id: req.params.id }).first("id", "vin", "stock_number");
    await costLineHistory(before.vehicle_id, req.user?.email ?? null, lineText(before), null);
    noteChange(req, { recordType: "vehicle", recordId: req.params.id, recordLabel: car ? carLabel(car) : null, summary: `Cost line removed: ${lineText(before)}` });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to remove a cost line", error);
    return res.status(500).json({ success: false, message: "Failed to remove the line" });
  }
});

router.delete("/:id/wholesale-commission/:lineId", requirePermission("vehicles.ws_hand_entry"), async (req, res) => {
  try {
    const line = await db("vehicle_commission as c")
      .join("vehicle as v", "v.id", "c.vehicle_id")
      .where({ "c.id": req.params.lineId, "c.vehicle_id": req.params.id })
      .first("c.staff_id as person", "c.amount", "c.commission_type", "v.id as vehicle_id", "v.vin", "v.stock_number");
    if (!line) return res.status(404).json({ success: false, message: "That line is not on this car" });
    const ok = await removeWsEntry(req.params.lineId);
    if (!ok) return res.status(400).json({ success: false, message: "Only a wholesale line typed in by hand, not yet paid, can be removed here" });
    noteChange(req, {
      recordType: "vehicle",
      recordId: line.vehicle_id,
      recordLabel: carLabel(line),
      summary: `Wholesale ${line.commission_type === "wholesale_seller" ? "seller" : "buyer"} commission removed: ${line.person} ${line.amount}`,
      changes: diffFields({ person: line.person, amount: line.amount }, null),
    });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to remove a wholesale commission", error);
    return res.status(500).json({ success: false, message: "Failed to remove the commission" });
  }
});

// GET /:id/story - the whole car in one place (VB-811): what each app says about it (the last pull's
// copy from the CRM, Fleet Command and the Auction, matched on the base VIN so a buyback row sees the
// same car), the costs and commissions in the book, CFAS money, which source set each book field,
// and the change history. Full admin only: it shows other systems' data.
router.get("/:id/story", requirePermission("vehicles.story"), async (req, res) => {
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
      db("vehicle").whereRaw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') = ?", [base]).select("id", "vin", "stock_number", "purchase_date", "sale_date", "sale_price").orderBy("purchase_date", "asc"),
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
router.post("/", requirePermission("vehicles.add"), async (req, res) => {
  const parsed = vehicleCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.message });
  }

  try {
    // created_by: who added it by hand (the CRM feed writes "crm feed", the sheet upload leaves it empty)
    const [vehicle] = await db("vehicle").insert({ ...parsed.data, created_by: req.user?.email ?? "hand" }).returning("*");
    noteChange(req, { recordType: "vehicle", recordId: vehicle.id, recordLabel: carLabel(vehicle), changes: diffFields(null, vehicle, Object.keys(parsed.data)) });
    return res.status(201).json({ success: true, data: vehicle });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return res.status(409).json({ success: false, message: "A vehicle with this VIN already exists" });
    }
    console.error("Failed to create vehicle", error);
    return res.status(500).json({ success: false, message: "Failed to create vehicle" });
  }
});

router.put("/:id", requirePermission("vehicles.edit"), async (req, res) => {
  const parsed = vehicleUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.message });
  }
  // the auction fee paid has its own permission (titles-dealers-reps package, 2026-12-04)
  if (parsed.data.auction_fee !== undefined && !can(req, "vehicles.auction_fee")) {
    return res.status(403).json({ success: false, message: "Not permitted to change the auction fee paid" });
  }
  // the date we paid the seller starts Buy Center pay, so it has its own permission
  if (parsed.data.paid_for_at !== undefined && !can(req, "vehicles.paid_for")) {
    return res.status(403).json({ success: false, message: "Not permitted to change the date we paid for the car" });
  }
  // an override needs its own permission and a reason (16 Dec review meeting)
  const overrideReason = typeof req.body?.override_reason === "string" ? req.body.override_reason.trim() : "";
  if (req.body?.override === true) {
    if (!can(req, "vehicles.override")) return res.status(403).json({ success: false, message: "Not permitted to override a value" });
    if (overrideReason.length < 3) return res.status(400).json({ success: false, message: "Say why it is an override" });
  }

  try {
    await ensureVehicleChangeTables();
    await ensureRetailColumns(); // payroll package (2026-12-04): funded_at
    await ensureBookExtras();
    await ensureVehicleSheetColumns();
    // a value that came in by itself (an app or the sheet) is changed only by the people given that, with a reason
    // (lib/vehicleEdit.ts autoValuesChanged). The date we paid for the car: the people who set it (Seller Payments) may
    // change it too, still with a reason.
    const auto = await autoValuesChanged(req.params.id, parsed.data as Record<string, unknown>, req.user?.email ?? null);
    if (auto === null) return res.status(404).json({ success: false, message: "Vehicle not found" });
    const changeReason = typeof req.body?.change_reason === "string" ? req.body.change_reason.trim() : "";
    if (auto.length && req.body?.override !== true) {
      const allowed = (a: { field: string; typed?: true }) => a.typed || can(req, "vehicles.change_auto_values") || (a.field === "paid_for_at" && can(req, "vehicles.paid_for"));
      const refused = auto.filter((a) => !allowed(a));
      if (refused.length) {
        return res.status(403).json({
          success: false,
          message: `Not permitted to change a value that came in by itself: ${refused.map((a) => `${fieldLabel(a.field)} (${a.from})`).join(", ")}`,
          fields: refused.map((a) => a.field),
        });
      }
      if (changeReason.length < 3) {
        return res.status(400).json({
          success: false,
          message: `Say why: ${[
            auto.some((a) => !a.typed) ? `${auto.filter((a) => !a.typed).map((a) => `${fieldLabel(a.field)} (${a.from})`).join(", ")} came in by itself` : null,
            ...auto.filter((a) => a.typed).map((a) => `${fieldLabel(a.field)} was ${a.from}`),
          ].filter(Boolean).join("; ")}`,
          needsReason: auto.map((a) => a.field),
        });
      }
    }
    // A field edited here is the person's from now on: no feed overwrites it (lib/vehicleEdit.ts).
    const edited = await editVehicle(req.params.id, parsed.data, req.user?.email ?? null, {
      overrideReason: req.body?.override === true ? overrideReason : null,
      changeReason: auto.length && req.body?.override !== true ? changeReason : null,
    });
    const vehicle = edited?.updated ?? null;
    if (edited) {
      // Activity > Change log: the same fields, before and after
      noteChange(req, {
        recordType: "vehicle",
        recordId: edited.updated.id,
        recordLabel: carLabel(edited.updated),
        changes: edited.changes.map((c) => ({ field: c.field, label: c.reason ? `${fieldLabel(c.field)} (${c.source === "override" ? "override" : "reason"}: ${c.reason})` : fieldLabel(c.field), from: valueText(c.oldValue), to: valueText(c.newValue) })),
      });
    }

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
