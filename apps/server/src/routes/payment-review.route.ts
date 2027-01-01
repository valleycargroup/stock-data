import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { answerJob, confirmClear, paymentReview, settle, undoAnswers, type ReviewResult } from "../lib/paymentReview";
import { answerCosts, costsToCheck, undoCosts, type CostResult } from "../lib/costsToCheck";
import { fleetCommandPayments, sendPayments } from "../lib/fleetCommandPayments";
import { payFields, reasonField } from "./costSheetRoutes";
import { carLabel, noteChange } from "../lib/activityLog";
import { can, requirePermission } from "../middleware/requireAuth";

// Payment Review (lib/paymentReview.ts). Opening it and answering: payment_review.review. Clear matches: payment_review.fix.
const router = Router();
const ids = z.array(z.string().min(1).max(200)).min(1, "Tick at least one job").max(500, "That is more than 500 jobs at once").transform((v) => [...new Set(v)]);
const fix = requirePermission("payment_review.fix");

async function answer(req: Request, res: Response, work: () => Promise<ReviewResult | CostResult>) {
  try {
    const r = await work();
    if (!r.ok) return res.status(r.status).json({ success: false, message: r.message, needsReason: "needsReason" in r ? r.needsReason : undefined });
    for (const c of r.changes) noteChange(req, { recordType: "vehicle", recordId: c.vehicleId || null, recordLabel: carLabel({ vin: c.vin, stock_number: c.stock }), summary: c.text });
    return res.json({ success: true, data: { count: r.count } });
  } catch (error) {
    console.error("Payment Review failed to save", error);
    return res.status(500).json({ success: false, message: "Failed to save. Refresh the page to see what was kept." });
  }
}
const bad = (res: Response, e: z.ZodError) => res.status(400).json({ success: false, message: e.issues[0]?.message || "Check the answer" });
const who = (req: Request, reason?: string) => ({ by: req.user?.email ?? null, reason: reason ?? "", mayChangeSheet: can(req, "vehicles.change_auto_values") });
const paymentOf = (b: { check_number?: string | null; paid_date?: string | null }) =>
  b.check_number || b.paid_date ? { ...(b.check_number ? { check_number: b.check_number } : {}), ...(b.paid_date ? { paid_date: b.paid_date } : {}) } : null;

router.get("/", async (req, res) => {
  try {
    const all = { ...(await paymentReview()), costs: await costsToCheck() };
    return res.json({ success: true, data: can(req, "payment_review.fix") ? { ...all, fleet: await fleetCommandPayments(undefined, all.done) } : { ...all, clear: [], clearWaiting: all.clear.length } });
  } catch (error) {
    console.error("Failed to load Payment Review", error);
    return res.status(500).json({ success: false, message: "Failed to load the list" });
  }
});

router.post("/confirm", fix, (req, res) => {
  const p = z.object({ ids }).safeParse(req.body);
  return p.success ? answer(req, res, () => confirmClear(p.data.ids, false, req.user?.email ?? null)) : bad(res, p.error);
});
router.post("/send", fix, (req, res) => {
  const p = z.object({ ids }).safeParse(req.body);
  return p.success ? answer(req, res, () => confirmClear(p.data.ids, true, req.user?.email ?? null)) : bad(res, p.error);
});
router.post("/settle", (req, res) => {
  const p = z.object({ ids, ...payFields, reason: reasonField }).safeParse(req.body);
  return p.success ? answer(req, res, () => settle(p.data.ids, paymentOf(p.data), who(req, p.data.reason))) : bad(res, p.error);
});
router.post("/answer", (req, res) => {
  const p = z.object({ id: z.string().min(1).max(200), choice: z.enum(["line", "add", "nothing"]), lineId: z.string().uuid().optional(), note: z.string().trim().max(500).optional(), ...payFields, reason: reasonField }).safeParse(req.body);
  if (!p.success) return bad(res, p.error);
  const b = p.data;
  if (b.choice === "add" && !can(req, "vehicles.cost_lines")) return res.status(403).json({ success: false, message: "You can't add cost lines" });
  return answer(req, res, () => answerJob(b.id, { choice: b.choice, lineId: b.lineId, payment: paymentOf(b), note: b.note ?? "" }, who(req, b.reason)));
});
router.post("/undo", (req, res) => {
  const p = z.object({ ids }).safeParse(req.body);
  return p.success ? answer(req, res, () => undoAnswers(p.data.ids, req.user?.email ?? null, can(req, "payment_review.fix"))) : bad(res, p.error);
});

// Costs to check: only lines on that list can be answered
router.post("/costs/answer", (req, res) => {
  const p = z.object({ ids, answer: z.enum(["keep", "out"]) }).safeParse(req.body);
  return p.success ? answer(req, res, () => answerCosts(p.data.ids, p.data.answer, req.user?.email ?? null)) : bad(res, p.error);
});
router.post("/costs/undo", (req, res) => {
  const p = z.object({ ids }).safeParse(req.body);
  return p.success ? answer(req, res, () => undoCosts(p.data.ids, req.user?.email ?? null)) : bad(res, p.error);
});

// Send to Fleet Command: the only thing here that changes Fleet Command
router.post("/fleet", fix, async (req, res) => {
  const p = z.object({ ids, action: z.enum(["paid", "undo"]) }).safeParse(req.body);
  if (!p.success) return bad(res, p.error);
  try {
    const r = await sendPayments(p.data.ids, p.data.action, req.user?.email ?? null);
    if (!r.ok) return res.status(r.status).json({ success: false, message: r.message });
    for (const c of r.changes) noteChange(req, { recordType: "vehicle", recordId: c.vehicleId || null, recordLabel: carLabel({ vin: c.vin, stock_number: c.stock }), summary: c.text });
    return res.json({ success: true, data: { count: r.count, skipped: r.skipped } });
  } catch (error) {
    console.error("Sending payments to Fleet Command failed", error);
    return res.status(500).json({ success: false, message: "Something went wrong. Refresh the page to see what was sent." });
  }
});

export default router;
