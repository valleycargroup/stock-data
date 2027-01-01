import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import db from "../lib/db";
import { businessToday } from "../lib/businessDay";
import {
  buildRun,
  buildSummary,
  closeRun,
  ensurePayrollRunTables,
  findPaidCar,
  isIsoDate,
  listPastRuns,
  pastRun,
  BUYBACKS_COLLECTED_THROUGH,
  type Lane,
  type Sweep,
} from "../lib/payrollRuns";
import { foldName } from "../lib/nameFold";
import { carLabel, diffFields, noteChange } from "../lib/activityLog";
import { can, requirePermission } from "../middleware/requireAuth";
import { setPayrollRunGrant } from "../lib/accessChanges";
import { loadUserAccess } from "../lib/access";
import multer from "multer";
import { buildPacket, ingestBcPaidCsv, ingestPayrollCsv } from "../lib/payroll/packet";
import { ingestChgCollectedCsv } from "../lib/payroll/chgCollected";
import { currentPeopleNames } from "../lib/people";
import { reportImport, type ReportLine } from "../lib/importReport";
import { commissionSheet, setCommissionPayments, stillOwed, type CommissionResult } from "../lib/payroll/commissionSheet";
import { payFields, reasonField, sheetPage } from "./costSheetRoutes";

const router = Router();

// Payroll (Darren's Payroll tab). Two halves:
//   /summary   earned / paid / due / waiting per person (payroll.view). Someone with "Only their own
//              payroll row" (payroll.own_row_only: the wholesale rep group) sees only their own row
//              ("no other reps", 8 Sept handoff; VB-829).
//   the pay run (everything else): building a run, bonuses, chargebacks, buyback suggestions,
//              payment details, closing it, runs already paid. Payroll is its own permission on
//              top of full admin (Darren, 8 Sept): "Open and close pay runs" (payroll.run), given in
//              Settings > Access. Rules and the pay calendar: lib/payrollRuns.ts.

const today = () => businessToday();
const who = (req: Request) => req.user?.email ?? "unknown";

// the totals, the pay run and the old payroll access list each have their own permission
const viewPayroll = requirePermission("payroll.view");
function requirePayrollAccess(req: Request, res: Response, next: NextFunction) {
  if (can(req, "payroll.view") && can(req, "payroll.run")) return next();
  if (!can(req, "payroll.view")) return res.status(403).json({ success: false, message: "Not permitted" });
  return res.status(403).json({ success: false, message: "Payroll needs its own access. Ask Tech Support to switch it on for you." });
}
const requireAccessManager = requirePermission("settings.access", "Only Tech Support can change payroll access");

const laneSchema = z.enum(["wholesale", "bc", "retail"]);
const sweepSchema = z.enum(["all", "period"]);

router.get("/summary", viewPayroll, async (req, res) => {
  try {
    let summary = await buildSummary();
    if (can(req, "payroll.own_row_only")) {
      summary = summary.filter((row) => row.staff_id === req.user!.staffId);
    }
    return res.json({ success: true, data: summary });
  } catch (error) {
    console.error("Failed to build payroll summary", error);
    return res.status(500).json({ success: false, message: "Failed to build payroll summary" });
  }
});

// Sheet view: every commission line with its payment (lib/payroll/commissionSheet.ts). Everyone's pay, so not for someone
// who sees only their own row.
function viewEveryone(req: Request, res: Response, next: NextFunction) {
  if (can(req, "payroll.own_row_only")) return res.status(403).json({ success: false, message: "Not permitted" });
  return next();
}
router.get("/sheet", viewPayroll, viewEveryone, async (req, res) => {
  const { f, limit, offset } = sheetPage(req);
  try {
    return res.json({ success: true, data: await commissionSheet(f, limit, offset) });
  } catch (error) {
    console.error("Failed to list the commission lines", error);
    return res.status(500).json({ success: false, message: "Failed to load the commission lines" });
  }
});

const paymentSchema = z
  .object({ ids: z.array(z.string().uuid()).min(1, "Tick at least one line").max(500, "That is more than 500 lines at once"), ...payFields, reason: reasonField })
  .refine((b) => b.check_number !== undefined || b.paid_date !== undefined, "Type a check number or pick a paid date");

