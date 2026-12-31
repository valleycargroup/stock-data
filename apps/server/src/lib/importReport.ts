import type { Request } from "express";
import db from "./db";
import { can } from "../middleware/requireAuth";

// Import reports (2026-12-11): every upload (STOCK_DATA first, then every other sheet) keeps a report of what it did
// NOT take, and why, so whoever keeps the sheet can come back to it, download it and send it on, and fix the sheet at
// the source. A report is seen by whoever has that sheet's upload permission. Five kinds of line:
//   skipped     a row not imported at all (no VIN, a DUMMY row, an older row of a VIN that appears again, no date…)
//   unmatched   the row's car (VIN / stock number) is not in the book, so the row has nothing to attach to
//   kept        the sheet has a different value, and the book keeps its own (set by hand here, or an app owns it)
//   blank       the sheet's cell is blank and the book has a value: a blank never wipes it
//   unreadable  a date or amount the upload could not read (taken as blank)
// A line can be marked fixed (and unmarked), with who and when. Reports are kept; nothing is deleted.

export type ReportKind = "skipped" | "unmatched" | "kept" | "blank" | "unreadable";
export const REPORT_KINDS: ReportKind[] = ["skipped", "unmatched", "unreadable", "kept", "blank"];
const emptyCounts = (): Record<ReportKind, number> => ({ skipped: 0, unmatched: 0, unreadable: 0, kept: 0, blank: 0 });

export interface ReportLine {
  kind: ReportKind;
  rowNumber: number | null; // the sheet's row (the header is row 1)
  vin: string | null;
  stock: string | null;
  column: string | null; // the sheet's column heading
  sheetValue: string | null;
  bookValue: string | null;
  reason: string;
}

