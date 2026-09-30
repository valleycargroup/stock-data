import { parse } from "csv-parse/sync";
import db from "./db";
import { ensureBankAccountTables } from "./schema";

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

export interface BankAccountsResult {
  accountsReplaced: number;
  balanceRows: number;
  balanceInserted: number;
  balanceUpdated: number;
}

export async function ingestBankAccountsCsv(csvText: string): Promise<{ accountsReplaced: number }> {
  await ensureBankAccountTables();

  const rows: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });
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

  return { accountsReplaced: accountRows.length };
}

export async function ingestCfasBalancesCsv(csvText: string): Promise<{
  rawRows: number;
  validRows: number;
  inserted: number;
  updated: number;
}> {
  await ensureBankAccountTables();

  const rows: Record<string, string>[] = parse(csvText, { columns: true, skip_empty_lines: true });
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

  return { rawRows: rows.length, validRows: validRows.length, inserted, updated };
}