async function commissionAnswer(req: Request, res: Response, run: () => Promise<CommissionResult>) {
  try {
    const result = await run();
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message, needsReason: result.needsReason, warning: result.warning });
    for (const c of result.changes) noteChange(req, { recordType: "vehicle", recordId: c.vehicleId, recordLabel: carLabel({ vin: c.vin, stock_number: c.stock }), summary: c.text });
    return res.json({ success: true, data: { lines: result.lines } });
  } catch (error) {
    console.error("Failed to save a commission payment", error);
    return res.status(500).json({ success: false, message: "Failed to save. Nothing was changed." });
  }
}

router.put("/sheet/payment", viewPayroll, viewEveryone, requirePermission("payroll.payments"), (req, res) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Check the payment" });
  const { ids, reason, check_number, paid_date } = parsed.data;
  const set = { ...(check_number !== undefined ? { check_number } : {}), ...(paid_date !== undefined ? { paid_date } : {}) };
  return commissionAnswer(req, res, () => setCommissionPayments([...new Set(ids)], set, { by: who(req), reason: reason ?? "", mayChangeSheet: can(req, "vehicles.change_auto_values") }));
});

// A line held because a payment was typed before the sheet changed it: it is still to be paid
router.post("/sheet/:id/still-owed", viewPayroll, viewEveryone, requirePermission("payroll.payments"), (req, res) => {
  const parsed = z.object({ id: z.string().uuid(), reason: reasonField }).safeParse({ id: req.params.id, reason: req.body?.reason });
  if (!parsed.success) return res.status(400).json({ success: false, message: "Check the reason" });
  return commissionAnswer(req, res, () => stillOwed(parsed.data.id, { by: who(req), reason: parsed.data.reason ?? "" }));
});

// Whether this person can open pay runs (the page asks before it shows them).
router.get("/access", viewPayroll, async (req, res) => {
  try {
    return res.json({ success: true, data: { can_run_payroll: can(req, "payroll.run"), role: req.user!.role } });
  } catch (error) {
    console.error("Failed to check payroll access", error);
    return res.status(500).json({ success: false, message: "Failed to check payroll access" });
  }
});

// The old Payroll access list (Settings > Access replaces it; kept for anything still calling it): full admins and
// Tech Support, and whether each has "Open and close pay runs". Needs Manage access.
router.get("/access/users", viewPayroll, requireAccessManager, async (_req, res) => {
  try {
    await ensurePayrollRunTables();
    const users = await db("app_user")
      .whereIn("role", ["full_admin", "tech_support"])
      .orderBy([{ column: "role" }, { column: "email" }])
      .select("id", "email", "full_name", "role", "active");
    const data = [];
    for (const u of users as { id: string; email: string; full_name: string | null; role: string; active: boolean }[]) {
      const access = await loadUserAccess(u.id);
      data.push({ ...u, payroll_access: u.role === "tech_support" ? true : access.permissions.has("payroll.run"), locked: u.role === "tech_support" });
    }
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Failed to list payroll access", error);
    return res.status(500).json({ success: false, message: "Failed to list payroll access" });
  }
});

// Turn "Open and close pay runs" on or off for a full admin (a grant, or clearing it, logged in the change log).
router.put("/access/users/:id", viewPayroll, requireAccessManager, async (req, res) => {
  const parsed = z.object({ payroll_access: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "payroll_access must be true or false" });
  try {
    await ensurePayrollRunTables();
    const user = await db("app_user").where({ id: req.params.id }).first("id", "role");
    if (!user) return res.status(404).json({ success: false, message: "User not found" });
    if (user.role !== "full_admin") {
      return res.status(400).json({ success: false, message: user.role === "tech_support" ? "Tech Support always has payroll access" : "Only a full admin can be given payroll access" });
    }
    await setPayrollRunGrant(user.id, parsed.data.payroll_access, req.user?.email ?? null, req.user!.sub);
    return res.json({ success: true, data: { id: user.id, payroll_access: parsed.data.payroll_access } });
  } catch (error) {
    console.error("Failed to change payroll access", error);
    return res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Failed to change payroll access" });
  }
});

// ------------------------------------------------------------------- the pay run
router.use(["/run", "/adjustments", "/buybacks", "/sheet-detail", "/runs", "/accounts"], requirePayrollAccess);