let ensured = false;
export async function ensureImportReportTables(): Promise<void> {
  if (ensured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS import_report (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      sheet text NOT NULL,
      file_name text,
      uploaded_by text,
      uploaded_at timestamptz NOT NULL DEFAULT now(),
      raw_rows integer,
      processed integer,
      counts jsonb NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE TABLE IF NOT EXISTS import_report_line (
      id bigserial PRIMARY KEY,
      report_id uuid NOT NULL REFERENCES import_report(id) ON DELETE CASCADE,
      kind text NOT NULL,
      row_number integer,
      vin text,
      stock text,
      sheet_column text,
      sheet_value text,
      book_value text,
      reason text NOT NULL,
      fixed_at timestamptz,
      fixed_by text
    );
    CREATE INDEX IF NOT EXISTS idx_import_report_line_report ON import_report_line(report_id, kind);
    -- the page the upload is on and the permission that may see its report (STOCK_DATA's came first, before these)
    ALTER TABLE import_report ADD COLUMN IF NOT EXISTS page text;
    ALTER TABLE import_report ADD COLUMN IF NOT EXISTS permission text;
  `);
  ensured = true;
}

export async function saveImportReport(input: {
  sheet: string;
  page?: string | null;
  permission?: string | null;
  fileName: string | null;
  by: string | null;
  rawRows: number;
  processed: number;
  lines: ReportLine[];
}): Promise<string> {
  await ensureImportReportTables();
  const counts = emptyCounts();
  for (const l of input.lines) counts[l.kind] += 1;
  return db.transaction(async (trx) => {
    const [row] = await trx("import_report")
      .insert({ sheet: input.sheet, page: input.page ?? null, permission: input.permission ?? null, file_name: input.fileName, uploaded_by: input.by, raw_rows: input.rawRows, processed: input.processed, counts })
      .returning("id");
    const id: string = typeof row === "object" ? row.id : row;
    const values = input.lines.map((l) => ({
      report_id: id,
      kind: l.kind,
      row_number: l.rowNumber,
      vin: l.vin,
      stock: l.stock,
      sheet_column: l.column,
      sheet_value: l.sheetValue,
      book_value: l.bookValue,
      reason: l.reason,
    }));
    for (let i = 0; i < values.length; i += 500) await trx("import_report_line").insert(values.slice(i, i + 500));
    return id;
  });
}

// the permission a report is seen with (STOCK_DATA reports from before the column have none)
export const reportPermission = (r: { permission?: string | null }) => r.permission || "vehicles.upload_stock_data";

// After an upload: keep its report and give the route what to add to its answer ({ reportId, reportCounts }). Never
// throws: an upload that worked is not turned into an error because its report could not be saved.
export async function reportImport(
  req: Request,
  opts: { sheet: string; page: string; permission: string },
  rawRows: number | null | undefined,
  processed: number | null | undefined,
  lines: ReportLine[],
): Promise<{ reportId?: string; reportSheet: string; reportCounts: Record<ReportKind, number> }> {
  const reportCounts = emptyCounts();
  for (const l of lines) reportCounts[l.kind] += 1;
  try {
    const reportId = await saveImportReport({
      ...opts,
      fileName: req.file?.originalname || null,
      by: req.user?.email ?? null,
      rawRows: rawRows ?? lines.length,
      processed: processed ?? 0,
      lines,
    });
    return { reportId, reportSheet: opts.sheet, reportCounts };
  } catch (error) {
    console.error(`Failed to save the import report for ${opts.sheet}`, error);
    return { reportSheet: opts.sheet, reportCounts };
  }
}

export async function listImportReports(req: Request) {
  await ensureImportReportTables();
  const rows = await db("import_report as r")
    .orderBy("r.uploaded_at", "desc")
    .limit(200)
    .select(
      "r.id", "r.sheet", "r.page", "r.permission", "r.file_name", "r.uploaded_by", "r.uploaded_at", "r.raw_rows", "r.processed", "r.counts",
      db.raw("(select count(*)::int from import_report_line l where l.report_id = r.id and l.fixed_at is null and l.kind <> 'blank') as open_lines"),
    );
  return rows.filter((r: { permission: string | null }) => can(req, reportPermission(r)));
}

export async function getImportReport(id: string) {
  await ensureImportReportTables();
  const report = await db("import_report").where({ id }).first();
  if (!report) return null;
  const lines = await db("import_report_line")
    .where({ report_id: id })
    .orderByRaw("case kind when 'skipped' then 0 when 'unreadable' then 1 when 'kept' then 2 else 3 end, row_number nulls last, id")
    .select("id", "kind", "row_number", "vin", "stock", "sheet_column", "sheet_value", "book_value", "reason", "fixed_at", "fixed_by");
  return { report, lines };
}

export async function setLineFixed(reportId: string, lineId: number, fixed: boolean, by: string | null) {
  await ensureImportReportTables();
  return db("import_report_line")
    .where({ report_id: reportId, id: lineId })
    .update(fixed ? { fixed_at: db.fn.now(), fixed_by: by } : { fixed_at: null, fixed_by: null })
    .returning(["id", "vin", "sheet_column", "reason"]);
}

const KIND_LABEL: Record<string, string> = {
  skipped: "Row not imported",
  unmatched: "Car not in the book",
  unreadable: "Could not be read",
  kept: "Not changed",
  blank: "Blank in the sheet",
};

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// The report as a CSV to send on: one line per thing not taken, with the why.
export function importReportCsv(
  lines: { kind: string; row_number: number | null; vin: string | null; stock: string | null; sheet_column: string | null; sheet_value: string | null; book_value: string | null; reason: string; fixed_at: Date | null; fixed_by: string | null }[],
): string {
  const head = ["What", "Sheet row", "VIN", "Stock #", "Column", "In the sheet", "In Stock Data", "Why", "Fixed"];
  const body = lines.map((l) =>
    [
      KIND_LABEL[l.kind] ?? l.kind,
      l.row_number,
      l.vin,
      l.stock,
      l.sheet_column,
      l.sheet_value,
      l.book_value,
      l.reason,
      l.fixed_at ? `${new Date(l.fixed_at).toISOString().slice(0, 10)}${l.fixed_by ? ` by ${l.fixed_by}` : ""}` : "",
    ]
      .map(csvCell)
      .join(","),
  );
  return [head.join(","), ...body].join("\r\n") + "\r\n";
}
