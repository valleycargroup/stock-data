import crypto from "crypto";
import { z } from "zod";
import db from "./db";
import { vehicleUpdateSchema, type VehicleUpdateInput } from "../schemas/vehicle.schema";
import { fieldLabel, valueText } from "./activityLog";
import { addBcEntry, findCarForEntry } from "./buyCenter";
import { editVehicle } from "./vehicleEdit";
import { foldName } from "./nameFold";

// Proposed changes (Michael 2026-12-15: "is there a way to allow Darren to make changes to Stock Data from the MCP
// and I finalize them later if needed"). Someone outside Stock Data (Darren, through the Vehicle Buyers MCP) asks for
// a change; it is kept here and changes NOTHING in the book until a person with "Review proposed changes" approves it
// (as sent, or edited first) or rejects it. Approval applies it through the same code as a hand edit (lib/vehicleEdit.ts,
// lib/buyCenter.ts addBcEntry), so the car's history and the change log show it like any other edit, naming who
// proposed it and who approved it.
//
// What can be proposed (first set):
//   car            - fields on the car page (dates, prices, channel, location, title status, paid for, funded ...)
//   bc_commission  - a Buy Center commission line (an unpaid line typed in for the person is updated, as on Buy Center)
//
// The MCP reaches it with its own key (MCP_TO_STOCKDATA_API_KEY): no key on the server = proposals are off.

export const PROPOSAL_KINDS = ["car", "bc_commission"] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

export const bcProposalSchema = z
  .object({
    person: z.string().trim().min(2).max(80),
    amount: z.coerce.number().refine((n) => Number.isFinite(n) && n !== 0 && Math.abs(n) < 100000, "Enter an amount other than zero"),
    paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    addAnother: z.boolean().optional(),
  })
  .strict();
const carProposalSchema = vehicleUpdateSchema.omit({ vin: true, pack_override: true }).strict();

