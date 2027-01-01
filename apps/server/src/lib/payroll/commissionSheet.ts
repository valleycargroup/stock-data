import type { Knex } from "knex";
import db from "../db";
import { ensureVehicleChangeTables } from "../schema";
import { ensureBcEntryTable } from "../buyCenter";
import { typedSentence } from "../typedBefore";
import { isPaid, loadBookLines, payStatus, type BookLine } from "./bookLines";
import { ensureCommissionPaymentTable, paymentText, type CommissionPayment, type KeptPayment } from "./commissionPayments";

// Payroll > Sheet view: every commission line, and typing its check number and paid date (kept through the uploads by
// commissionPayments.ts). Who is owed and how much is never changed here, and a line paid in a pay run closed in Stock Data
// is locked: that run is the record of it.

const ROLE: Record<string, string> = { wholesale_buyer: "Buyer", wholesale_seller: "Seller", bc_buyer: "Buy Center", booker: "Booker", d2d_rep: "D2D" };
const PAGE_MAX = 500;

export interface CommissionRow {
  id: string;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  vehicle: string | null;
  person: string;
  type: string;
  role: string;
  sale_date: string | null;
  amount: number;
  check_number: string | null;
  paid_date: string | null;
  status: "paid" | "ready" | "waiting" | "no_lane";
  note: string;
  locked: string | null; // why its payment can't be typed
  held: boolean; // a payment typed before the sheet changed the line
  typed_by: string | null;
}

const lockedWhy = (l: BookLine) => (l.run_date ? `Paid in the pay run of ${l.run_date}` : l.payment_id ? "Tied to a payment already made" : null);

function toRow(l: BookLine): CommissionRow {
  const s = payStatus(l);
  return {
    id: l.id, vehicle_id: l.vehicle_id, vin: l.vin, stock_number: l.stock_number, vehicle: l.vehicle ?? null, person: l.staff,
    type: l.commission_type, role: ROLE[l.commission_type] ?? l.commission_type, sale_date: l.sale_date ?? null, amount: l.amount,
    check_number: l.check_number ?? null, paid_date: l.paid_at ?? l.paid_here, status: s.status,
    note: s.status === "waiting" ? s.note.replace(/^waiting on/, "Waiting on") : s.status === "ready" ? "Ready to pay" : s.status === "no_lane" ? "Not sold yet" : "Paid",
    locked: lockedWhy(l), held: !!l.paid_before && !isPaid(l), typed_by: l.payment_typed_by ?? null,
  };
}

const SORTS: Record<string, (r: CommissionRow) => string | number | null> = {
  stock: (r) => r.stock_number || r.vin,
  person: (r) => r.person,
  role: (r) => r.role,
  sold: (r) => r.sale_date,
  amount: (r) => r.amount,
  status: (r) => r.note,
  check: (r) => r.check_number,
  paid: (r) => r.paid_date,
};
export interface SheetFilters {
  q?: string;
  person?: string;
  type?: string;
  paid?: string;
  month?: string;
  sort?: string;
  dir?: string;
}

// Sorts a list by one column, blanks last, ties by stock number
export function sortRows<T>(rows: T[], get: ((r: T) => string | number | null) | undefined, dir: 1 | -1): T[] {
  if (!get) return rows;
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    const noX = x === null || x === "";
    const noY = y === null || y === "";
    if (noX || noY) return Number(noX) - Number(noY);
    return dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true }));
  });
}

export async function commissionSheet(f: SheetFilters, limit: number, offset: number) {
  const all = (await loadBookLines()).map(toRow);
  const people = new Map<string, number>();
  for (const r of all) people.set(r.person, (people.get(r.person) ?? 0) + 1);
  const q = (f.q ?? "").trim().toUpperCase();
  const rows = all.filter(
    (r) =>
      (!f.person || r.person === f.person) &&
      (!f.type || r.type === f.type) &&
      (!f.month || (r.sale_date ?? "").startsWith(f.month)) &&
      (!f.paid ||
        (f.paid === "yes" ? r.status === "paid" : f.paid === "ready" ? r.status === "ready" : f.paid === "waiting" ? r.status === "waiting" || r.status === "no_lane" : f.paid === "held" ? r.held : r.status !== "paid")) &&
      (!q || [r.stock_number, r.vin, r.person, r.check_number].some((v) => (v ?? "").toUpperCase().includes(q))),
  );
  const chosen = f.sort && Object.keys(SORTS).includes(f.sort) ? f.sort : null;
  const sorted = sortRows(rows, SORTS[chosen ?? "sold"], chosen ? (f.dir === "desc" ? -1 : 1) : -1);
  return {
    total: { lines: rows.length, amount: rows.reduce((a, r) => a + Math.round(r.amount * 100), 0) / 100 },
    lines: sorted.slice(offset, offset + Math.min(limit, PAGE_MAX)),
    choices: [...people].map(([value, lines]) => ({ value, lines })).sort((a, b) => a.value.localeCompare(b.value)),
  };
}

