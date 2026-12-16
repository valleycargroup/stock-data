import { Router, type Request } from "express";
import db from "../lib/db";
import { carLabel, fieldLabel, noteChange } from "../lib/activityLog";
import { can } from "../middleware/requireAuth";
import { ProposalError, decideProposal, listProposals, pendingCount, type ProposalRow } from "../lib/proposals";

// Proposed changes (lib/proposals.ts): the review page. Mounted behind "Review proposed changes" (app.ts).
const router = Router();

const me = async (req: Request) => {
  const u = await db("app_user").where({ id: req.user!.sub }).first("full_name", "email");
  return { name: u?.full_name || u?.email || req.user!.email, email: u?.email || req.user!.email };
};

router.get("/", async (req, res) => {
  try {
    const status = String(req.query.status || "pending");
    const rows = await listProposals(status === "decided" ? { limit: 300 } : { status: "pending" });
    return res.json({ success: true, data: status === "decided" ? rows.filter((r: any) => r.status !== "pending") : rows });
  } catch (error) {
    console.error("Failed to list proposed changes", error);
    return res.status(500).json({ success: false, message: "Failed to load proposed changes" });
  }
});

router.get("/count", async (_req, res) => {
  try {
    return res.json({ success: true, data: { pending: await pendingCount() } });
  } catch {
    return res.json({ success: true, data: { pending: 0 } });
  }
});

// The approver needs the same permissions the change needs when typed in by hand
function mayApply(req: Request, kind: string, payload: Record<string, unknown>): string | null {
  if (kind === "bc_commission") return can(req, "buy_center.hand_entry") ? null : "Not permitted to type in Buy Center commission";
  if (!can(req, "vehicles.edit")) return "Not permitted to edit cars";
  if (payload.auction_fee !== undefined && !can(req, "vehicles.auction_fee")) return "Not permitted to change the auction fee paid";
  if (payload.paid_for_at !== undefined && !can(req, "vehicles.paid_for")) return "Not permitted to change the date we paid for the car";
  return null;
}

router.post("/:id/approve", async (req, res) => {
  try {
    const p: ProposalRow | undefined = await db("change_proposal").where({ id: req.params.id }).first();
    if (!p) return res.status(404).json({ success: false, message: "No such proposed change" });
    const payload = (req.body?.payload as Record<string, unknown> | undefined) ?? p.payload;
    const refused = mayApply(req, p.kind, payload);
    if (refused) return res.status(403).json({ success: false, message: refused });
    const r = await decideProposal(req.params.id, { approve: true, payload: req.body?.payload ?? null, note: req.body?.note ?? null }, await me(req));
    const v = await db("vehicle").where({ id: p.vehicle_id }).first("vin", "stock_number");
    const who = p.proposed_by_name || p.proposed_by_email;
    const a = r.applied as any;
    noteChange(req, {
      recordType: "vehicle",
      recordId: p.vehicle_id,
      recordLabel: carLabel(v),
      summary:
        p.kind === "car"
          ? `Approved a change proposed by ${who}${a.edited ? " (edited first)" : ""}`
          : `Approved a Buy Center commission proposed by ${who}: ${a.line.person} ${a.line.amount}${a.updatedFrom !== null ? ` (was ${a.updatedFrom})` : ""}${a.edited ? " (edited first)" : ""}`,
      changes: p.kind === "car" ? (a.changes as { field: string; from: string | null; to: string | null }[]).map((c) => ({ ...c, label: fieldLabel(c.field) })) : [],
    });
    return res.json({ success: true, data: r.applied });
  } catch (e) {
    if (e instanceof ProposalError) return res.status(400).json({ success: false, message: e.message });
    console.error("Failed to approve a proposed change", e);
    return res.status(500).json({ success: false, message: "Failed to approve" });
  }
});

router.post("/:id/reject", async (req, res) => {
  try {
    const p: ProposalRow | undefined = await db("change_proposal").where({ id: req.params.id }).first();
    if (!p) return res.status(404).json({ success: false, message: "No such proposed change" });
    await decideProposal(req.params.id, { approve: false, note: req.body?.note ?? null }, await me(req));
    const v = await db("vehicle").where({ id: p.vehicle_id }).first("vin", "stock_number");
    noteChange(req, { recordType: "vehicle", recordId: p.vehicle_id, recordLabel: carLabel(v), summary: `Rejected a change proposed by ${p.proposed_by_name || p.proposed_by_email}` });
    return res.json({ success: true });
  } catch (e) {
    if (e instanceof ProposalError) return res.status(400).json({ success: false, message: e.message });
    console.error("Failed to reject a proposed change", e);
    return res.status(500).json({ success: false, message: "Failed to reject" });
  }
});

export default router;