let ready: Promise<void> | null = null;
export function ensureProposalTables(): Promise<void> {
  ready ??= (async () => {
    await db.raw(`
      CREATE TABLE IF NOT EXISTS change_proposal (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        kind text NOT NULL,
        vehicle_id uuid REFERENCES vehicle(id) ON DELETE CASCADE,
        payload jsonb NOT NULL,
        reason text,
        proposed_by_email text NOT NULL,
        proposed_by_name text,
        proposed_via text NOT NULL DEFAULT 'mcp',
        status text NOT NULL DEFAULT 'pending',
        applied jsonb,
        decided_by text,
        decided_at timestamptz,
        decision_note text,
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await db.raw("CREATE INDEX IF NOT EXISTS change_proposal_status_idx ON change_proposal (status, created_at)");
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

/** The MCP's key: "not-configured" when the server has none (proposals off). */
export function mcpKeyStatus(sent: unknown): "ok" | "wrong" | "not-configured" {
  const expected = (process.env.MCP_TO_STOCKDATA_API_KEY || "").trim();
  if (!expected) return "not-configured";
  if (typeof sent !== "string" || !sent.trim()) return "wrong";
  const a = crypto.createHash("sha256").update(sent.trim()).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b) ? "ok" : "wrong";
}

export class ProposalError extends Error {}

/** The one car a VIN, stock number or last six names; refuses none or several. */
export async function oneCar(query: string) {
  const found = await findCarForEntry(query);
  if (!found.length) throw new ProposalError(`No car in the book matches "${query}".`);
  if (found.length > 1) throw new ProposalError(`"${query}" matches ${found.length} cars (${found.map((c) => c.vin).join(", ")}); use the full VIN.`);
  return found[0];
}

const CAR_FIELDS = [
  "id",
  "vin",
  "stock_number",
  "location",
  "channel",
  "origin",
  "from_raw",
  "purchase_price",
  "pack_amount",
  "sale_price",
  "title_status",
  "auction_fee",
] as const;
async function carNow(vehicleId: string) {
  return db("vehicle")
    .where({ id: vehicleId })
    .first(
      ...CAR_FIELDS,
      db.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
      db.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"),
      db.raw("to_char(funded_at, 'YYYY-MM-DD') as funded_at"),
      db.raw("to_char(paid_for_at, 'YYYY-MM-DD') as paid_for_at"),
    );
}

export interface ProposalRow {
  id: string;
  kind: ProposalKind;
  vehicle_id: string | null;
  payload: Record<string, unknown>;
  reason: string | null;
  proposed_by_email: string;
  proposed_by_name: string | null;
  status: "pending" | "applying" | "approved" | "rejected" | "withdrawn";
  applied: Record<string, unknown> | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
}

/** What the proposal would change, beside what the car has now (for the review page and the MCP's answer). */
export async function proposalPreview(kind: ProposalKind, vehicleId: string, payload: Record<string, unknown>) {
  const car = await carNow(vehicleId);
  if (kind === "car") {
    return {
      car: { id: car?.id, vin: car?.vin, stock_number: car?.stock_number },
      fields: Object.entries(payload).map(([field, value]) => ({ field, label: fieldLabel(field), now: valueText(car?.[field]), proposed: valueText(value) })),
    };
  }
  const person = foldName(String(payload.person || ""));
  const lines = await db("vehicle_commission as c")
    .leftJoin("bc_commission_entry as e", "e.commission_id", "c.id")
    .where({ "c.vehicle_id": vehicleId, "c.commission_type": "bc_buyer" })
    .orderBy("c.created_at")
    .select("c.staff_id as person", "c.amount", "c.paid_at", "c.payment_id", "e.commission_id as typed");
  return {
    car: { id: car?.id, vin: car?.vin, stock_number: car?.stock_number },
    person,
    amount: Number(payload.amount),
    lines: lines.map((l: any) => ({ person: l.person, amount: Number(l.amount), paid: !!(l.paid_at || l.payment_id), typed: !!l.typed })),
    updates: !payload.addAnother && lines.some((l: any) => l.person === person && l.typed && !l.paid_at && !l.payment_id),
  };
}

/** Checks a proposal and keeps it as pending. Nothing in the book changes. */
export async function propose(input: { car: string; kind: string; changes: unknown; reason?: string | null; email: string; name?: string | null }) {
  await ensureProposalTables();
  if (!(PROPOSAL_KINDS as readonly string[]).includes(input.kind)) throw new ProposalError(`Unknown kind "${input.kind}": use ${PROPOSAL_KINDS.join(" or ")}.`);
  const kind = input.kind as ProposalKind;
  const car = await oneCar(input.car);
  const parsed = kind === "car" ? carProposalSchema.safeParse(input.changes) : bcProposalSchema.safeParse(input.changes);
  if (!parsed.success) throw new ProposalError(parsed.error.issues.map((i) => `${i.path.join(".") || "changes"}: ${i.message}`).join("; "));
  const payload = Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined));
  if (!Object.keys(payload).length) throw new ProposalError("Nothing to change.");
  if (kind === "bc_commission") payload.person = foldName(String(payload.person));
  const [row] = await db("change_proposal")
    .insert({
      kind,
      vehicle_id: car.id,
      payload: JSON.stringify(payload),
      reason: input.reason?.trim().slice(0, 1000) || null,
      proposed_by_email: input.email.trim().toLowerCase(),
      proposed_by_name: input.name?.trim() || null,
    })
    .returning("*");
  return { proposal: row as ProposalRow, preview: await proposalPreview(kind, car.id, payload) };
}

export async function listProposals(opts: { status?: string; email?: string; limit?: number } = {}) {
  await ensureProposalTables();
  let q = db("change_proposal as p").leftJoin("vehicle as v", "v.id", "p.vehicle_id").select("p.*", "v.vin", "v.stock_number");
  if (opts.status) q = q.where("p.status", opts.status);
  if (opts.email) q = q.where("p.proposed_by_email", opts.email.trim().toLowerCase());
  const rows = await q.orderBy("p.created_at", "desc").limit(opts.limit ?? 500);
  return Promise.all(
    rows.map(async (r: any) => ({
      ...r,
      preview: r.status === "pending" && r.vehicle_id ? await proposalPreview(r.kind, r.vehicle_id, r.payload) : null,
    })),
  );
}

export const pendingCount = async () => {
  await ensureProposalTables();
  const r = await db("change_proposal").where({ status: "pending" }).count({ n: "*" }).first();
  return Number(r?.n || 0);
};

/**
 * Approve (with the payload as sent, or as the reviewer edited it) or reject. Approval applies the change through
 * the same code as a hand edit. Returns what was applied, for the change log.
 */
export async function decideProposal(
  id: string,
  decision: { approve: boolean; payload?: Record<string, unknown> | null; note?: string | null },
  by: { name: string; email: string },
) {
  await ensureProposalTables();
  const p: ProposalRow | undefined = await db("change_proposal").where({ id }).first();
  if (!p) throw new ProposalError("No such proposed change.");
  if (p.status !== "pending") throw new ProposalError(`It was already ${p.status}.`);
  const note = decision.note?.trim().slice(0, 1000) || null;
  if (!decision.approve) {
    await db("change_proposal").where({ id, status: "pending" }).update({ status: "rejected", decided_by: by.email, decided_at: db.fn.now(), decision_note: note });
    return { proposal: p, applied: null };
  }
  if (!p.vehicle_id) throw new ProposalError("The car is no longer in the book.");
  // claim it first, so two people pressing Approve at once apply it only once
  const claimed = await db("change_proposal").where({ id, status: "pending" }).update({ status: "applying" });
  if (!claimed) throw new ProposalError("Someone else is deciding it right now; reload the page.");
  try {
    return await applyClaimed(p as ProposalRow & { vehicle_id: string }, id, decision, by, note);
  } catch (e) {
    await db("change_proposal").where({ id, status: "applying" }).update({ status: "pending" });
    throw e;
  }
}

async function applyClaimed(p: ProposalRow & { vehicle_id: string }, id: string, decision: { payload?: Record<string, unknown> | null }, by: { name: string; email: string }, note: string | null) {
  const proposer = p.proposed_by_name || p.proposed_by_email;
  let applied: Record<string, unknown>;
  if (p.kind === "car") {
    const parsed = carProposalSchema.safeParse(decision.payload ?? p.payload);
    if (!parsed.success) throw new ProposalError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    const edited = await editVehicle(p.vehicle_id, parsed.data as VehicleUpdateInput, by.email, { changeReason: [p.reason?.trim(), `proposed by ${proposer}`].filter(Boolean).join(" · ") });
    if (!edited) throw new ProposalError("The car is no longer in the book.");
    applied = { fields: parsed.data, changes: edited.changes.map((c) => ({ field: c.field, from: valueText(c.oldValue), to: valueText(c.newValue) })) };
  } else {
    const parsed = bcProposalSchema.safeParse(decision.payload ?? p.payload);
    if (!parsed.success) throw new ProposalError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    const d = parsed.data;
    const r = await addBcEntry(
      {
        vehicleId: p.vehicle_id,
        person: foldName(d.person),
        amount: d.amount,
        paidAt: d.paidAt || null,
        note: [d.note, `proposed by ${proposer}`].filter(Boolean).join(" · "),
        addAnother: d.addAnother,
      },
      { name: `${proposer} (approved by ${by.name})`, email: by.email },
    );
    applied = { line: { person: foldName(d.person), amount: d.amount, paidAt: d.paidAt || null }, commissionId: r.id, updatedFrom: r.updated?.from ?? null };
  }
  const edited = decision.payload ? JSON.stringify(decision.payload) !== JSON.stringify(p.payload) : false;
  await db("change_proposal")
    .where({ id, status: "applying" })
    .update({ status: "approved", applied: JSON.stringify({ ...applied, edited }), decided_by: by.email, decided_at: db.fn.now(), decision_note: note });
  return { proposal: p, applied: { ...applied, edited } };
}

/** The proposer takes back a proposal still pending (from the MCP). */
export async function withdrawProposal(id: string, email: string) {
  await ensureProposalTables();
  const n = await db("change_proposal").where({ id, status: "pending", proposed_by_email: email.trim().toLowerCase() }).update({ status: "withdrawn", decided_at: db.fn.now(), decided_by: email });
  if (!n) throw new ProposalError("No pending proposed change of yours with that id.");
}
