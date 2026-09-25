import { Router } from "express";
import db from "../lib/db";
import { ensureBankAccountTables } from "../lib/schema";

const router = Router();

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
    const totalCash = latest.reduce((s, r) => s + Number(r.balance), 0);
    const asOf = allBalances[0]?.balance_date ?? null;

    return res.json({
      success: true,
      data: {
        accounts,
        latestBalances: latest.map((r) => ({
          account: r.account,
          balance: Number(r.balance),
          balance_date: r.balance_date,
          source: r.source,
        })),
        totalCash,
        asOf,
      },
    });
  } catch (error) {
    console.error("Failed to build accounts summary", error);
    return res.status(500).json({ success: false, message: "Failed to build accounts summary" });
  }
});

export default router;
