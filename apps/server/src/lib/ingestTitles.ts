import { parse } from "csv-parse/sync";
import db from "./db";
import { currentVehicleForVin } from "./vin";

// Real ingestion paths for the three title side-feeds, replacing
// scripts/import-titles.js's manual run. Same VIN-matched UPDATE-only logic
// as that script - these are side feeds against the main book (a vehicle
// row must already exist), so there's nothing to insert and no
// most-current-row-wins tie-break needed: each feed just sets its own
// column(s) on whatever VIN it names. Safe to re-run - an UPDATE by VIN is
// naturally idempotent, unlike D2D's insert-only script.
//
// TITLE_NOTES (VIN/DATE/SOURCE/STATUS/NOTE) is deliberately NOT built here -
// its STATUS column is free text from the auction ("chasing the seller"),
// not one of the three locked statuses, and writing its NOTE into our
// single title_notes field would hit the exact trap the 8 Sept handoff
// warns about ("NOTES is overwritten, not appended... lost on the next
// upload") the moment admin_title has also typed something there. Needs a
// real decision (append vs. overwrite vs. a separate reference field)
// before it's safe to wire up - see VB-832.

function dateOf(v: string | undefined): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export interface TitleFeedResult {
  rawRows: number;
  withVin: number;
  matched: number;
}

export async function ingestTitlesShippedCsv(csvText: string): Promise<TitleFeedResult> {
  const rows: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });
  const withVin = rows.filter((r) => (r["VIN"] || "").trim());

  let matched = 0;
  for (const row of withVin) {
    const n = await db("vehicle")
      .where({ vin: row["VIN"].trim() })
      .update({ title_shipped_at: dateOf(row["SHIPPED"]), updated_at: db.fn.now() });
    matched += n;
  }

  return { rawRows: rows.length, withVin: withVin.length, matched };
}

export async function ingestTitlePresentCsv(csvText: string): Promise<TitleFeedResult> {
  const rows: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });
  const withVin = rows.filter((r) => (r["VIN"] || "").trim());

  let matched = 0;
  for (const row of withVin) {
    const n = await db("vehicle")
      .where({ vin: row["VIN"].trim() })
      .update({ title_present_at: dateOf(row["DATE"]), updated_at: db.fn.now() });
    matched += n;
  }

  return { rawRows: rows.length, withVin: withVin.length, matched };
}

// TITLES_IN_HOUSE's TITLE column is a certificate number (e.g.
// "A024854705"), not a date - presence in this feed is what means the
// physical title is in house, there's no date column for it. Deliberately
// does NOT set title_status = "In House" here - that's now a hand-set field
// (VB-831) a side feed shouldn't drive automatically; a person still marks
// it once the certificate is actually logged in.
//
// Matched on the base VIN, to the most current row for that car (see
// lib/vin.ts) - a certificate that comes back in after a buyback belongs to
// the buyback row, not the original sold one. This is the one title feed
// Darren's 30 Sept face changed; the shipped/present feeds above still match
// the exact VIN, same as his.
export async function ingestTitlesInHouseCsv(
  csvText: string,
): Promise<TitleFeedResult & { sentToBuybackRow: number }> {
  const rows: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });
  const withVin = rows.filter((r) => (r["VIN"] || "").trim());

  let matched = 0;
  let sentToBuybackRow = 0;
  for (const row of withVin) {
    const current = await currentVehicleForVin(row["VIN"]);
    if (!current) continue;
    const n = await db("vehicle")
      .where({ id: current.id })
      .update({
        title_number: row["TITLE"]?.trim() || null,
        title_state: row["STATE"]?.trim() || null,
        updated_at: db.fn.now(),
      });
    matched += n;
    if (current.vin !== row["VIN"].trim()) sentToBuybackRow += n;
  }

  return { rawRows: rows.length, withVin: withVin.length, matched, sentToBuybackRow };
}
