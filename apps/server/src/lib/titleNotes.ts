import { createHash } from "crypto";
import { parseSheet } from "./csvSheet";
import type { Knex } from "knex";
import db from "./db";
import { baseVin } from "./vin";
import { ensureBookExtras } from "./bookExtras";
import type { ReportLine } from "./importReport";

// TITLE_NOTES (VIN, DATE, SOURCE, STATUS, NOTE): the dated updates the auctions send about a title ("chasing the
// seller", "title received, shipping Monday"). Darren's TNOTE reader keeps every note by VIN, newest first, the newest
// being the live one, and a note never changes a car's title status. Here each row is kept as its own entry:
//   - an upload only ever ADDS entries; nothing is overwritten or removed (the title_notes field people type in on
//     the car is a different thing and is never touched);
//   - the same row uploaded again (same VIN, date, source, status and note, ignoring spaces and capitals) is not
//     added twice, so the whole sheet can be uploaded every time;
//   - notes are kept by VIN, so a note for a car not in the book yet is kept and shows once the car arrives.

const norm = (s: string | undefined | null) => String(s ?? "").trim().replace(/\s+/g, " ");

function dateOf(v: string | undefined): string | null {
  const s = norm(v);
  if (!s) return null;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export interface TitleNoteRow {
  vin: string;
  base_vin: string;
  note_date: string | null;
  source: string | null;
  status: string | null;
  note: string | null;
  row_key: string;
}

export function titleNoteRows(csvText: string): { rows: TitleNoteRow[]; rawRows: number; noVin: number; rowNumbers: number[]; report: ReportLine[] } {
  const raw: Record<string, string>[] = parseSheet(csvText, { columns: (h: string[]) => h.map((x) => x.trim().toUpperCase()), shortRows: "blank" });
  const rows: TitleNoteRow[] = [];
  // each kept row's sheet row number (the header is row 1), beside rows; and what was not taken, and why
  const rowNumbers: number[] = [];
  const report: ReportLine[] = [];
  let noVin = 0;
  for (const [i, r] of raw.entries()) {
    const vin = norm(r["VIN"]).toUpperCase();
    if (!vin) {
      noVin++;
      if (Object.values(r).some((v) => norm(v))) {
        report.push({ kind: "skipped", rowNumber: i + 2, vin: null, stock: null, column: "VIN", sheetValue: null, bookValue: null, reason: "No VIN: a title note is kept by VIN." });
      }
      continue;
    }
    if (norm(r["DATE"]) && !dateOf(r["DATE"])) {
      report.push({ kind: "unreadable", rowNumber: i + 2, vin, stock: null, column: "DATE", sheetValue: norm(r["DATE"]), bookValue: null, reason: "Not a date the upload can read; the note was kept without a date." });
    }
    rowNumbers.push(i + 2);
    const row = { vin, base_vin: baseVin(vin), note_date: dateOf(r["DATE"]), source: norm(r["SOURCE"]) || null, status: norm(r["STATUS"]) || null, note: norm(r["NOTE"]) || null };
    const key = [row.vin, row.note_date ?? "", row.source ?? "", row.status ?? "", row.note ?? ""].join("|").toUpperCase();
    rows.push({ ...row, row_key: createHash("sha1").update(key).digest("hex") });
  }
  return { rows, rawRows: raw.length, noVin, rowNumbers, report };
}

export interface TitleNotesResult {
  rawRows: number;
  withVin: number;
  added: number;
  alreadyHad: number;
  matched: number;
  notInBook: number;
  // what the upload did not take, and why (lib/importReport.ts)
  report: ReportLine[];
}

export async function ingestTitleNotesCsv(csvText: string, opts: { by?: string | null; fileName?: string | null; trx?: Knex.Transaction } = {}): Promise<TitleNotesResult> {
  await ensureBookExtras();
  const q = opts.trx ?? db;
  const { rows, rawRows, rowNumbers, report } = titleNoteRows(csvText);
  let added = 0;
  // the same row twice in one file counts once
  const unique = Array.from(new Map(rows.map((r) => [r.row_key, r])).values());
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500).map((r) => ({ ...r, file_name: opts.fileName ?? null, uploaded_by: opts.by ?? null }));
    const inserted = await q("title_note").insert(chunk).onConflict("row_key").ignore().returning("id");
    added += inserted.length;
  }
  const bases = Array.from(new Set(rows.map((r) => r.base_vin)));
  const inBook = new Set<string>();
  for (let i = 0; i < bases.length; i += 1000) {
    const found: { b: string }[] = await q("vehicle")
      .whereIn(q.raw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '')") as unknown as string, bases.slice(i, i + 1000))
      .select(q.raw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') as b"));
    found.forEach((f) => inBook.add(f.b));
  }
  // a note for a car not in the book is kept (it shows once the car arrives): listed so the VIN can be checked
  const listed = new Set<string>();
  rows.forEach((r, i) => {
    if (inBook.has(r.base_vin) || listed.has(r.base_vin)) return;
    listed.add(r.base_vin);
    report.push({ kind: "unmatched", rowNumber: rowNumbers[i] ?? null, vin: r.vin, stock: null, column: "VIN", sheetValue: r.vin, bookValue: null, reason: "No car in the book with this VIN yet. The note is kept and shows on the car once it is in the book; check the VIN if it should be there." });
  });
  return {
    rawRows,
    withVin: rows.length,
    added,
    alreadyHad: unique.length - added,
    matched: bases.filter((b) => inBook.has(b)).length,
    notInBook: bases.filter((b) => !inBook.has(b)).length,
    report,
  };
}

// One car's notes, newest first (the first is the live one). By base VIN, so a buyback row shows the car's notes too.
export async function titleNotesFor(vin: string) {
  await ensureBookExtras();
  return db("title_note")
    .where({ base_vin: baseVin(vin) })
    .orderByRaw("note_date desc nulls last, uploaded_at desc")
    .select("id", "vin", db.raw("to_char(note_date, 'YYYY-MM-DD') as note_date"), "source", "status", "note", "uploaded_by", "uploaded_at");
}

// Every note, for the export (newest first within each car)
export async function allTitleNotes() {
  await ensureBookExtras();
  return db("title_note").orderBy("base_vin").orderByRaw("note_date desc nulls last, uploaded_at desc").select("vin", "note_date", "source", "status", "note");
}