router.get("/run", async (req, res) => {
  const lane = laneSchema.safeParse(req.query.lane ?? "wholesale");
  const sweep = sweepSchema.safeParse(req.query.sweep ?? "all");
  const payDate = req.query.pay_date ? String(req.query.pay_date) : null;
  if (!lane.success || !sweep.success || (payDate && !isIsoDate(payDate))) {
    return res.status(400).json({ success: false, message: "lane, sweep or pay_date is not valid" });
  }
  try {
    const run = await buildRun(lane.data, payDate, sweep.data, today());
    return res.json({ success: true, data: { ...run, buybacks_collected_through: BUYBACKS_COLLECTED_THROUGH } });
  } catch (error) {
    console.error("Failed to build the pay run", error);
    return res.status(500).json({ success: false, message: "Failed to build the pay run" });
  }
});

router.get("/accounts", async (_req, res) => {
  try {
    await ensurePayrollRunTables();
    const rows = await db("bank_account").where({ active: true }).orderBy(["entity", "bank", "account_name"]).select("id", "entity", "bank", "account_name", "purpose", "last_four");
    return res.json({ success: true, data: rows });
  } catch (error) {
    console.error("Failed to list accounts", error);
    return res.status(500).json({ success: false, message: "Failed to list accounts" });
  }
});

const adjustmentSchema = z.object({
  lane: laneSchema,
  staff_id: z.string().trim().min(1),
  kind: z.enum(["bonus", "chargeback"]),
  amount: z.number().positive(),
  reason: z.string().trim().min(1, "A reason is required"),
  stock_or_vin: z.string().trim().optional(),
});

// Everyone current on People, for "Add a bonus for someone not on this run" (they need no car on the run and no login)
router.get("/adjustments/people", async (_req, res) => {
  try {
    return res.json({ success: true, data: await currentPeopleNames() });
  } catch (error) {
    console.error("Failed to load people", error);
    return res.status(500).json({ success: false, message: "Failed to load people" });
  }
});

// + Add bonus (reason required) / + Charge it back (refused if never paid on that car)
router.post("/adjustments", async (req, res) => {
  const parsed = adjustmentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.issues.map((i) => i.message).join("; ") || "Not valid" });
  }
  const a = parsed.data;
  const staff = foldName(a.staff_id);
  try {
    await ensurePayrollRunTables();
    let car: { vehicle_id: string; vin: string; stock_number: string | null } | null = null;
    if (a.kind === "chargeback") {
      const found = await findPaidCar(staff, a.stock_or_vin ?? "");
      if ("error" in found) return res.status(400).json({ success: false, message: found.error });
      car = found;
    }
    const [row] = await db("pay_adjustment")
      .insert({
        lane: a.lane,
        staff_id: staff,
        kind: a.kind,
        amount: a.kind === "bonus" ? a.amount : -a.amount,
        reason: a.reason,
        vehicle_id: car?.vehicle_id ?? null,
        vin: car?.vin ?? null,
        stock_number: car?.stock_number ?? null,
        created_by: who(req),
      })
      .returning("*");
    noteChange(req, {
      recordType: "pay_adjustment",
      recordId: row.id,
      recordLabel: [row.staff_id, row.kind, row.stock_number || row.vin].filter(Boolean).join(" · "),
      changes: diffFields(null, { staff_id: row.staff_id, lane: row.lane, kind: row.kind, amount: row.amount, reason: row.reason, vin: row.vin }),
    });
    return res.json({ success: true, data: row });
  } catch (error) {
    console.error("Failed to add the adjustment", error);
    return res.status(500).json({ success: false, message: "Failed to add the adjustment" });
  }
});

// Remove a bonus / chargeback that is still on the next run. Marked removed, never deleted.
router.delete("/adjustments/:id", async (req, res) => {
  try {
    await ensurePayrollRunTables();
    const line = await db("pay_adjustment").where({ id: req.params.id }).first();
    const n = await db("pay_adjustment").where({ id: req.params.id }).whereNull("pay_run_id").whereNull("removed_at").update({ removed_at: db.fn.now(), removed_by: who(req) });
    if (!n) return res.status(400).json({ success: false, message: "That line is already paid or removed" });
    // Activity > Change log: the line that was taken off
    noteChange(req, {
      recordType: "pay_adjustment",
      recordId: line.id,
      recordLabel: [line.staff_id, line.kind, line.stock_number || line.vin].filter(Boolean).join(" · "),
      changes: diffFields({ staff_id: line.staff_id, lane: line.lane, kind: line.kind, amount: line.amount, reason: line.reason, vin: line.vin }, null),
    });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to remove the adjustment", error);
    return res.status(500).json({ success: false, message: "Failed to remove the adjustment" });
  }
});