export interface CommissionChange {
  vehicleId: string;
  vin: string;
  stock: string | null;
  text: string;
}
export type CommissionResult =
  | { ok: true; lines: CommissionRow[]; changes: CommissionChange[] }
  | { ok: false; status: number; message: string; needsReason?: boolean; warning?: boolean };

const n = (count: number, one: string, many: string) => (count === 1 ? one : `${count} ${many}`);
const refresh = "The sheet was imported again since this list was opened. Refresh the page, then try again. Nothing was saved.";
const FIELDS = ["check_number", "paid_date"] as const;

// Type a check number and / or paid date on one line or many (one check often pays several). All of them or none.
// A reason is asked for when it changes what came from a sheet, or what someone else typed or was typed before today, takes a paid date off (the line goes back to the pay run),
// or pays a line that is not ready yet.
export async function setCommissionPayments(ids: string[], set: CommissionPayment, opts: { by: string | null; reason: string; mayChangeSheet: boolean }): Promise<CommissionResult> {
  await ensureCommissionPaymentTable();
  await ensureVehicleChangeTables();
  await ensureBcEntryTable();
  const done = await db.transaction(async (trx: Knex.Transaction): Promise<CommissionResult> => {
    const locked: { id: string }[] = await trx("vehicle_commission").whereIn("id", ids).orderBy("id").forUpdate().select("id");
    if (locked.length !== ids.length) return { ok: false, status: 409, message: refresh };
    const wanted = new Set(ids);
    const lines = (await loadBookLines(undefined, trx)).filter((l) => wanted.has(l.id));
    if (lines.length !== ids.length) return { ok: false, status: 409, message: refresh };
    const inRun = lines.filter((l) => lockedWhy(l));
    if (inRun.length) return { ok: false, status: 409, message: `${n(inRun.length, "A line", "lines")} ${inRun.length === 1 ? "was" : "were"} already paid in a closed pay run (${inRun.slice(0, 3).map((l) => l.stock_number || l.vin).join(", ")}), so the payment can't be changed here. Nothing was saved.` };

    const kept = new Map<string, KeptPayment>((await trx("commission_payment").whereIn("commission_id", ids)).map((k: KeptPayment) => [k.commission_id, k]));
    const entered = new Set<string>(await trx("bc_commission_entry").whereIn("commission_id", ids).pluck("commission_id")); // typed in on the Buy Center page
    const work = lines.map((l) => {
      const now = { check_number: l.check_number ?? null, paid_date: l.paid_at };
      const next = { ...now, ...set };
      const changed = FIELDS.filter((f) => now[f] !== next[f]);
      const k = l.payment_typed_by ? kept.get(l.id) : undefined;
      const sheets = entered.has(l.id) ? [] : changed.filter((f) => now[f] && !(k && f in k.typed));
      return { l, now, next, changed, k, sheets };
    });
    if (work.some((w) => w.changed.includes("check_number") && w.next.check_number && !w.next.paid_date)) return { ok: false, status: 400, message: "Pick the paid date too. Nothing was saved." };

    const fromSheet = work.filter((w) => w.sheets.length);
    const cleared = work.filter((w) => w.now.paid_date && !w.next.paid_date);
    const early = work.filter((w) => !w.now.paid_date && w.next.paid_date && payStatus(w.l).status !== "ready");
    if (fromSheet.length && !opts.mayChangeSheet) {
      return { ok: false, status: 403, message: `${n(fromSheet.length, "A line already has", "lines already have")} a payment from the sheet, and you can't change one that came in by itself. Nothing was saved.` };
    }
    // what a person typed: who and when
    const entries = new Map<string, { added_by_email: string | null; created_at: Date }>(entered.size ? (await trx("bc_commission_entry").whereIn("commission_id", [...entered])).map((e: { commission_id: string; added_by_email: string | null; created_at: Date }) => [e.commission_id, e]) : []);
    const typed = work
      .filter((w) => w.changed.some((f) => w.now[f] && !w.sheets.includes(f)))
      .map((w) => {
        const e = entries.get(w.l.id);
        return { by: w.k ? w.k.typed_by : (e?.added_by_email ?? null), at: w.k ? w.k.typed_at : (e?.created_at ?? null), car: w.l.stock_number || w.l.vin };
      });
    const why = [
      await typedSentence(trx, typed, opts.by, "The payment"),
      fromSheet.length ? `${n(fromSheet.length, "A line already has", "lines already have")} a payment from the sheet.` : null,
      cleared.length ? `${n(cleared.length, "A line goes", "lines go")} back to not paid, so the next pay run can pay ${cleared.length === 1 ? "it" : "them"} again.` : null,
      early.length ? `${n(early.length, `${early[0].l.stock_number || early[0].l.vin} (${early[0].l.staff}) is not ready to pay: ${payStatus(early[0].l).note}.`, `lines are not ready to pay yet (${early[0].l.stock_number || early[0].l.vin}: ${payStatus(early[0].l).note}).`)}` : null,
    ].filter(Boolean);
    if (why.length && opts.reason.length < 3) return { ok: false, status: 400, message: `${why.join(" ")} Say why.`, needsReason: true, warning: cleared.length + early.length > 0 };

    const changes: CommissionChange[] = [];
    for (const w of work) {
      if (!w.changed.length) continue;
      const { l } = w;
      const had = w.k ? w.k.sheet_had : { ...w.now, paid_from: l.paid_from ?? null };
      const typed: CommissionPayment = { ...(w.k?.typed ?? {}) };
      for (const f of w.changed) typed[f] = w.next[f];
      for (const f of FIELDS) if (f in typed && (typed[f] ?? null) === (had[f] ?? null)) delete typed[f]; // typed back to what the sheet says
      const ours = Object.keys(typed).length > 0;
      await trx("commission_payment").where({ commission_id: l.id }).del();
      if (ours) {
        await trx("commission_payment").insert({
          commission_id: l.id, vehicle_id: l.vehicle_id, commission_type: l.commission_type, staff: l.staff, amount: l.amount,
          typed: JSON.stringify(typed), sheet_had: JSON.stringify(had), typed_by: opts.by,
        });
      }
      await trx("vehicle_commission")
        .where({ id: l.id })
        .update({ paid_at: w.next.paid_date, check_number: w.next.check_number, paid_from: "paid_date" in typed ? null : (had.paid_from ?? null), payment_typed_by: ours ? (opts.by ?? "someone") : null });
      if (w.next.paid_date && l.paid_before) await trx("commission_payment").where({ id: l.paid_before.id }).del(); // the held payment is settled
      const what = `${ROLE[l.commission_type] ?? l.commission_type} commission, ${l.staff} ${l.amount.toFixed(2)}`;
      await note(trx, l, `${what} · ${paymentText(w.now)}`, `${what} · ${paymentText(w.next)}`, opts);
      changes.push({ vehicleId: l.vehicle_id, vin: l.vin, stock: l.stock_number, text: `${what}: ${paymentText(w.now)} → ${paymentText(w.next)}${opts.reason ? ` (reason: ${opts.reason})` : ""}` });
    }
    return { ok: true, lines: [], changes };
  });
  return done.ok ? { ...done, lines: await rowsNow(ids) } : done;
}

