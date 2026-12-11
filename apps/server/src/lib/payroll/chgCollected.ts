import { parseSheet } from "../csvSheet";
import type { Knex } from "knex";
import db from "../db";
import { baseVin, carMatcher, cleanStock } from "../vin";
import { foldName } from "../nameFold";
import { dateOf, ensurePayrollSheetTables, logSheetUpload, money, normalizeRow, text } from "./sheetTables";
import type { ReportLine } from "../importReport";

// payroll package (2026-12-04): CHG_COLLECTED, chargebacks already taken off people (Darren's README: 28 buyback
// charges, $2,800, were offered again after they had already been deducted). His engine (part2_engine.js,
// "CHARGEBACKS ALREADY COLLECTED") reads two kinds of row:
//   SCOPE = ALL, THROUGH = a date   a blanket: every buyback that came back on or before that date was collected
//   a car (STOCK, or VIN), WHO      that car's buyback chargeback was collected (from WHO only, if WHO is filled)
// A collected chargeback is MARKED, never deleted: it stays listed on the Pay run as "already collected", with
// the row that says so, and is never suggested again.
//
// Until a CHG_COLLECTED file has been uploaded, Michelle's one blanket rule stands (16 Sept 2026, "All the
// buybacks have been deducted from the sellers. Jen has the spreadsheet."), as it did before this upload existed.
// An upload replaces the previous one, built-in rule included: the file is then the whole register.

export const BUILT_IN_THROUGH = "2026-09-16";
const BUILT_IN_SOURCE = 'Michelle Link 9/16/2026: "All the buybacks have been deducted from the sellers. Jen has the spreadsheet." Blanket rule, not a per-car record.';

export interface CollectedRule {
  scope: "ALL" | "LINE";
  through: string | null;
  stock: string | null;
  vin: string | null;
  base_vin: string | null;
  who: string | null;
  amount: number | null;
  source: string | null;
  built_in: boolean;
}

export async function collectedRules(q: Knex | Knex.Transaction = db): Promise<CollectedRule[]> {
  await ensurePayrollSheetTables();
  const uploaded = await q("payroll_sheet_upload").where({ sheet: "CHG_COLLECTED" }).first("id");
  if (!uploaded) {
    return [{ scope: "ALL", through: BUILT_IN_THROUGH, stock: null, vin: null, base_vin: null, who: null, amount: null, source: BUILT_IN_SOURCE, built_in: true }];
  }
  const rows = await q("chg_collected_row").orderBy("row_no").select("scope", db.raw("to_char(through, 'YYYY-MM-DD') as through"), "stock", "vin", "base_vin", "who", "amount", "source");
  return rows.map((r: Record<string, unknown>) => ({
    scope: r.scope === "ALL" ? "ALL" : "LINE",
    through: (r.through as string | null) ?? null,
    stock: (r.stock as string | null) ?? null,
    vin: (r.vin as string | null) ?? null,
    base_vin: (r.base_vin as string | null) ?? null,
    who: (r.who as string | null) ?? null,
    amount: r.amount === null ? null : Number(r.amount),
    source: (r.source as string | null) ?? null,
    built_in: false,
  }));
}

/** The rule that says this buyback chargeback was already collected, or null. */
export function collectedBy(
  rules: CollectedRule[],
  c: { bbVin: string; bbStock: string | null; origStock: string | null; staff: string; cameBack: string | null },
): CollectedRule | null {
  const base = baseVin(c.bbVin);
  for (const r of rules) {
    if (r.scope === "ALL") {
      // the BB row's enter date is when the car came back
      if (r.through && c.cameBack && c.cameBack <= r.through) return r;
      continue;
    }
    if (r.who && foldName(r.who) !== c.staff) continue;
    if (r.base_vin && r.base_vin === base) return r;
    const s = cleanStock(r.stock);
    if (s && (s === cleanStock(c.bbStock) || s === cleanStock(c.origStock))) return r;
  }
  return null;
}

export const ruleText = (r: CollectedRule) =>
  r.scope === "ALL"
    ? `Every buyback back on or before ${r.through}${r.built_in ? " (Michelle, 16 Sept)" : ""}${r.source ? `: ${r.source}` : ""}`
    : `${r.stock || r.vin}${r.who ? ` from ${r.who}` : ""}${r.amount !== null ? ` ${r.amount}` : ""}${r.source ? `: ${r.source}` : ""}`;

export interface ChgCollectedResult {
  rawRows: number;
  blanket: number;
  perCar: number;
  carsFound: number;
  carsNotFound: number;
  ambiguous: number;
  skipped: number; // a blanket with no THROUGH date, or a row with neither scope nor car
  replaced: number;
  // what the upload did not take, and why (lib/importReport.ts); not kept in the upload log
  report?: ReportLine[];
}

