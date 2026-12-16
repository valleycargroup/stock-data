import { Router, type Request, type Response, type NextFunction } from "express";
import db from "../lib/db";
import { findCarForEntry } from "../lib/buyCenter";
import { ProposalError, listProposals, mcpKeyStatus, propose, withdrawProposal } from "../lib/proposals";

// /api/integrations/mcp: the Vehicle Buyers MCP (claude.ai) reaching Stock Data with its own key, no user session
// (lib/proposals.ts). It may look a car up and PROPOSE changes; it never changes the book itself. The MCP signs its
// users in by email, and sends that email (x-mcp-user-email) so each proposal says who asked.
const router = Router();

function keyed(req: Request, res: Response, next: NextFunction) {
  const key = mcpKeyStatus(req.header("x-stock-data-api-key"));
  if (key === "not-configured") return res.status(503).json({ success: false, message: "Proposed changes are not set up on this server" });
  if (key !== "ok") return res.status(401).json({ success: false, message: "Unauthorized" });
  const email = String(req.header("x-mcp-user-email") || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) return res.status(400).json({ success: false, message: "Send the signed-in person's email in x-mcp-user-email" });
  (req as Request & { mcpEmail?: string }).mcpEmail = email;
  return next();
}
router.use(keyed);
const emailOf = (req: Request) => (req as Request & { mcpEmail?: string }).mcpEmail as string;
const fail = (res: Response, e: unknown, what: string) => {
  if (e instanceof ProposalError) return res.status(400).json({ success: false, message: e.message });
  console.error(`[mcp] ${what}`, e);
  return res.status(500).json({ success: false, message: `Failed to ${what}` });
};

// A car by VIN, stock number or last six: what the book has now and its Buy Center lines
router.get("/cars", async (req, res) => {
  try {
    const found = await findCarForEntry(String(req.query.q || ""));
    const cars = await Promise.all(
      found.map(async (c) => {
        const v = await db("vehicle")
          .where({ id: c.id })
          .first(
            "vin",
            "stock_number",
            "location",
            "channel",
            "from_raw",
            "purchase_price",
            "pack_amount",
            "sale_price",
            "title_status",
            "auction_fee",
            db.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
            db.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"),
            db.raw("to_char(paid_for_at, 'YYYY-MM-DD') as paid_for_at"),
            db.raw("to_char(funded_at, 'YYYY-MM-DD') as funded_at"),
          );
        return { ...v, crm_people: c.crm_people, buy_center_lines: c.existing_lines };
      }),
    );
    return res.json({ success: true, data: cars });
  } catch (e) {
    return fail(res, e, "find the car");
  }
});

// Propose a change: { car, kind: "car" | "bc_commission", changes, reason?, name? }. Kept as pending; nothing changes.
router.post("/proposals", async (req, res) => {
  try {
    const b = req.body ?? {};
    const r = await propose({ car: String(b.car || ""), kind: String(b.kind || ""), changes: b.changes, reason: b.reason ?? null, email: emailOf(req), name: b.name ?? null });
    return res.json({ success: true, data: { id: r.proposal.id, status: r.proposal.status, preview: r.preview } });
  } catch (e) {
    return fail(res, e, "save the proposed change");
  }
});

// The signed-in person's own proposals and what happened to them
router.get("/proposals", async (req, res) => {
  try {
    const rows = await listProposals({ email: emailOf(req), status: req.query.status ? String(req.query.status) : undefined, limit: 100 });
    return res.json({
      success: true,
      data: rows.map((r: any) => ({
        id: r.id,
        kind: r.kind,
        vin: r.vin,
        stock_number: r.stock_number,
        changes: r.payload,
        reason: r.reason,
        status: r.status,
        proposed_at: r.created_at,
        decided_at: r.decided_at,
        decision_note: r.decision_note,
        applied: r.applied,
      })),
    });
  } catch (e) {
    return fail(res, e, "list proposed changes");
  }
});

router.post("/proposals/:id/withdraw", async (req, res) => {
  try {
    await withdrawProposal(req.params.id, emailOf(req));
    return res.json({ success: true });
  } catch (e) {
    return fail(res, e, "withdraw the proposed change");
  }
});

export default router;