const note = (trx: Knex.Transaction, l: BookLine, oldValue: string, newValue: string, o: { by: string | null; reason: string }) =>
  trx("vehicle_change").insert({ vehicle_id: l.vehicle_id, field: "commission_line", old_value: oldValue, new_value: newValue, source: "hand", changed_by: o.by, reason: o.reason || null });

async function rowsNow(ids: string[]): Promise<CommissionRow[]> {
  const wanted = new Set(ids);
  return (await loadBookLines()).filter((l) => wanted.has(l.id)).map(toRow);
}

// A held line: the payment typed earlier was for something else, this one is still to be paid
export async function stillOwed(id: string, opts: { by: string | null; reason: string }): Promise<CommissionResult> {
  await ensureVehicleChangeTables();
  const l = (await loadBookLines()).find((x) => x.id === id);
  if (!l) return { ok: false, status: 409, message: refresh };
  const before = l.paid_before;
  if (!before || isPaid(l)) return { ok: false, status: 400, message: "This line is not waiting for a check." };
  if (opts.reason.length < 3) return { ok: false, status: 400, message: "Say why it is still owed.", needsReason: true };
  const what = `${ROLE[l.commission_type] ?? l.commission_type} commission, ${l.staff} ${l.amount.toFixed(2)}`;
  const was = `${before.staff} ${before.amount.toFixed(2)} paid ${before.date}`;
  await db.transaction(async (trx) => {
    await trx("commission_payment").where({ id: before.id }).del();
    await note(trx, l, `${what} · held: ${was} was typed before`, `${what} · still owed`, opts);
  });
  return { ok: true, lines: await rowsNow([id]), changes: [{ vehicleId: l.vehicle_id, vin: l.vin, stock: l.stock_number, text: `${what}: still owed, beside ${was} (reason: ${opts.reason})` }] };
}
