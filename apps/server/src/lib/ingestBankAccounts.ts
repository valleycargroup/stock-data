import { parseSheet } from "./csvSheet";
import db from "./db";
import { ensureBankAccountTables } from "./schema";
import type { ReportLine } from "./importReport";

// Real ingestion paths for BANK_ACCOUNTS (a small, fully-replaceable
// reference list - 12 rows in the 17 Sept export) and CFAS_BALANCES (a
// genuine daily time series, one row per account per day), replacing
// scripts/import-bank-accounts.js's manual, insert-only run.
//
// bank_account: whole-table replace on each upload - it's a reference list
// ("the current set of accounts"), not an event log, so delete-then-insert
// is simpler and more correct than trying to diff/upsert a dozen rows.
// cfas_balance: upserts by (balance_date, account) - confirmed against the
// real export that this composite is a genuine unique key (109 rows, 109
// distinct combinations, zero collisions), so a later day's file adds new
// rows and a re-upload of the same day is a no-op rather than a duplicate.
//
// Each returns `report`: the rows and values it did not take, and why (lib/importReport.ts).

function money(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(String(v).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function dateOf(v: string | undefined): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

const cell = (row: Record<string, string>, col: string): string | null => (row[col] ?? "").trim() || null;
const hasAnything = (row: Record<string, string>) => Object.values(row).some((v) => (v ?? "").trim());

export interface BankAccountsResult {
  accountsReplaced: number;
  balanceRows: number;
  balanceInserted: number;
  balanceUpdated: number;
}

export async function ingestBankAccountsCsv(csvText: string): Promise<{ rawRows: number; accountsReplaced: number; report: ReportLine[] }> {
  await ensureBankAccountTables();

  const rows: Record<string, string>[] = parseSheet(csvText, { columns: true });
  const report: ReportLine[] = [];
  rows.forEach((r, i) => {
    if (!cell(r, "ACCOUNT NAME") && hasAnything(r)) {
      report.push({
        kind: "skipped",
        rowNumber: i + 2,
        vin: null,
        stock: null,
        column: "ACCOUNT NAME",
        sheetValue: null,
        bookValue: null,
        reason: `No ACCOUNT NAME${cell(r, "BANK") ? ` (bank ${cell(r, "BANK")})` : ""}: an account is kept by its name.`,
      });
    }
  });
  const validRows = rows.filter((r) => (r["ACCOUNT NAME"] || "").trim());

  const accountRows = validRows.map((row) => ({
    entity: row["ENTITY"]?.trim() || null,
    bank: row["BANK"]?.trim() || null,
    account_name: row["ACCOUNT NAME"]?.trim() || null,
    purpose: row["PURPOSE"]?.trim() || null,
    last_four: row["LAST FOUR"]?.trim() || null,
    active: (row["ACTIVE"] || "").trim().toUpperCase() !== "NO",
    note: row["NOTE"]?.trim() || null,
  }));

  await db.transaction(async (trx) => {
    await trx("bank_account").del();
    if (accountRows.length) await trx("bank_account").insert(accountRows);
  });

  return { rawRows: rows.length, accountsReplaced: accountRows.length, report };
}

export async function ingestCfasBalancesCsv(csvText: string): Promise<{
  rawRows: number;
  validRows: number;
  inserted: number;
  updated: number;
  report: ReportLine[];
}> {
  await ensureBankAccountTables();

  const rows: Record<string, string>[] = parseSheet(csvText, { columns: true });
  const report: ReportLine[] = [];
  const base = { vin: null, stock: null, bookValue: null };
  rows.forEach((r, i) => {
    const rowNumber = i + 2;
    if (!hasAnything(r)) return;
    const account = cell(r, "ACCOUNT");
    const balance = cell(r, "BALANCE");
    if (!account) {
      report.push({ ...base, kind: "skipped", rowNumber, column: "ACCOUNT", sheetValue: null, reason: "No ACCOUNT: a balance belongs to an account." });
      return;
    }
    if (!balance) {
      report.push({ ...base, kind: "skipped", rowNumber, column: "BALANCE", sheetValue: null, reason: `No BALANCE for ${account}.` });
      return;
    }
    if (money(r["BALANCE"]) === null) {
      report.push({ ...base, kind: "skipped", rowNumber, column: "BALANCE", sheetValue: balance, reason: `Not an amount the upload can read, so the balance for ${account} was not taken.` });
      return;
    }
    // the row is still loaded, but with no date it belongs to no day
    if (cell(r, "DATE") && !dateOf(r["DATE"])) {
      report.push({ ...base, kind: "unreadable", rowNumber, column: "DATE", sheetValue: cell(r, "DATE"), reason: `Not a date the upload can read; the balance for ${account} was saved with no day.` });
    } else if (!cell(r, "DATE")) {
      report.push({ ...base, kind: "unreadable", rowNumber, column: "DATE", sheetValue: null, reason: `No DATE; the balance for ${account} was saved with no day.` });
    }
  });
  const validRows = rows.filter((r) => (r["ACCOUNT"] || "").trim() && money(r["BALANCE"]) !== null);

  let inserted = 0;
  let updated = 0;

  for (const row of validRows) {
    const balanceDate = dateOf(row["DATE"]);
    const account = row["ACCOUNT"].trim();
    const values = {
      balance_date: balanceDate,
      account,
      balance: money(row["BALANCE"]),
      source: row["SOURCE"]?.trim() || null,
    };

    const existing = await db("cfas_balance").where({ balance_date: balanceDate, account }).first();
    if (existing) {
      await db("cfas_balance").where({ id: existing.id }).update(values);
      updated += 1;
    } else {
      await db("cfas_balance").insert(values);
      inserted += 1;
    }
  }

  return { rawRows: rows.length, validRows: validRows.length, inserted, updated, report };
}
