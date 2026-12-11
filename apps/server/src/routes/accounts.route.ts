import { Router } from "express";
import multer from "multer";
import db from "../lib/db";
import { ensureBankAccountTables } from "../lib/schema";
import { ingestBankAccountsCsv, ingestCfasBalancesCsv } from "../lib/ingestBankAccounts";
import { ingestCfasCapitalCsv, ingestCfasFundedCsv, ingestCfasSettledCsv } from "../lib/ingestCfasFeeds";
import { computeCfasInterest } from "../lib/cfasInterest";
import { dailyBalances } from "../lib/dailyBalances";

import { requirePermission } from "../middleware/requireAuth";
import { sheetErrorMessage } from "../lib/csvSheet";
import { reportImport } from "../lib/importReport";

// each upload keeps a report of what it did not take, and why (Import Reports, lib/importReport.ts)
const ACCOUNTS_REPORT = { page: "Accounts", permission: "accounts.upload" };
const router = Router();
// every upload on Accounts (bank accounts, CFAS balances, CFAS funded / settled / capital)
router.use("/import", requirePermission("accounts.upload"));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Real ingestion paths for BANK_ACCOUNTS and CFAS_BALANCES (see
// lib/ingestBankAccounts.ts), replacing scripts/import-bank-accounts.js's
// manual run. The mount gate in app.ts already limits this router to
// full_admin.
router.post("/import/bank-accounts", upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const { report, ...result } = await ingestBankAccountsCsv(req.file.buffer.toString("utf8"));
    const kept = await reportImport(req, { ...ACCOUNTS_REPORT, sheet: "BANK_ACCOUNTS" }, result.rawRows, result.accountsReplaced, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest BANK_ACCOUNTS CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

router.post("/import/cfas-balances", upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const { report, ...result } = await ingestCfasBalancesCsv(req.file.buffer.toString("utf8"));
    const kept = await reportImport(req, { ...ACCOUNTS_REPORT, sheet: "CFAS_BALANCES" }, result.rawRows, result.validRows, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest CFAS_BALANCES CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

// The three CFAS registers from Darren's 30 Sept face (see
// lib/ingestCfasFeeds.ts). Each upload is the whole register.
const CFAS_FEEDS = {
  "cfas-funded": { name: "CFAS_FUNDED", ingest: ingestCfasFundedCsv },
  "cfas-settled": { name: "CFAS_SETTLED", ingest: ingestCfasSettledCsv },
  "cfas-capital": { name: "CFAS_CAPITAL", ingest: ingestCfasCapitalCsv },
} as const;

for (const [path, feed] of Object.entries(CFAS_FEEDS)) {
  router.post(`/import/${path}`, upload.single("file"), async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
    }
    try {
      const { report, ...result } = await feed.ingest(req.file.buffer.toString("utf8"));
      const kept = await reportImport(req, { ...ACCOUNTS_REPORT, sheet: feed.name }, result.rawRows, result.loaded, report);
      return res.json({ success: true, data: { ...result, ...kept } });
    } catch (error) {
      console.error(`Failed to ingest ${feed.name} CSV`, error);
      return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
    }
  });
}

// The 13%-a-year interest ledger on the CFAS facility: cash in the CFAS
// accounts plus cars CFAS funded and has not been paid back on, day by day
// from 1 September 2026. All the rules are in lib/cfasInterest.ts.
router.get("/cfas-interest", async (_req, res) => {
  try {
    return res.json({ success: true, data: await computeCfasInterest() });
  } catch (error) {
    console.error("Failed to build CFAS interest ledger", error);
    return res.status(500).json({ success: false, message: "Failed to build CFAS interest ledger" });
  }
});

// Darren's daily balances grid (day x account) with the days-of-balances and
// overdrawn tiles. Rules in lib/dailyBalances.ts.
router.get("/daily-balances", async (_req, res) => {
  try {
    return res.json({ success: true, data: await dailyBalances() });
  } catch (error) {
    console.error("Failed to build daily balances", error);
    return res.status(500).json({ success: false, message: "Failed to build daily balances" });
  }
});

// CFAS cash in the bank, latest balance per account. The interest ledger
// is its own endpoint, above.
router.get("/summary", async (_req, res) => {
  try {
    await ensureBankAccountTables();

    const accounts = await db("bank_account").select("*").orderBy("entity");
    const allBalances = await db("cfas_balance").select("*").orderBy("balance_date", "desc");

    const latestByAccount = new Map<string, (typeof allBalances)[number]>();
    for (const row of allBalances) {
      if (!latestByAccount.has(row.account)) latestByAccount.set(row.account, row);
    }
    const latest = Array.from(latestByAccount.values()).sort((a, b) => Number(b.balance) - Number(a.balance));
    const asOf = allBalances[0]?.balance_date ?? null;

    // Purpose is read from the bank register, not guessed from the account
    // name - "a rename must not silently move money between categories"
    // (Darren's 30 Sept face). The name is only the fallback for an account
    // the register doesn't list.
    const purposeByName = new Map<string, string>();
    for (const a of accounts) {
      if (a.account_name) purposeByName.set(String(a.account_name).trim().toUpperCase(), String(a.purpose || "").trim().toUpperCase());
    }
    const purposeOf = (account: string): string => {
      const name = account.trim().toUpperCase();
      const registered = purposeByName.get(name);
      if (registered !== undefined) return registered;
      if (/DEPOSIT/.test(name)) return "DEPOSIT";
      if (/CFAS/.test(name)) return "CFAS";
      return "";
    };

    // A DEPOSIT line is not a balance. Darren, 14 Sep 2026: "Today's deposits
    // are irrelevant, that'll land in tomorrow's balance on VBAA." It is money
    // on its way into an account already being counted (DEPOSIT FWB and FIRST
    // WESTERN BANK VBAA are the same ....8120), so adding it in counts the
    // same dollars twice. Shown beside cash on hand, never inside it.
    const balances = latest.map((r) => {
      const purpose = purposeOf(r.account);
      return {
        account: r.account,
        balance: Number(r.balance),
        balance_date: r.balance_date,
        source: r.source,
        purpose: purpose || null,
        isDeposit: purpose === "DEPOSIT",
      };
    });
    const totalCash = balances.reduce((s, b) => s + (b.isDeposit ? 0 : b.balance), 0);
    const depositTotal = balances.reduce((s, b) => s + (b.isDeposit ? b.balance : 0), 0);
    const cfasCash = balances.reduce((s, b) => s + (b.purpose === "CFAS" ? b.balance : 0), 0);

    return res.json({
      success: true,
      data: {
        accounts,
        latestBalances: balances,
        totalCash,
        depositTotal,
        cfasCash,
        asOf,
      },
    });
  } catch (error) {
    console.error("Failed to build accounts summary", error);
    return res.status(500).json({ success: false, message: "Failed to build accounts summary" });
  }
});

export default router;
