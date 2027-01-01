import type { Request } from "express";
import db from "./db";
import { businessToday } from "./businessDay";
import { ensureVehicleChangeTables } from "./schema";
import { recordChanges } from "./vehicleChanges";
import { autoValuesChanged } from "./vehicleEdit";
import { carLabel, diffFields, noteChange } from "./activityLog";

// The two payment dates accounts payable sets away from a car's Edit page, on one car or many: the date we paid for the car
// (Seller Payments) and the day the dealer paid us (Dealers > Sheet view). The same as a hand edit on the car: it is in
// the car's History and the Activity log, and an upload or a feed follows the same "who wins" rule. All the cars or none.

const DATES = {
  paid_for_at: { start: "purchase_date", what: "the date we paid", pick: "Pick the date the seller was paid" },
  dealer_paid_at: { start: "sale_date", what: "the day the dealer paid", pick: "Pick the day the dealer paid" },
} as const;
export type CarDateResult = { ok: true } | { ok: false; status: number; message: string; needsReason?: boolean; warning?: boolean };

const realDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

export async function setCarDate(req: Request, field: keyof typeof DATES, ids: string[], date: string | null, opts: { reason: string; mayChangeAuto: boolean }): Promise<CarDateResult> {
  const { start, what, pick } = DATES[field];
  const no = (status: number, message: string, needsReason?: boolean, warning?: boolean): CarDateResult => ({ ok: false, status, message, needsReason, warning });
  if (date !== null && !realDay(date)) return no(400, pick);
  if (date !== null && date > businessToday()) return no(400, "The date can't be in the future");
  await ensureVehicleChangeTables();
  const many = ids.length > 1;
  const nothing = many ? " Nothing was saved." : "";

  const changed: { id: string; vin: string; stock_number: string | null; now: string | null }[] = [];
  const answer = await db.transaction(async (trx): Promise<CarDateResult> => {
    const cars = await trx("vehicle")
      .whereIn("id", ids)
      .orderBy("id")
      .forUpdate()
      .select("id", "vin", "stock_number", trx.raw(`to_char(${field}, 'YYYY-MM-DD') as now`), trx.raw(`to_char(${start}, 'YYYY-MM-DD') as start`));
    if (cars.length !== ids.length) return no(404, many ? "A car is no longer in Stock Data. Refresh the page. Nothing was saved." : "Vehicle not found");
    const names = (list: typeof cars) => list.slice(0, 3).map((c) => c.stock_number || c.vin).join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : "");
    const todo = cars.filter((c) => (c.now ?? null) !== date);
    const why: string[] = [];
    let warning = false; // something looks wrong, so a reason given for other changes is not used for it
    if (date !== null) {
      const before = todo.filter((c) => c.start && date < c.start);
      if (field === "paid_for_at" && before.length) {
        return no(400, many ? `Bought after that date: ${names(before)}. The seller can't have been paid before the car was bought.${nothing}` : `The car was bought on ${before[0].start}; the seller can't have been paid before that`);
      }
      const unsold = field === "dealer_paid_at" ? todo.filter((c) => !c.start) : [];
      if (unsold.length) return no(400, `Not sold yet: ${names(unsold)}.${nothing}`);
      if (before.length) warning = true;
      if (before.length) why.push(`The dealer paid before the sale date on ${names(before)}.`);
    }
    const by = req.user?.email ?? null;
    const came: { c: (typeof cars)[number]; from: string; typed?: true }[] = [];
    for (const c of todo) {
      const a = c.now ? (await autoValuesChanged(c.id, { [field]: date }, by))?.[0] : undefined;
      if (a) came.push({ c, from: a.from, typed: a.typed });
    }
    const auto = came.filter((a) => !a.typed);
    const typed = came.filter((a) => a.typed);
    if (auto.length && !opts.mayChangeAuto) return no(403, `The date on ${names(auto.map((a) => a.c))} came ${auto[0].from}, and you can't change one that came in by itself. Nothing was saved.`);
    if (auto.length) why.push(many ? `${what[0].toUpperCase()}${what.slice(1)} came in by itself on ${names(auto.map((a) => a.c))}.` : `${what[0].toUpperCase()}${what.slice(1)} came ${auto[0].from}.`);
    if (typed.length) {
      const words = [...new Set(typed.map((a) => a.from))];
      why.push(`${what[0].toUpperCase()}${what.slice(1)}${many ? ` on ${names(typed.map((a) => a.c))}` : ""} was ${words.length === 1 ? words[0] : "typed by other people or before today"}.`);
    }
    if (why.length && opts.reason.length < 3) return no(400, `${why.join(" ")} Say why it is changing.`, true, warning);

    await trx("vehicle").whereIn("id", todo.map((c) => c.id)).update({ [field]: date, updated_at: trx.fn.now() });
    if (todo.length) await recordChanges(trx, todo.map((c) => ({ vehicleId: c.id, field, oldValue: c.now ?? null, newValue: date, source: "hand" as const, by, reason: opts.reason || null })));
    changed.push(...todo);
    return { ok: true };
  });
  if (answer.ok) {
    for (const c of changed) {
      noteChange(req, {
        recordType: "vehicle", recordId: c.id, recordLabel: carLabel(c),
        changes: diffFields({ [field]: c.now ?? null }, { [field]: date }).map((d) => (opts.reason ? { ...d, label: `${d.label} (reason: ${opts.reason})` } : d)),
      });
    }
  }
  return answer;
}
