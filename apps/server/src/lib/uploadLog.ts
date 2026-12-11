import db from "./db";
import { ensureActivityTables } from "./activityLog";

// Rules & Data Check > "Every input, and when it was pulled" (Darren's MANIFEST: FILE, SOURCE, PULLED). Each sheet
// Stock Data takes in, where it comes from (his MANIFEST's SOURCE), and when it was last uploaded, by whom, with
// the file name and what the upload did. Every successful upload is already kept in the Activity change log
// (change_event, by lib/activityLog.ts), so this reads it from there; nothing new is recorded. Darren's README:
// never infer freshness from the dates inside a file, only from when it was pulled.
//
// The change log only exists since 18 Nov 2026: a sheet last uploaded before then shows "not recorded".

export interface UploadSheet {
  file: string; // Darren's tab name
  source: string; // where it comes from (his MANIFEST)
  page: string; // where its Import button is
  paths: string[]; // the upload route(s)
}

export const UPLOAD_SHEETS: UploadSheet[] = [
  { file: "STOCK_DATA", source: "Spreadsheet upload", page: "Vehicles", paths: ["/api/vehicles/import"] },
  { file: "Wholesale commission (STOCK_DATA)", source: "Spreadsheet upload", page: "Buyers & Sellers", paths: ["/api/reps/import"] },
  { file: "BUY_CENTER_COMM", source: "Spreadsheet upload", page: "Buy Center", paths: ["/api/buy-center/import"] },
  { file: "PDI", source: "Spreadsheet upload", page: "Recon", paths: ["/api/recon/import/pdi"] },
  { file: "RETAIL_PDI", source: "Spreadsheet upload", page: "Recon", paths: ["/api/recon/import/retail_pdi"] },
  { file: "IN_TRANS", source: "Spreadsheet upload", page: "Transport", paths: ["/api/transport/import/transport_in"] },
  { file: "OUT_TRANS", source: "Spreadsheet upload", page: "Transport", paths: ["/api/transport/import/transport_out"] },
  { file: "KICKED_TRANS", source: "Spreadsheet upload", page: "Transport", paths: ["/api/transport/import/kicked_trans"] },
  { file: "AUCTION (D2D)", source: "Spreadsheet upload", page: "Dealer to Dealer", paths: ["/api/d2d/import"] },
  { file: "CHECK_STATUS", source: "Michelle's sheet", page: "Dealers", paths: ["/api/dealers/import/check-status"] },
  { file: "TITLES_SHIPPED", source: "auction email", page: "Titles", paths: ["/api/titles/import/shipped"] },
  { file: "TITLE_PRESENT", source: "auction email", page: "Titles", paths: ["/api/titles/import/present"] },
  { file: "TITLES_IN_HOUSE", source: "the certificates", page: "Titles", paths: ["/api/titles/import/in-house"] },
  { file: "TITLE_NOTES", source: "read from email", page: "Titles", paths: ["/api/titles/import/notes"] },
  { file: "DRIVEWAY", source: "the driveway register", page: "Titles", paths: ["/api/driveway/import"] },
  { file: "BANK_ACCOUNTS", source: "the daily payment email", page: "Accounts", paths: ["/api/accounts/import/bank-accounts"] },
  { file: "CFAS_BALANCES", source: "the daily payment email", page: "Accounts", paths: ["/api/accounts/import/cfas-balances"] },
  { file: "CFAS_FUNDED", source: "the daily payment email", page: "Accounts", paths: ["/api/accounts/import/cfas-funded"] },
  { file: "CFAS_SETTLED", source: "the daily payment email", page: "Accounts", paths: ["/api/accounts/import/cfas-settled"] },
  { file: "CFAS_CAPITAL", source: "the daily payment email", page: "Accounts", paths: ["/api/accounts/import/cfas-capital"] },
  { file: "LEAD_SOURCE", source: "Register file", page: "Rules & Data Check", paths: ["/api/rules/lead-source/import"] },
  { file: "DELIVERED", source: "Owner by message", page: "Rules & Data Check", paths: ["/api/rules/delivered/import"] },
];

export interface UploadRow {
  file: string;
  source: string;
  page: string;
  lastAt: string | null;
  by: string | null;
  fileName: string | null;
  result: Record<string, number> | null;
  uploads: number;
}

export async function lastUploads(): Promise<{ rows: UploadRow[]; loggedSince: string | null }> {
  await ensureActivityTables();
  const paths = UPLOAD_SHEETS.flatMap((s) => s.paths);
  const latest: { path: string; occurred_at: Date; user_name: string | null; user_email: string | null; detail: Record<string, any> }[] = await db("change_event") // eslint-disable-line @typescript-eslint/no-explicit-any
    .distinctOn("path")
    .whereIn("path", paths)
    .orderBy("path")
    .orderBy("occurred_at", "desc")
    .select("path", "occurred_at", "user_name", "user_email", "detail");
  const counts: { path: string; n: string }[] = await db("change_event").whereIn("path", paths).groupBy("path").select("path", db.raw("count(*) as n"));
  const first = await db("change_event").min({ at: "occurred_at" }).first();
  const byPath = new Map(latest.map((l) => [l.path, l]));
  const nBy = new Map(counts.map((c) => [c.path, Number(c.n)]));
  const rows = UPLOAD_SHEETS.map((s) => {
    const hits = s.paths.map((p) => byPath.get(p)).filter((x): x is NonNullable<typeof x> => !!x);
    hits.sort((a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime());
    const h = hits[0];
    return {
      file: s.file,
      source: s.source,
      page: s.page,
      lastAt: h ? new Date(h.occurred_at).toISOString() : null,
      by: h ? h.user_name || h.user_email : null,
      fileName: h?.detail?.file?.name ?? null,
      result: h?.detail?.result ?? null,
      uploads: s.paths.reduce((t, p) => t + (nBy.get(p) || 0), 0),
    };
  });
  return { rows, loggedSince: first?.at ? new Date(first.at).toISOString() : null };
}
