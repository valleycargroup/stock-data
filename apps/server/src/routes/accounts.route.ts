import { Router } from "express";
import multer from "multer";
import db from "../lib/db";
import { ensureBankAccountTables } from "../lib/schema";
import { ingestBankAccountsCsv, ingestCfasBalancesCsv } from "../lib/ingestBankAccounts";

const router = Router();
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
    const result = await ingestBankAccountsCsv(req.file.buffer.toString("utf8"));
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Failed to ingest BANK_ACCOUNTS CSV", error);
    return res.status(500).json({ success: false, message: "Failed to ingest CSV" });
  }
});

router.post("/import/cfas-balances", upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const result = await ingestCfasBalancesCsv(req.file.buffer.toString("utf8"));
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Failed to ingest CFAS_BALANCES CSV", error);
    return res.status(500).json({ success: false, message: "Failed to ingest CSV" });
  }
});

// CFAS cash in the bank, latest balance per account. The 13%-annualized
// interest calculation (base = CFAS cash + CFAS-funded inventory
// outstanding) is NOT computed here - see VB-821's deferred list.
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
