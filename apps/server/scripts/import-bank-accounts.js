// One-off import of BANK_ACCOUNTS (reference table) and CFAS_BALANCES
// (daily per-account balance) into `bank_account` / `cfas_balance`.
//   node scripts/import-bank-accounts.js "<export-dir>"

const fs = require("fs");
const path = require("path");
const { parse } = require("csv-parse/sync");
const knex = require("knex");

const exportDir = process.argv[2];
if (!exportDir) {
  console.error("Usage: node scripts/import-bank-accounts.js <export-dir>");
  process.exit(1);
}

const db = knex({
  client: "pg",
  connection: {
    host: "localhost",
    port: 5436,
    user: "stockdata_user",
    password: "stockdata_dev_password",
    database: "stockdata_db",
  },
});

function money(v) {
  if (!v) return null;
  const n = Number(String(v).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function dateOf(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function readCsv(file) {
  const p = path.join(exportDir, file);
  if (!fs.existsSync(p)) return [];
  return parse(fs.readFileSync(p, "utf8"), { columns: true, skip_empty_lines: true });
}

async function main() {
  await db.raw(`
    CREATE TABLE IF NOT EXISTS bank_account (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      entity text,
      bank text,
      account_name text,
      purpose text,
      last_four text,
      active boolean NOT NULL DEFAULT true,
      note text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS cfas_balance (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      balance_date date NOT NULL,
      account text NOT NULL,
      balance numeric(14,2) NOT NULL,
      source text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_cfas_balance_date ON cfas_balance(balance_date);
  `);

  const accounts = readCsv("Stock_Data_BANK_ACCOUNTS_.csv").filter((r) => (r["ACCOUNT NAME"] || "").trim());
  const accountRows = accounts.map((row) => ({
    entity: row["ENTITY"]?.trim() || null,
    bank: row["BANK"]?.trim() || null,
    account_name: row["ACCOUNT NAME"]?.trim() || null,
    purpose: row["PURPOSE"]?.trim() || null,
    last_four: row["LAST FOUR"]?.trim() || null,
    active: (row["ACTIVE"] || "").trim().toUpperCase() !== "NO",
    note: row["NOTE"]?.trim() || null,
  }));
  if (accountRows.length) await db("bank_account").insert(accountRows);

  const balances = readCsv("Stock_Data_CFAS_BALANCES_.csv").filter(
    (r) => (r["ACCOUNT"] || "").trim() && money(r["BALANCE"]) !== null,
  );
  const balanceRows = balances.map((row) => ({
    balance_date: dateOf(row["DATE"]),
    account: row["ACCOUNT"].trim(),
    balance: money(row["BALANCE"]),
    source: row["SOURCE"]?.trim() || null,
  }));
  const chunkSize = 200;
  for (let i = 0; i < balanceRows.length; i += chunkSize) {
    await db("cfas_balance").insert(balanceRows.slice(i, i + chunkSize));
  }

  console.log(`Inserted ${accountRows.length} bank accounts, ${balanceRows.length} CFAS balance rows.`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