const buybackSchema = z.object({ lane: laneSchema, bb_vehicle_id: z.string().uuid(), staff_id: z.string().trim().min(1), reason: z.string().trim().optional() });

// Take a suggested $100 buyback chargeback onto the person's sheet.
router.post("/buybacks/apply", async (req, res) => {
  const parsed = buybackSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Not valid" });
  const b = parsed.data;
  try {
    const run = await buildRun(b.lane, null, "all", today());
    const s = run.buybacks.find((x) => x.bb_vehicle_id === b.bb_vehicle_id && x.staff_id === foldName(b.staff_id));
    if (!s) return res.status(404).json({ success: false, message: "That buyback chargeback is not suggested on this lane" });
    if (s.status !== "suggested" && s.status !== "collected") return res.status(400).json({ success: false, message: `That buyback is already ${s.status}` });
    const [row] = await db("pay_adjustment")
      .insert({ lane: b.lane, staff_id: s.staff_id, kind: "buyback", amount: s.amount, reason: s.reason, vehicle_id: s.bb_vehicle_id, vin: s.bb_vin, stock_number: s.bb_stock, bb_vehicle_id: s.bb_vehicle_id, created_by: who(req) })
      .returning("*");
    return res.json({ success: true, data: row });
  } catch (error) {
    console.error("Failed to apply the buyback chargeback", error);
    return res.status(500).json({ success: false, message: "Failed to apply the buyback chargeback" });
  }
});

router.post("/buybacks/waive", async (req, res) => {
  const parsed = buybackSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Not valid" });
  try {
    await ensurePayrollRunTables();
    const staff = foldName(parsed.data.staff_id);
    const existing = await db("pay_buyback_waive").where({ bb_vehicle_id: parsed.data.bb_vehicle_id, staff_id: staff }).whereNull("removed_at").first("id");
    if (existing) return res.json({ success: true, data: existing });
    const [row] = await db("pay_buyback_waive")
      .insert({ bb_vehicle_id: parsed.data.bb_vehicle_id, staff_id: staff, reason: parsed.data.reason || null, created_by: who(req) })
      .returning("*");
    return res.json({ success: true, data: row });
  } catch (error) {
    console.error("Failed to waive the buyback chargeback", error);
    return res.status(500).json({ success: false, message: "Failed to waive the buyback chargeback" });
  }
});

router.delete("/buybacks/waive/:id", async (req, res) => {
  try {
    await ensurePayrollRunTables();
    const n = await db("pay_buyback_waive").where({ id: req.params.id }).whereNull("removed_at").update({ removed_at: db.fn.now(), removed_by: who(req) });
    if (!n) return res.status(400).json({ success: false, message: "That waiver is already undone" });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to undo the waiver", error);
    return res.status(500).json({ success: false, message: "Failed to undo the waiver" });
  }
});

const detailSchema = z.object({
  lane: laneSchema,
  staff_id: z.string().trim().min(1),
  method: z.enum(["pay_velocity", "ach", "check"]).nullable(),
  reference: z.string().trim().max(200).nullable().optional(),
  paid_date: z.string().nullable().optional(),
  account_id: z.string().uuid().nullable().optional(),
  email: z.string().trim().max(300).nullable().optional(),
});

// How a person is paid on this lane: method, reference / check number, date, account, email.
router.put("/sheet-detail", async (req, res) => {
  const parsed = detailSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Payment details are not valid" });
  const d = parsed.data;
  if (d.paid_date && !isIsoDate(d.paid_date)) return res.status(400).json({ success: false, message: "The date is not valid" });
  try {
    await ensurePayrollRunTables();
    const row = {
      lane: d.lane,
      staff_id: foldName(d.staff_id),
      method: d.method,
      reference: d.reference || null,
      paid_date: d.paid_date || null,
      account_id: d.account_id || null,
      email: d.email || null,
      updated_by: who(req),
      updated_at: db.fn.now(),
    };
    await db("pay_sheet_detail").insert(row).onConflict(["lane", "staff_id"]).merge();
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to save payment details", error);
    return res.status(500).json({ success: false, message: "Failed to save payment details" });
  }
});

