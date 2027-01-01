import type { Knex } from "knex";
import db from "./db";
import { ensureVehicleChangeTables } from "./schema";
import { ensureCostSetAsideTable } from "./fleetCommandCosts";
import type { CostArea } from "./costReports";
import type { ReportLine } from "./importReport";
import { typedSentence } from "./typedBefore";

// The check number and paid date of a recon or transport line, typed in Stock Data (Recon / Transport > Sheet view).
//
// A cost sheet upload is the whole sheet: it clears that sheet's lines and loads them again, with new ids
// (lib/ingestCostLines.ts). So what a person typed on a sheet's line is kept here, apart from the line, under what makes
// the line that line (car, kind, description, amount, vendor, invoice, date), and the upload lays it back on. A typed
// value wins over the sheet's; the upload's report says where the two differ. If the sheet's line itself was changed, the
// typed payment goes to the car's one other line of the same kind and amount; if there isn't exactly one, it is kept
// here and reported, never guessed.
//
// Fleet Command's lines ("fc:") can be typed on too (2027-01-01: accounts payable enters payments in one place, Stock
// Data, and Fleet Command stays as it is). Each pull writes those lines again, so the typed payment is kept here under the
// line's own id and laid back on (lib/fleetCommandCosts.ts). If the sheet then takes over that car's costs, it moves to
// the sheet's line the same way. Nothing is sent to Fleet Command.
//
// A line added by hand ("hand:") is never touched by an upload or a pull, so it is simply changed.

export interface Payment {
  check_number?: string | null;
  paid_date?: string | null; // YYYY-MM-DD
}
const FIELDS = ["check_number", "paid_date"] as const;
const FIELD_WORDS = { check_number: "check number", paid_date: "paid date" } as const;
const KICKED = "[KICKED]";

