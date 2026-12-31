import db from "./db";
import { ensureBankAccountTables } from "./schema";
import { bookAsOf } from "./dealerStatements";

// The Accounts tab's daily balances grid and its two tiles, from Darren's 17 Sept face
// (source/part4j_accounts.js and the M.cfCash block of part2_engine.js), with his 30 Sept change that a
// DEPOSIT line is money landing in an account already counted, not a balance.
//
//   grid           = one row per day a balance file was loaded, newest first; one column per account.
//                    A blank cell means no figure was sent that day, never a zero.
//   total sent     = every figure on that day, deposits included (Darren kept this so the grid adds up
//                    to what Michelle sent); cash on hand leaves the deposit lines out.
//   days of balances = how many days the balance files cover; "behind the book" = days between the
//                    newest balance and the newest date in the book (sale, paid, purchase, delivered),
//                    the book's date capped at today.
//   overdrawn      = accounts whose latest reported balance is below zero, shown as it came in.

const DAY = 86400000;
const iso = (d: unknown): string => {
  const x = d instanceof Date ? d : new Date(String(d));
  return x.toISOString().slice(0, 10);
};

export async function dailyBalances() {
  await ensureBankAccountTables();
  const [rows, accounts, bookNewest] = await Promise.all([
    db("cfas_balance").select("balance_date", "account", "balance").orderBy("balance_date", "desc"),
    db("bank_account").select("account_name", "purpose"),
    bookAsOf(),
  ]);

  const purposeByName = new Map<string, string>();
  for (const a of accounts) {
    if (a.account_name) purposeByName.set(String(a.account_name).trim().toUpperCase(), String(a.purpose || "").trim().toUpperCase());
  }
  // Same rule as the Accounts summary: the register's purpose first, the name only as a fallback.
  const purposeOf = (account: string): string => {
    const name = account.trim().toUpperCase();
    const registered = purposeByName.get(name);
    if (registered !== undefined) return registered;
    if (/DEPOSIT/.test(name)) return "DEPOSIT";
    if (/CFAS/.test(name)) return "CFAS";
    return "";
  };

  const names = Array.from(new Set(rows.map((r) => String(r.account)))).sort();
  const byDay = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const d = iso(r.balance_date);
    const cells = byDay.get(d) || {};
    cells[r.account] = Number(r.balance);
    byDay.set(d, cells);
  }
  const days = Array.from(byDay.keys()).sort().reverse();
  const columns = names.map((name) => {
    const purpose = purposeOf(name);
    return { account: name, purpose: purpose || null, isDeposit: purpose === "DEPOSIT", isCfas: purpose === "CFAS" };
  });
  const isDeposit = new Map(columns.map((c) => [c.account, c.isDeposit]));

  const grid = days.map((date) => {
    const cells = byDay.get(date)!;
    let totalSent = 0;
    let cashOnHand = 0;
    let reported = 0;
    const out: Record<string, number | null> = {};
    for (const n of names) {
      const v = cells[n];
      if (v === undefined) {
        out[n] = null;
        continue;
      }
      out[n] = v;
      totalSent += v;
      if (!isDeposit.get(n)) cashOnHand += v;
      reported += 1;
    }
    return { date, cells: out, totalSent, cashOnHand, reported };
  });

  // Latest reported figure per account, for the overdrawn tile.
  const latest = names.map((n) => {
    const day = days.find((d) => byDay.get(d)![n] !== undefined)!;
    return { account: n, balance: byDay.get(day)![n], date: day };
  });
  const overdrawn = latest.filter((a) => a.balance < 0);
  // Days in the grid when any account was below zero (shown under the tile, for history).
  const daysBelowZero = grid.filter((r) => Object.values(r.cells).some((v) => v !== null && v < 0)).length;

  const newest = days[0] ?? null;
  const behind = newest && bookNewest ? Math.max(0, Math.round((Date.parse(bookNewest) - Date.parse(newest)) / DAY)) : null;

  return {
    columns,
    grid,
    daysOfBalances: days.length,
    oldest: days[days.length - 1] ?? null,
    newest,
    bookNewest,
    behind,
    overdrawn,
    daysBelowZero,
  };
}