export async function ingestChgCollectedCsv(csvText: string, opts: { q?: Knex | Knex.Transaction; by?: string | null; fileName?: string | null } = {}): Promise<ChgCollectedResult> {
  const q = opts.q ?? db;
  await ensurePayrollSheetTables();
  const raw: Record<string, string>[] = parseSheet(csvText, { columns: true, shortRows: "blank" });
  const rows = raw.map(normalizeRow);
  const matcher = await carMatcher(q);
  const vins: { id: string; vin: string }[] = await q("vehicle").select("id", "vin");
  const vinOf = new Map(vins.map((v) => [v.id, v.vin]));

  const out: Record<string, unknown>[] = [];
  let blanket = 0, perCar = 0, carsFound = 0, carsNotFound = 0, ambiguous = 0, skipped = 0;
  const report: ReportLine[] = [];
  rows.forEach((r, i) => {
    const scopeRaw = (r["SCOPE"] || "").trim().toUpperCase();
    const stock = text(r["STOCK"]);
    const vin = text(r["VIN"]);
    const base = { row_no: i + 1, who: r["WHO"] ? foldName(r["WHO"]) || null : null, amount: money(r["AMOUNT"]), source: text(r["SOURCE"]) };
    const line = { rowNumber: i + 2, vin: vin ? vin.toUpperCase() : null, stock: stock ? stock.toUpperCase() : null, bookValue: null };
    if (text(r["AMOUNT"]) && base.amount === null) report.push({ ...line, kind: "unreadable", column: "AMOUNT", sheetValue: text(r["AMOUNT"]), reason: "Not an amount the upload can read, so it was taken as blank." });
    if (scopeRaw === "ALL") {
      const through = dateOf(r["THROUGH"]);
      if (!through) {
        report.push({ ...line, kind: "skipped", column: "THROUGH", sheetValue: text(r["THROUGH"]), reason: text(r["THROUGH"]) ? "Not a date the upload can read: a SCOPE ALL row needs the THROUGH date it covers." : "No THROUGH date: a SCOPE ALL row covers every buyback back on or before it." });
        return void skipped++;
      }
      blanket++;
      out.push({ ...base, scope: "ALL", through, stock: null, vin: null, vehicle_id: null, base_vin: null });
      return;
    }
    if (!stock && !vin) {
      if (Object.values(r).some((v) => !!text(v))) report.push({ ...line, kind: "skipped", column: "SCOPE / STOCK / VIN", sheetValue: scopeRaw || null, reason: "Neither SCOPE ALL nor a STOCK or VIN: the row says nothing about which chargebacks were collected." });
      return void skipped++;
    }
    if (text(r["THROUGH"]) && !dateOf(r["THROUGH"])) report.push({ ...line, kind: "unreadable", column: "THROUGH", sheetValue: text(r["THROUGH"]), reason: "Not a date the upload can read, so it was taken as blank." });
    perCar++;
    const m = matcher.match({ vin, stock });
    let vehicleId: string | null = null;
    if (m.id) {
      carsFound++;
      vehicleId = m.id;
    } else {
      carsNotFound++;
      const amb = "why" in m && m.why === "ambiguous";
      if (amb) ambiguous++;
      report.push({
        ...line,
        kind: "unmatched",
        column: stock ? "STOCK" : "VIN",
        sheetValue: line.stock ?? line.vin,
        reason: amb
          ? "More than one car in the book could be this stock number; the row is kept and matches by VIN or stock number when the chargeback is checked."
          : "No car in the book has this stock number or VIN; the row is kept and counts once the car is in the book.",
      });
    }
    const matchedVin = vehicleId ? vinOf.get(vehicleId) ?? null : null;
    out.push({ ...base, scope: "LINE", through: dateOf(r["THROUGH"]), stock: stock ? stock.toUpperCase() : null, vin: vin ? vin.toUpperCase() : null, vehicle_id: vehicleId, base_vin: matchedVin ? baseVin(matchedVin) : vin ? baseVin(vin) : null });
  });

  // the file is the whole register: it replaces the previous upload
  const replaced = await q("chg_collected_row").del();
  for (let i = 0; i < out.length; i += 500) await q("chg_collected_row").insert(out.slice(i, i + 500));
  const result = { rawRows: rows.length, blanket, perCar, carsFound, carsNotFound, ambiguous, skipped, replaced };
  await logSheetUpload(q, "CHG_COLLECTED", opts.fileName ?? null, rows.length, result, opts.by ?? null);
  return { ...result, report };
}