let ensured: Promise<void> | null = null;
export function ensureCostPaymentTable(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await ensureCostSetAsideTable();
      await db.raw(`
        CREATE TABLE IF NOT EXISTS cost_line_payment (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          vehicle_id uuid NOT NULL REFERENCES vehicle(id) ON DELETE CASCADE,
          cost_type text NOT NULL,
          kicked boolean NOT NULL DEFAULT false,
          line_key text NOT NULL UNIQUE,
          amount numeric,
          typed jsonb NOT NULL,
          sheet_had jsonb NOT NULL DEFAULT '{}'::jsonb,
          typed_by text,
          typed_at timestamptz NOT NULL DEFAULT now()
        );
        -- who typed the payment, on the line itself, for the list (both tables: lines move between them)
        ALTER TABLE vehicle_cost_line ADD COLUMN IF NOT EXISTS payment_typed_by text;
        ALTER TABLE vehicle_cost_line_set_aside ADD COLUMN IF NOT EXISTS payment_typed_by text;
      `);
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

interface LineParts {
  vehicle_id: string;
  cost_type: string;
  description: string | null;
  amount: unknown;
  vendor: string | null;
  invoice_number: string | null;
  line_date: unknown;
}
const day = (v: unknown): string | null => {
  if (!v) return null;
  if (typeof v === "string") return v.slice(0, 10);
  const d = v as Date; // a date column comes back as local midnight
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
// a sheet's line is known by what it says (the key starts with "["), Fleet Command's by its own id
export const lineKey = (l: LineParts & { source_event_id?: string | null }) =>
  l.source_event_id ? l.source_event_id : JSON.stringify([l.vehicle_id, l.cost_type, l.description ?? "", l.amount === null ? null : Number(l.amount).toFixed(2), l.vendor ?? "", l.invoice_number ?? "", day(l.line_date)]);
const isKicked = (l: { description: string | null }) => (l.description ?? "").startsWith(KICKED);

interface Kept {
  id: string;
  vehicle_id: string;
  cost_type: string;
  line_key: string;
  amount: string | null;
  typed: Payment;
  sheet_had: Payment;
  typed_by: string | null;
  typed_at: Date;
}

// For one upload: lay the typed payments on its lines. Load it after the last upload's lines are cleared.
export async function typedPayments(costType: string, kicked: boolean) {
  await ensureCostPaymentTable();
  const everything: Kept[] = await db("cost_line_payment").where({ cost_type: costType, kicked });
  const rows = everything.filter((r) => !r.line_key.startsWith("fc:"));
  const onFleetCommand = everything.filter((r) => r.line_key.startsWith("fc:"));
  const byKey = new Map(rows.map((r) => [r.line_key, r]));
  const placed = new Set<string>();

  // the line as it should be written
  async function lay<T extends LineParts & { check_number: string | null; paid_date: string | null }>(line: T, where: { rowNumber: number | null; vin: string | null; stock: string | null }, report: ReportLine[]): Promise<T & { payment_typed_by: string | null }> {
    const k = byKey.get(lineKey(line));
    if (!k) return { ...line, payment_typed_by: null };
    placed.add(k.id);
    for (const f of FIELDS) {
      if (!(f in k.typed) || !line[f] || line[f] === k.typed[f]) continue;
      report.push({ ...where, kind: "kept", column: f === "check_number" ? "CHECK #" : "PAID DATE", sheetValue: line[f], bookValue: k.typed[f] ?? null, reason: `The ${FIELD_WORDS[f]} was typed in Stock Data${k.typed_by ? ` by ${k.typed_by}` : ""}, so Stock Data kept it.` });
    }
    await db("cost_line_payment").where({ id: k.id }).update({ sheet_had: JSON.stringify({ check_number: line.check_number, paid_date: line.paid_date }) });
    return { ...line, ...k.typed, payment_typed_by: k.typed_by };
  }

  // the typed payments whose line the sheet no longer has as it was
  // (sheetTookOver: the cars whose Fleet Command lines of this kind give way to this sheet's)
  async function finish(report: ReportLine[], sheetTookOver: Set<string>): Promise<void> {
    const left = [...rows.filter((r) => !placed.has(r.id)), ...onFleetCommand.filter((r) => sheetTookOver.has(r.vehicle_id))];
    if (!left.length) return;
    const taken = new Set(byKey.keys());
    for (const k of left) {
      const find = (table: string) =>
        db(table)
          .where({ vehicle_id: k.vehicle_id, cost_type: costType })
          .whereNull("source_event_id")
          .modify((q) => void (kicked && q.where("description", "like", `${KICKED}%`)));
      const all = [
        ...(await find("vehicle_cost_line")).map((l: LineParts & { id: string } & Payment) => ({ table: "vehicle_cost_line", l })),
        ...(await find("vehicle_cost_line_set_aside")).map((l: LineParts & { id: string } & Payment) => ({ table: "vehicle_cost_line_set_aside", l })),
      ];
      const same = all.filter(({ l }) => !taken.has(lineKey(l)) && Number(l.amount) === Number(k.amount));
      // two typed payments could claim the same line: then neither is sure
      const rivals = left.filter((o) => o.vehicle_id === k.vehicle_id && Number(o.amount) === Number(k.amount)).length;
      if (same.length === 1 && rivals === 1) {
        const { table, l } = same[0];
        // Fleet Command's line gives way to the sheet's: what the sheet already says about the payment stays
        if (k.line_key.startsWith("fc:") && l.paid_date) {
          await db("cost_line_payment").where({ id: k.id }).del();
          continue;
        }
        await db(table).where({ id: l.id }).update({ ...k.typed, payment_typed_by: k.typed_by });
        await db("cost_line_payment")
          .where({ id: k.id })
          .update({ line_key: lineKey(l), sheet_had: JSON.stringify({ check_number: l.check_number ?? null, paid_date: day(l.paid_date) }) });
        taken.add(lineKey(l));
        continue;
      }
      const car = await db("vehicle").where({ id: k.vehicle_id }).first("vin", "stock_number");
      report.push({
        kind: "kept",
        rowNumber: null,
        vin: car?.vin ?? null,
        stock: car?.stock_number ?? null,
        column: "CHECK #",
        sheetValue: null,
        bookValue: paymentText(k.typed),
        reason: `A payment typed in Stock Data${k.typed_by ? ` by ${k.typed_by}` : ""} on a ${Number(k.amount).toFixed(2)} line that this sheet no longer has as it was. It is kept but is not on any line: find the car in the Sheet view and type it on the right line.`,
      });
    }
  }
  return { lay, finish };
}

// For one Fleet Command pull: the payments typed on its lines, by line id
export async function typedOnFleetCommand(q: Knex | Knex.Transaction): Promise<Map<string, { typed: Payment; typed_by: string | null }>> {
  const rows: Kept[] = await q("cost_line_payment").where("line_key", "like", "fc:%");
  return new Map(rows.map((r) => [r.line_key, { typed: r.typed, typed_by: r.typed_by }]));
}
// what Fleet Command itself says now, so a value typed back to it is Fleet Command's again
export async function fleetCommandSays(q: Knex | Knex.Transaction, lineId: string, says: Payment): Promise<void> {
  await q("cost_line_payment").where({ line_key: lineId }).update({ sheet_had: JSON.stringify(says) });
}

const paymentText = (p: Payment) => [p.check_number ? `check ${p.check_number}` : null, p.paid_date ? `paid ${p.paid_date}` : null].filter(Boolean).join(", ") || "not paid";

export interface PaymentChange {
  vehicleId: string;
  vin: string;
  stock: string | null;
  text: string; // for the Change log
}
export type PaymentResult =
  | { ok: true; lines: { id: string; check_number: string | null; paid_date: string | null; typed_by: string | null }[]; changes: PaymentChange[] }
  | { ok: false; status: number; message: string; needsReason?: boolean };

const NAMES: Record<string, string> = { pdi: "Recon (PDI)", retail_pdi: "Retail PDI", transport_in: "Inbound transport", transport_out: "Outbound transport", other: "Kicked transport" };
const inArea = (area: CostArea, l: { cost_type: string; description: string | null }) =>
  area === "recon" ? ["pdi", "retail_pdi"].includes(l.cost_type) : ["transport_in", "transport_out"].includes(l.cost_type) || (l.cost_type === "other" && isKicked(l));

// Type a check number and / or paid date on one line or many (one check often pays several). All of them or none.
// A value left out of `set` is not touched; null clears it. Changing one that came from the sheet needs a reason (so does one someone else typed, or typed before today), and
// the same permission as anywhere else in Stock Data (mayChangeSheet).
export async function setPayments(area: CostArea, ids: string[], set: Payment, opts: { by: string | null; reason: string; mayChangeSheet: boolean }): Promise<PaymentResult> {
  await ensureCostPaymentTable();
  await ensureVehicleChangeTables();
  return db.transaction(async (trx: Knex.Transaction): Promise<PaymentResult> => {
    const lines = await trx("vehicle_cost_line").whereIn("id", ids).orderBy("id").forUpdate();
    if (lines.length !== ids.length) return { ok: false, status: 409, message: "The sheet was imported again since this list was opened. Refresh the page, then try again. Nothing was saved." };
    if (lines.some((l) => !inArea(area, l))) return { ok: false, status: 400, message: "That line is not on this page" };

    const byHand = (l: { source_event_id: string | null }) => String(l.source_event_id || "").startsWith("hand:");
    const keys = lines.filter((l) => !byHand(l)).map((l) => lineKey(l));
    const kept = new Map<string, Kept>((await trx("cost_line_payment").whereIn("line_key", keys)).map((k: Kept) => [k.line_key, k]));
    const work = lines.map((l) => {
      const now = { check_number: (l.check_number as string | null) ?? null, paid_date: day(l.paid_date) };
      const next = { ...now, ...set };
      const changed = FIELDS.filter((f) => now[f] !== next[f]);
      const k = byHand(l) ? undefined : kept.get(lineKey(l));
      // a value that is there and that nobody typed came from the sheet or Fleet Command
      const sheets = byHand(l) ? [] : changed.filter((f) => now[f] && !(k && f in k.typed));
      return { l, now, next, changed, k, sheets };
    });
    // what a person typed: who and when (a line added by hand: its last entry in the car's History)
    const typed: { by: string | null; at: Date | string | null; car: string }[] = [];
    for (const w of work) {
      const theirs = w.changed.some((f) => w.now[f] && !w.sheets.includes(f));
      if (!theirs) continue;
      const last = byHand(w.l)
        ? await trx("vehicle_change").where({ vehicle_id: w.l.vehicle_id, field: "cost_line", source: "hand" }).whereRaw("position(? in new_value) > 0", [Number(w.l.amount).toFixed(2)]).orderBy("changed_at", "desc").first("changed_by", "changed_at")
        : undefined;
      const by = byHand(w.l) ? { by: last?.changed_by ?? null, at: last?.changed_at ?? null } : { by: w.k!.typed_by, at: w.k!.typed_at };
      const car = await trx("vehicle").where({ id: w.l.vehicle_id }).first("vin", "stock_number");
      typed.push({ ...by, car: car?.stock_number || car?.vin || "a car" });
    }
    const fromSheet = work.filter((w) => w.sheets.length);
    const why: string[] = [];
    if (fromSheet.length) {
      const which = `${fromSheet.length === 1 ? "A line" : `${fromSheet.length} lines`} already ${fromSheet.length === 1 ? "has" : "have"} a check number or paid date from the sheet or Fleet Command`;
      if (!opts.mayChangeSheet) return { ok: false, status: 403, message: `${which}, and you can't change one that came in by itself. Nothing was saved.` };
      why.push(`${which}.`);
    }
    const theirs = await typedSentence(trx, typed, opts.by, "The payment");
    if (theirs) why.push(theirs);
    if (why.length && opts.reason.length < 3) return { ok: false, status: 400, message: `${why.join(" ")} Say why it is changing.`, needsReason: true };
    const noDate = work.find((w) => w.changed.includes("check_number") && w.next.check_number && !w.next.paid_date);
    if (noDate) return { ok: false, status: 400, message: "Pick the paid date too. Nothing was saved." };

    const cars = new Map((await trx("vehicle").whereIn("id", lines.map((l) => l.vehicle_id)).select("id", "vin", "stock_number")).map((c) => [c.id, c]));
    const changes: PaymentChange[] = [];
    for (const w of work) {
      if (!w.changed.length) continue;
      const { l } = w;
      await trx("vehicle_cost_line").where({ id: l.id }).update({ check_number: w.next.check_number, paid_date: w.next.paid_date, payment_typed_by: opts.by });
      if (!byHand(l)) {
        const had: Payment = w.k ? w.k.sheet_had : w.now;
        const typed: Payment = { ...(w.k?.typed ?? {}) };
        for (const f of w.changed) typed[f] = w.next[f];
        // typed back to what the sheet (or Fleet Command) says: it is theirs again
        for (const f of FIELDS) if (f in typed && (typed[f] ?? null) === (had[f] ?? null)) delete typed[f];
        if (!Object.keys(typed).length) {
          if (w.k) await trx("cost_line_payment").where({ id: w.k.id }).del();
          await trx("vehicle_cost_line").where({ id: l.id }).update({ payment_typed_by: null });
        } else {
          const row = { typed: JSON.stringify(typed), sheet_had: JSON.stringify(had), typed_by: opts.by, typed_at: trx.fn.now() };
          await trx("cost_line_payment")
            .insert({ ...row, vehicle_id: l.vehicle_id, cost_type: l.cost_type, kicked: isKicked(l), line_key: lineKey(l), amount: l.amount })
            .onConflict("line_key")
            .merge(Object.keys(row));
        }
      }
      const what = [`${NAMES[l.cost_type] ?? l.cost_type} ${Number(l.amount).toFixed(2)}`, l.vendor, (l.description ?? "").replace(KICKED, "").trim() || null].filter(Boolean).join(" · ");
      await trx("vehicle_change").insert({
        vehicle_id: l.vehicle_id, field: "cost_line", old_value: `${what} · ${paymentText(w.now)}`, new_value: `${what} · ${paymentText(w.next)}`, source: "hand", changed_by: opts.by, reason: opts.reason || null,
      });
      const car = cars.get(l.vehicle_id);
      changes.push({ vehicleId: l.vehicle_id, vin: car?.vin ?? "", stock: car?.stock_number ?? null, text: `${what}: ${paymentText(w.now)} → ${paymentText(w.next)}${opts.reason ? ` (reason: ${opts.reason})` : ""}` });
    }
    const after = await trx("vehicle_cost_line").whereIn("id", ids).select("id", "check_number", "paid_date", "payment_typed_by");
    return { ok: true, changes, lines: after.map((l) => ({ id: l.id, check_number: l.check_number, paid_date: day(l.paid_date), typed_by: l.payment_typed_by })) };
  });
}
