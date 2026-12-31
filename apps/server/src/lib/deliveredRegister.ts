import { parseSheet } from "./csvSheet";
import type { Knex } from "knex";
import db from "./db";
import { carMatcher } from "./vin";
import { ensureBookExtras } from "./bookExtras";
import { getSetting, whoWinsOrder } from "./appSettings";
import { fieldSources, lastWrittenBy, ownerLabel, recordChanges, sheetMayWrite, type Change } from "./vehicleChanges";
import { earlierSales } from "./carResale";
import type { ReportLine } from "./importReport";

// DELIVERED (STOCK, VIN, DELIVERED, SOURCE): cars somebody says were delivered that the book has no delivered date
// for. Darren's DELIV reader (17 Sept, part2_engine): matched by stock number first, then VIN; skipped when the book
// already has a delivered date ("the book has spoken"); otherwise the car counts as delivered, with the date when the
// row gives one and with NO date when it doesn't ("delivered on somebody's word, not the book").
//
// Here:
//   - a row with a date fills the car's delivered date, by the "who wins" rule (lib/vehicleChanges.ts): a person's
//     date or Fleet Command's (which owns the delivered date) is never replaced; the sheet only fills a blank;
//   - a row with no date sets the flag vehicle.delivered_no_date (and keeps the row's SOURCE as its note). A date is
//     never made up. When a real date arrives later (Fleet Command, the STOCK_DATA sheet, a person, or this sheet),
//     the date simply wins: every reader checks delivered_at first;
//   - the sheet is a register: each upload replaces the last one, so a car taken off the sheet loses its "delivered,
//     no date" flag. Dates already written stay (they are in the change history like any sheet write).
//
// How a car delivered with no date counts (worked out from Darren's code, 17 Sept):
//   - delivered for: open cars, "paid, not delivered", "delivered and still unpaid", dealer exposure and statements,
//     a rep's "sold, not delivered" (his v.delivered);
//   - NOT delivered for: the pay-run gate (his gateMet needs the date: the line waits, "key the delivered date"),
//     unless Settings > Book Rules "A car delivered with no date can be paid" is on; the driveway register's
//     still-standing and ticked-not-delivered checks (his bookDelv = !!v.dDelv);
//   - the data check "Delivered on somebody's word, not the book" lists them, with "(no date)".

export interface DeliveredResult {
  rawRows: number;
  rows: number;
  dated: number;
  dateless: number;
  datesWritten: number;
  flagged: number;
  flagsCleared: number;
  bookHasDate: number;
  keptByOwner: number;
  notFound: number;
  ambiguous: number;
  // what the upload did not take, and why (lib/importReport.ts)
  report: ReportLine[];
}

