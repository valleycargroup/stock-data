import type { Knex } from "knex";
import db from "./db";

// A BUYBACK IS THE SAME CAR. The book keys a bought-back vehicle as its VIN
// with "BB" appended (e.g. ...190439BB) - a second row, not an edit to the
// first - so the original purchase and sale stay on the original row. From
// Darren's 30 Sept face: paper that comes back in after a buyback belongs to
// the buyback, not the original sale ("21 Sep 2026, RF190439 and GH166722
// were both sold, title sent, then bought back, and the new certificates
// landed on the old sold rows"). Anything arriving with a real VIN from
// outside the book (a certificate, another system) therefore has to be
// matched on the base VIN and sent to the most current row, BB included.
// A car bought back a second time is VIN + "BB2" on the sheet (then BB3): the same car again. One digit at most, so a
// real VIN with BB in it (2FMPK4J92RBB03621) is never cut.
export function baseVin(vin: string): string {
  return vin.trim().toUpperCase().replace(/(BB[2-9]{0,1})+$/, "");
}

/** Which time round a row is: 0 the first purchase, 1 the buyback (BB), 2 the second (BB2, or the older BBBB) … */
export function buybackNumber(vin: string): number {
  const suffix = vin.trim().toUpperCase().slice(baseVin(vin).length);
  const n = suffix.match(/BB([2-9])$/);
  return n ? Number(n[1]) : suffix.length / 2;
}

// VIN FIRST, STOCK NUMBER AS THE BACKUP (Michael 2026-11-18). A VIN is unique and the same in every app; a stock
// number is typed by hand and drifts (on production 27 of 33,159 CRM stock numbers are not the VIN's last 8: typos,
// trim text, 6 digits; the Auction adds a "D" to its Dallas cars, 558 of 3,001). So a sheet row is matched to a car
// by its VIN when the sheet has a VIN column, and only otherwise by its stock number, cleaned up:
//   1. the book's own stock number, exactly (spaces and case ignored);
//   2. the same without a trailing location letter "D" (RF190439D -> RF190439);
//   3. the last 8 of a VIN in the book (the stock number's definition), keeping a BB suffix for a buyback row.
// When more than one car could be meant, the row is NOT matched (counted as unmatched) rather than guessed, except
// that rows of the same car (the original and its BB buyback rows) go to the live row, as currentVehicleForVin does.
export const cleanStock = (s: string | null | undefined): string => String(s ?? "").toUpperCase().replace(/[\s_]+/g, "");

export type MatchedBy = "vin" | "stock" | "stock_from_vin";
export interface CarMatcher {
  match(row: { vin?: string | null; stock?: string | null }): { id: string; by: MatchedBy } | { id: null; why: "no_vin_or_stock" | "not_found" | "ambiguous" };
}

export async function carMatcher(q: Knex | Knex.Transaction = db): Promise<CarMatcher> {
  const rows: { id: string; vin: string; stock_number: string | null; purchase_date: string | Date | null }[] = await q("vehicle").select(
    "id",
    "vin",
    "stock_number",
    "purchase_date",
  );
  const byVin = new Map<string, string>();
  const byBase = new Map<string, typeof rows>();
  const byStock = new Map<string, Set<string>>();
  const byVinStock = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, id: string) => {
    if (!k) return;
    if (!m.has(k)) m.set(k, new Set());
    m.get(k)!.add(id);
  };
  const baseOf = new Map<string, string>();
  for (const r of rows) {
    const vin = (r.vin || "").trim().toUpperCase();
    byVin.set(vin, r.id);
    const base = baseVin(vin);
    baseOf.set(r.id, base);
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base)!.push(r);
    add(byStock, cleanStock(r.stock_number), r.id);
    // the stock number the VIN says it should be: last 8 of the base VIN, plus the row's BB suffix
    const bb = vin.slice(base.length);
    if (base.length >= 8) add(byVinStock, base.slice(-8) + bb, r.id);
  }
  const enteredAt = (d: string | Date | null) => (d ? new Date(d).getTime() : -1);
  // one car's rows (an original and its buybacks) -> its live row; different cars -> ambiguous
  const pick = (ids: Set<string> | undefined): string | "ambiguous" | null => {
    if (!ids || !ids.size) return null;
    if (ids.size === 1) return Array.from(ids)[0];
    const bases = new Set(Array.from(ids).map((id) => baseOf.get(id)));
    if (bases.size > 1) return "ambiguous";
    const same = rows.filter((r) => ids.has(r.id));
    same.sort((a, b) => enteredAt(b.purchase_date) - enteredAt(a.purchase_date) || b.vin.length - a.vin.length);
    return same[0].id;
  };
  return {
    match({ vin, stock }) {
      const v = (vin || "").trim().toUpperCase();
      if (v) {
        if (byVin.has(v)) return { id: byVin.get(v)!, by: "vin" };
        const same = byBase.get(baseVin(v));
        if (same?.length) {
          const live = pick(new Set(same.map((r) => r.id)));
          if (live && live !== "ambiguous") return { id: live, by: "vin" };
        }
      }
      const s = cleanStock(stock);
      if (!s) return { id: null, why: v ? "not_found" : "no_vin_or_stock" };
      const tries: [Map<string, Set<string>>, string, MatchedBy][] = [
        [byStock, s, "stock"],
        [byStock, s.replace(/^(.{8})D$/, "$1"), "stock"],
        [byVinStock, s, "stock_from_vin"],
        [byVinStock, s.replace(/^(.{8})D$/, "$1"), "stock_from_vin"],
      ];
      let ambiguous = false;
      for (const [map, key, by] of tries) {
        const hit = pick(map.get(key));
        if (hit === "ambiguous") {
          ambiguous = true;
          continue;
        }
        if (hit) return { id: hit, by };
      }
      return { id: null, why: ambiguous ? "ambiguous" : "not_found" };
    },
  };
}

// The live row for a car: among every vehicle row sharing this base VIN, the
// one with the latest ENTER DATE (purchase_date). Darren's build breaks a tie
// on sheet row order, which isn't stored here - a buyback is always entered
// after the row it buys back, so the longer (more-BB) VIN stands in for it.
export async function currentVehicleForVin(vin: string): Promise<{ id: string; vin: string } | null> {
  const base = baseVin(vin);
  if (!base) return null;

  const rows: { id: string; vin: string; purchase_date: string | Date | null }[] = await db("vehicle")
    .whereRaw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') = ?", [base])
    .select("id", "vin", "purchase_date");
  if (!rows.length) return null;

  const enteredAt = (d: string | Date | null) => (d ? new Date(d).getTime() : -1);
  rows.sort((a, b) => enteredAt(b.purchase_date) - enteredAt(a.purchase_date) || b.vin.length - a.vin.length);
  return { id: rows[0].id, vin: rows[0].vin };
}