// Close the run: refuses while anything is missing; stamps paid_at and saves the run.
router.post("/run/close", async (req, res) => {
  const parsed = z
    .object({ lane: laneSchema, pay_date: z.string(), sweep: sweepSchema, expected_total: z.number() })
    .safeParse(req.body);
  if (!parsed.success || !isIsoDate(parsed.data.pay_date)) return res.status(400).json({ success: false, message: "lane, pay_date, sweep and expected_total are required" });
  try {
    const result = await closeRun(parsed.data.lane as Lane, parsed.data.pay_date, parsed.data.sweep as Sweep, parsed.data.expected_total, who(req), today());
    if (!result.ok) return res.status(400).json({ success: false, message: result.message, problems: result.problems ?? [] });
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Failed to close the run", error);
    return res.status(500).json({ success: false, message: "Failed to close the run" });
  }
});

// ------------------------------------------------------------------- payroll package (2026-12-04)
// The payroll packet (the cheques as they went out) and its three sheets. Seeing the packet is part of the pay run
// (payroll.view + payroll.run); uploading a sheet needs "Upload the payroll sheets" as well. Each upload replaces
// that sheet's previous upload.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const SHEET_INGEST: Record<string, { sheet: string; ingest: (csv: string, opts: { by: string; fileName: string | null }) => Promise<unknown> }> = {
  payroll: { sheet: "PAYROLL", ingest: ingestPayrollCsv },
  "bc-paid": { sheet: "BC_PAID", ingest: ingestBcPaidCsv },
  "chg-collected": { sheet: "CHG_COLLECTED", ingest: ingestChgCollectedCsv },
};

router.get("/packet", requirePayrollAccess, async (_req, res) => {
  try {
    return res.json({ success: true, data: await buildPacket() });
  } catch (error) {
    console.error("Failed to build the payroll packet", error);
    return res.status(500).json({ success: false, message: "Failed to build the payroll packet" });
  }
});

// each upload keeps a report of what it did not take, and why (Import Reports, lib/importReport.ts)
router.post("/import/:sheet", requirePayrollAccess, requirePermission("payroll.upload"), upload.single("file"), async (req, res) => {
  const s = SHEET_INGEST[req.params.sheet];
  if (!s) return res.status(404).json({ success: false, message: "Unknown payroll sheet" });
  if (!req.file) return res.status(400).json({ success: false, message: `Choose the ${s.sheet} CSV file` });
  try {
    const { report, ...result } = (await s.ingest(req.file.buffer.toString("utf8"), { by: who(req), fileName: req.file.originalname || null })) as { report?: ReportLine[]; rawRows?: number; skipped?: number } & Record<string, unknown>;
    noteChange(req, { recordType: "payroll_sheet_upload", recordId: s.sheet, recordLabel: `${s.sheet} upload`, changes: diffFields(null, { sheet: s.sheet, file: req.file.originalname || "" }) });
    const rawRows = typeof result.rawRows === "number" ? result.rawRows : null;
    const processed = rawRows !== null ? rawRows - (typeof result.skipped === "number" ? result.skipped : 0) : null;
    const kept = await reportImport(req, { sheet: s.sheet, page: "Payroll", permission: "payroll.upload" }, rawRows, processed, report ?? []);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error(`Failed to import ${s.sheet}`, error);
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : `Failed to import ${s.sheet}` });
  }
});

// Runs already paid (the lookback list) and one of them in full.
router.get("/runs", async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 24, 1), 500);
  try {
    return res.json({ success: true, data: await listPastRuns(limit) });
  } catch (error) {
    console.error("Failed to list past runs", error);
    return res.status(500).json({ success: false, message: "Failed to list past runs" });
  }
});

router.get("/runs/:date", async (req, res) => {
  if (!isIsoDate(req.params.date)) return res.status(400).json({ success: false, message: "Date is not valid" });
  try {
    return res.json({ success: true, data: await pastRun(req.params.date) });
  } catch (error) {
    console.error("Failed to load the past run", error);
    return res.status(500).json({ success: false, message: "Failed to load the past run" });
  }
});

export default router;