const norm = (s: string | undefined | null) => String(s ?? "").trim();
function dateOf(v: string | undefined): string | null {
  const s = norm(v);
  if (!s) return null;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export async function ingestDeliveredCsv(csvText: string, opts: { by?: string | null; trx?: Knex.Transaction } = {}): Promise<DeliveredResult> {
  await ensureBookExtras();
  const run = async (trx: Knex.Transaction) => {
    const raw: Record<string, string>[] = parseSheet(csvText, { columns: (h: string[]) => h.map((x) => x.trim().toUpperCase()), shortRows: "blank" });
    const matcher = await carMatcher(trx);
    const order = await whoWinsOrder(); // Settings > Book Rules "Who wins when they disagree"
    const sheetLast = order.last ? await lastWrittenBy(trx, "csv", ["delivered_at"]) : new Map<string, string | null>();
    const report: ReportLine[] = [];
    const res: DeliveredResult = { rawRows: raw.length, rows: 0, dated: 0, dateless: 0, datesWritten: 0, flagged: 0, flagsCleared: 0, bookHasDate: 0, keptByOwner: 0, notFound: 0, ambiguous: 0, report };

    const parsed = raw
      .map((r, i) => ({ rowNumber: i + 2, stock: norm(r["STOCK"]) || null, vin: norm(r["VIN"]).toUpperCase() || null, date: dateOf(r["DELIVERED"]), rawDate: norm(r["DELIVERED"]) || null, source: norm(r["SOURCE"]) || null, any: Object.values(r).some((v) => norm(v)) }))
      .filter((r) => {
        if (r.stock || r.vin) return true;
        if (r.any) report.push({ kind: "skipped", rowNumber: r.rowNumber, vin: null, stock: null, column: "STOCK / VIN", sheetValue: null, bookValue: null, reason: "No STOCK or VIN: a delivery is matched to its car by one of them." });
        return false;
      });
    for (const r of parsed) {
      if (r.rawDate && !r.date) {
        report.push({ kind: "unreadable", rowNumber: r.rowNumber, vin: r.vin, stock: r.stock, column: "DELIVERED", sheetValue: r.rawDate, bookValue: null, reason: "Not a date the upload can read, so the car counts as delivered with no date." });
      }
    }
    res.rows = parsed.length;

    // stock number first, then VIN (Darren's order)
    const matched = parsed.map((r) => {
      const byStock = r.stock ? matcher.match({ stock: r.stock }) : null;
      const hit = byStock && byStock.id ? byStock : r.vin ? matcher.match({ vin: r.vin }) : byStock;
      return { ...r, hit };
    });
    const ids = matched.map((m) => (m.hit && m.hit.id ? m.hit.id : null)).filter((x): x is string => !!x);
    const cars = new Map<string, { id: string; delivered_at: unknown; delivered_no_date: boolean }>(
      ids.length ? (await trx("vehicle").whereIn("id", ids).select("id", "delivered_at", "delivered_no_date")).map((c) => [c.id, c]) : [],
    );
    const owners = await fieldSources(trx, ["delivered_at"]);
    const earlier = await earlierSales(trx); // cars sold again after a kick

    const changes: Change[] = [];
    const register: Record<string, unknown>[] = [];
    const flagNow = new Map<string, string | null>();
    for (const m of matched) {
      if (m.date) res.dated++;
      else res.dateless++;
      let outcome: string;
      const id = m.hit && m.hit.id ? m.hit.id : null;
      const car = id ? cars.get(id) : undefined;
      if (!id || !car) {
        const ambiguous = !!m.hit && !m.hit.id && "why" in m.hit && m.hit.why === "ambiguous";
        if (ambiguous) res.ambiguous++;
        else res.notFound++;
        outcome = ambiguous ? "more than one car matches" : "no car in the book";
        report.push({
          kind: ambiguous ? "skipped" : "unmatched",
          rowNumber: m.rowNumber,
          vin: m.vin,
          stock: m.stock,
          column: m.stock ? "STOCK" : "VIN",
          sheetValue: m.stock ?? m.vin,
          bookValue: null,
          reason: ambiguous
            ? "More than one car in the book matches this stock number / VIN, so the delivery was not given to any of them."
            : "No car in the book has this stock number or VIN, so the delivery was not taken.",
        });
      } else if (car.delivered_at) {
        res.bookHasDate++;
        outcome = "the book already has a delivered date";
        const bookDate = car.delivered_at instanceof Date ? car.delivered_at.toISOString().slice(0, 10) : String(car.delivered_at).slice(0, 10);
        if (m.date !== bookDate) {
          report.push({ kind: "kept", rowNumber: m.rowNumber, vin: m.vin, stock: m.stock, column: "DELIVERED", sheetValue: m.date, bookValue: bookDate, reason: `The car already has a delivered date (${ownerLabel(owners.get(id)?.get("delivered_at"))}); this sheet only fills a missing one.` });
        }
      } else if (earlier.isEarlier(id, m.date)) {
        res.keptByOwner++;
        outcome = "kept: from before the car was sold again";
        report.push({ kind: "kept", rowNumber: m.rowNumber, vin: m.vin, stock: m.stock, column: "DELIVERED", sheetValue: m.date, bookValue: null, reason: m.date ? "From the sale before the car came back. It was sold again since, so this date is not put on the new sale." : "The car came back and was sold again; without a date the sheet can't say which sale was delivered." });
      } else if (m.date) {
        const owner = owners.get(id)?.get("delivered_at");
        if (sheetMayWrite(car.delivered_at, m.date, owner, "delivered_at", order, sheetLast.has(`${car.id}:delivered_at`) ? sheetLast.get(`${car.id}:delivered_at`) : undefined)) {
          await trx("vehicle").where({ id }).update({ delivered_at: m.date, delivered_no_date: false, delivered_no_date_note: null, updated_at: trx.fn.now() });
          changes.push({ vehicleId: id, field: "delivered_at", oldValue: null, newValue: m.date, source: "csv", by: opts.by ?? null });
          car.delivered_at = m.date;
          res.datesWritten++;
          outcome = "delivered date written";
        } else {
          res.keptByOwner++;
          outcome = "kept: the delivered date belongs to a person or an app";
          report.push({ kind: "kept", rowNumber: m.rowNumber, vin: m.vin, stock: m.stock, column: "DELIVERED", sheetValue: m.date, bookValue: null, reason: `Not changed: the delivered date in Stock Data is ${ownerLabel(owner)}, and the sheet doesn't replace that.` });
        }
      } else {
        flagNow.set(id, m.source);
        outcome = "delivered, no date";
      }
      register.push({ stock_number: m.stock, vin: m.vin, delivered_date: m.date, source: m.source, vehicle_id: id, outcome, uploaded_by: opts.by ?? null });
    }

    // the flag follows the latest sheet: set where it says delivered with no date, cleared where it no longer does
    const before: { id: string; delivered_no_date_note: string | null }[] = await trx("vehicle").where({ delivered_no_date: true }).select("id", "delivered_no_date_note");
    const had = new Set(before.map((b) => b.id));
    for (const b of before) {
      if (flagNow.has(b.id)) continue;
      await trx("vehicle").where({ id: b.id }).update({ delivered_no_date: false, delivered_no_date_note: null, updated_at: trx.fn.now() });
      changes.push({ vehicleId: b.id, field: "delivered_no_date", oldValue: "true", newValue: null, source: "csv", by: opts.by ?? null });
      res.flagsCleared++;
    }
    for (const [id, note] of flagNow) {
      await trx("vehicle").where({ id }).update({ delivered_no_date: true, delivered_no_date_note: note, updated_at: trx.fn.now() });
      if (!had.has(id)) {
        changes.push({ vehicleId: id, field: "delivered_no_date", oldValue: null, newValue: "true", source: "csv", by: opts.by ?? null });
        res.flagged++;
      }
    }
    await recordChanges(trx, changes);

    await trx("delivered_register").del();
    for (let i = 0; i < register.length; i += 500) await trx("delivered_register").insert(register.slice(i, i + 500));
    return res;
  };
  return opts.trx ? run(opts.trx) : db.transaction(run);
}

export async function deliveredRegisterRows() {
  await ensureBookExtras();
  return db("delivered_register").orderBy("stock_number").select("stock_number", "vin", "delivered_date", "source", "outcome", "uploaded_at");
}
