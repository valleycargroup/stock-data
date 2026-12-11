import { parse } from "csv-parse/sync";

// Every sheet upload reads its CSV through here (2026-12-11).
//
// LINE ENDINGS. csv-parse, left to itself, takes the line ending of the FIRST line and uses only that one. A sheet
// exported with CRLF endings that then had rows added in an editor that writes LF read those LF rows as one long
// row: the second row's cells ran on as extra cells of the first, and the sheets that allow ragged rows dropped them
// without a word (found by the test run: two added transport lines read as one). Here a row may end in CRLF, LF or
// a lone CR, mixed in one file; a line break inside quotes stays part of the cell.
//
// COLUMN COUNT. A row with MORE filled cells than the heading row can't be put in the right columns (two rows run
// together, or a stray comma): the whole upload is refused, naming the rows, before anything in the book changes.
// A row with FEWER cells than the heading keeps each sheet's old rule: the sheets that always allowed it
// (`shortRows: "blank"`) read the missing cells as blank, the others refuse it the same way.

export const RECORD_DELIMITERS = ["\r\n", "\n", "\r"];

export class SheetFormatError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "SheetFormatError";
  }
}

type ColumnsOption = true | string[] | ((header: string[]) => (string | null | undefined | false)[]);

export interface SheetOptions {
  columns: ColumnsOption;
  // trim spaces around every cell
  trim?: boolean;
  // what a row with fewer cells than the heading row does: "blank" = the missing cells are blank, "refuse" = refused
  shortRows?: "blank" | "refuse";
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// The sheet as rows of cells (no heading handling), with the same line-ending rule. For sheets laid out by hand.
export function parseGrid(csvText: string, opts: { trim?: boolean } = {}): string[][] {
  return parse(csvText, { bom: true, record_delimiter: RECORD_DELIMITERS, relax_column_count: true, skip_empty_lines: true, trim: !!opts.trim });
}

// The sheet as one object per row, keyed by the heading row (or the names `columns` gives).
export function parseSheet(csvText: string, opts: SheetOptions): Record<string, string>[] {
  let grid: { record: string[]; info: { lines: number } }[];
  try {
    grid = parse(csvText, {
      bom: true,
      record_delimiter: RECORD_DELIMITERS,
      relax_column_count: true,
      skip_empty_lines: true,
      trim: !!opts.trim,
      info: true,
    });
  } catch (e) {
    // csv-parse's own message names the line (an opening quote in the middle of a cell, a quote never closed)
    throw new SheetFormatError(`The file could not be read as a CSV sheet: ${e instanceof Error ? e.message : String(e)}. Nothing was loaded.`);
  }
  if (!grid.length) return [];
  const header = grid[0].record;
  const names: (string | null | undefined | false)[] =
    opts.columns === true ? header : Array.isArray(opts.columns) ? opts.columns : opts.columns(header);
  const width = Math.max(header.length, names.length);

  const tooLong: string[] = [];
  const tooShort: string[] = [];
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < grid.length; i++) {
    const { record, info } = grid[i];
    if (record.length > width && record.slice(width).some((c) => String(c ?? "").trim() !== "")) {
      tooLong.push(`line ${info.lines} has ${record.length} cells`);
      continue;
    }
    if (record.length < width && opts.shortRows !== "blank") {
      tooShort.push(`line ${info.lines} has ${record.length} cells`);
      continue;
    }
    const row: Record<string, string> = {};
    for (let j = 0; j < names.length && j < record.length; j++) {
      const name = names[j];
      if (name === null || name === undefined || name === false) continue;
      row[String(name)] = record[j];
    }
    rows.push(row);
  }
  if (tooLong.length || tooShort.length) {
    const bad = [...tooLong, ...tooShort];
    const shown = bad.slice(0, 5).join("; ") + (bad.length > 5 ? `; and ${bad.length - 5} more` : "");
    throw new SheetFormatError(
      `${plural(bad.length, "row does", "rows do")} not have the same number of columns as the heading row (${width}): ${shown}. ` +
        `Nothing was loaded. Look for two rows run together or a stray comma, fix the file and upload it again.`,
    );
  }
  return rows;
}

// For an upload route's catch: a sheet the reader refused is answered 400 with its message; anything else is null.
export function sheetErrorMessage(error: unknown): string | null {
  return error instanceof SheetFormatError ? error.message : null;
}
