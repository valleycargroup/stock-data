import db from "./db";
import { ensureCfasTables } from "./schema";

// What the company owes Darren for the use of his money. A port of the
// interest ledger in Darren's 30 Sept face (stock-data-face-09-30.html,
// `M.cfasInt`), rule for rule. His words are quoted where a rule is not
// obvious, because every one of them was got wrong once before it was right.
//
// THE RATE. 13% a year, accrued daily on the balance outstanding that day,
// invoiced monthly. ("Thirteen percent a month" meant thirteen percent,
// billed every month: at 13% a month one floored car would cost more than
// three times its gross.) The ledger starts 1 September 2026, when the line
// was close to zero; everything before that is carried elsewhere.
//
// THE BASE is everything inside the facility, whichever form it is in:
//   cash sitting in a CFAS bank account, plus
//   money out in a car CFAS funded and has not been paid back on.
// Darren, 15 Sep 2026: "Anything sitting in the account cash wise or paid
// for inventory is the 13%." So moving money between the two sides changes
// nothing - a repayment settles cars and raises cash by the same amount -
// and the company's own accounts (operating, retail, deposits) never count.
//
// TIMING. Bank balances are start-of-day, so both movements show up the
// morning after:
//   a car joins the base the day AFTER its CFAS PMT date (the draw is still
//   in that morning's cash), and
//   stays in it through its PAID FOR DATE, the cash taking over next morning.
// A day with no balance file takes the NEXT file's balance, not the last
// one (a weekend holds what Monday opens with); only at the live edge, with
// no later file yet, is the last balance carried forward. A day before the
// first file ever sent is unknown, not zero, and is counted as such.
//
// THE THREE REGISTERS each fill a blank and never overwrite a value keyed
// in the book, and every car one of them fills is named so the sheet gets
// corrected at source:
//   cfas_funded   gives a car a CFAS PMT date the sheet left blank
//   cfas_settled  gives a car a PAID FOR DATE the sheet left blank
//   cfas_capital  Darren's own money in or out of the facility, so a rise in
//                 cash is not mistaken for a repayment nobody keyed
// They are applied here, in the calculation only. vehicle.paid_for_at stays
// what the book said, so the Buy Center pay gate is not moved by a register.
//
// One difference from the face: it ran the ledger to the book's as-of date,
// capped at the day the export was pulled, or to the newest balance if that
// was later. No pull date is recorded here, so the ledger runs to the newest
// balance (never past today), falling back to the newest date in the book.

export const CFAS_RATE = 0.13;
export const CFAS_START = "2026-09-01";
const SWING_FLOOR = 1000;
const DAY_MS = 86400000;

const dayOf = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
const isoOf = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);
const up = (v: string | null | undefined): string => (v || "").trim().toUpperCase();

interface Loan {
  stock: string;
  vin: string;
  amount: number;
  from: number;
  to: number | null;
}

export interface CfasFill {
  stock: string;
  vin: string;
  date: string;
  amount: number;
  how: string | null;
  source: string | null;
}

export interface CfasDay {
  date: string;
  cash: number;
  // reported: a balance was sent for the day. carried: none sent, taken from
  // the next file (or the last one at the live edge). unknown: no balance
  // has ever been sent for a day this early.
  state: "reported" | "carried" | "unknown";
  carriedFrom: string | null;
  inventory: number;
  base: number;
  interest: number;
}

export interface CfasMonth {
  month: string;
  days: number;
  daysInMonth: number;
  avgCash: number;
  avgInventory: number;
  avgBase: number;
  open: number;
  close: number;
  peak: number;
  interest: number;
  draws: number;
  drawAmount: number;
  daysWithoutBalance: number;
  unknownDays: number;
}

export interface CfasSwing {
  date: string;
  since: string;
  days: number;
  cashChange: number;
  repaid: number;
  drawn: number;
  capital: number;
  unexplained: number;
  repaidCars: string[];
  drawnCars: string[];
  capitalNote: string;
}

export interface CfasInterest {
  live: boolean;
  rate: number;
  start: string;
  through: string | null;
  totalInterest: number;
  // Cars CFAS funded that have no paid-for date, as of `through`.
  openCars: number;
  openAmount: number;
  cash: number;
  base: number;
  carriedDays: number;
  unknownDays: number;
  months: CfasMonth[];
  daily: CfasDay[];
  swings: CfasSwing[];
  fundedFromRegister: CfasFill[];
  settledFromRegister: CfasFill[];
  capital: { date: string; amount: number; account: string | null; who: string | null; note: string | null }[];
}

export async function computeCfasInterest(today: Date = new Date()): Promise<CfasInterest> {
  await ensureCfasTables();

  const vehicles: {
    vin: string;
    stock_number: string | null;
    purchase_price: string | null;
    funded: string | null;
    paid_for: string | null;
    newest: string | null;
  }[] = await db("vehicle").select(
    "vin",
    "stock_number",
    "purchase_price",
    db.raw("to_char(cfas_funded_at, 'YYYY-MM-DD') as funded"),
    db.raw("to_char(paid_for_at, 'YYYY-MM-DD') as paid_for"),
    db.raw("to_char(greatest(purchase_date, sale_date, delivered_at, dealer_paid_at), 'YYYY-MM-DD') as newest"),
  );
  const balances: { day: string; account: string; balance: string }[] = await db("cfas_balance").select(
    db.raw("to_char(balance_date, 'YYYY-MM-DD') as day"),
    "account",
    "balance",
  );
  const accounts: { account_name: string | null; purpose: string | null }[] = await db("bank_account").select(
    "account_name",
    "purpose",
  );
  const fundedRows: { stock_number: string | null; vin: string | null; day: string; amount: string | null; how: string | null; source: string | null }[] =
    await db("cfas_funded").select("stock_number", "vin", db.raw("to_char(funded_date, 'YYYY-MM-DD') as day"), "amount", "how", "source");
  const settledRows: { stock_number: string | null; vin: string | null; day: string; amount: string | null; how: string | null; source: string | null }[] =
    await db("cfas_settled").select("stock_number", "vin", db.raw("to_char(paid_date, 'YYYY-MM-DD') as day"), "amount", "how", "source");
  const capitalRows: { day: string; amount: string; account: string | null; who: string | null; note: string | null }[] =
    await db("cfas_capital").select(db.raw("to_char(capital_date, 'YYYY-MM-DD') as day"), "amount", "account", "who", "note").orderBy("capital_date");

  // Which accounts belong to the facility: read from the bank register, so
  // adding a CFAS account is a row in a file and a rename cannot silently
  // move money between categories. The name is only the fallback when no
  // register is loaded.
  const cfasAccounts = new Set(accounts.filter((a) => up(a.purpose) === "CFAS").map((a) => up(a.account_name)).filter(Boolean));
  const isCfasAccount = (name: string): boolean => (cfasAccounts.size ? cfasAccounts.has(up(name)) : /^CFAS\b/.test(up(name)));

  const cashByDay = new Map<number, number>();
  for (const b of balances) {
    const day = dayOf(b.day);
    if (!cashByDay.has(day)) cashByDay.set(day, 0);
    if (isCfasAccount(b.account)) cashByDay.set(day, (cashByDay.get(day) || 0) + Number(b.balance));
  }

  // A register row is keyed by stock number, or by VIN when it has none; a
  // car is looked up by its stock number first, then its VIN.
  const registerOf = <T extends { stock_number: string | null; vin: string | null }>(rows: T[]): Map<string, T> => {
    const map = new Map<string, T>();
    for (const r of rows) {
      const key = up(r.stock_number) || up(r.vin);
      if (key) map.set(key, r);
    }
    return map;
  };
  const funded = registerOf(fundedRows);
  const settled = registerOf(settledRows);

  const loans: Loan[] = [];
  const fundedFromRegister: CfasFill[] = [];
  const settledFromRegister: CfasFill[] = [];
  let newestInBook: number | null = null;
  const todayDay = Math.floor(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / DAY_MS);

  for (const v of vehicles) {
    if (v.newest) {
      const n = dayOf(v.newest);
      if (n <= todayDay && (newestInBook === null || n > newestInBook)) newestInBook = n;
    }
    const stock = up(v.stock_number);
    const vin = up(v.vin);
    const amount = Number(v.purchase_price) || 0;

    let paidFor = v.paid_for;
    if (!paidFor) {
      const rec = settled.get(stock) || settled.get(vin);
      if (rec) {
        paidFor = rec.day;
        settledFromRegister.push({ stock, vin, date: rec.day, amount, how: rec.how || "CFAS repayment", source: rec.source });
      }
    }
    let draw = v.funded;
    if (!draw) {
      const rec = funded.get(stock) || funded.get(vin);
      if (rec) {
        draw = rec.day;
        fundedFromRegister.push({ stock, vin, date: rec.day, amount, how: rec.how, source: rec.source });
      }
    }
    if (!draw || !amount) continue;
    loans.push({ stock, vin, amount, from: dayOf(draw), to: paidFor ? dayOf(paidFor) : null });
  }

  const begin = dayOf(CFAS_START);
  let end: number | null = null;
  for (const day of cashByDay.keys()) if (day <= todayDay && (end === null || day > end)) end = day;
  if (end === null) end = newestInBook;

  const empty: CfasInterest = {
    live: false,
    rate: CFAS_RATE,
    start: CFAS_START,
    through: null,
    totalInterest: 0,
    openCars: 0,
    openAmount: 0,
    cash: 0,
    base: 0,
    carriedDays: 0,
    unknownDays: 0,
    months: [],
    daily: [],
    swings: [],
    fundedFromRegister,
    settledFromRegister,
    capital: capitalRows.map((c) => ({ date: c.day, amount: Number(c.amount), account: c.account, who: c.who, note: c.note })),
  };
  if (end === null || end < begin) return empty;

  // What came off and what went on, by the morning it reaches the bank, so
  // a cash move can be checked against the cars and not taken on trust.
  const add = (map: Map<number, number>, day: number, amount: number) => map.set(day, (map.get(day) || 0) + amount);
  const note = (map: Map<number, string[]>, day: number, text: string) => map.set(day, [...(map.get(day) || []), text]);
  const repayDay = new Map<number, number>();
  const drawDay = new Map<number, number>();
  const repayCars = new Map<number, string[]>();
  const drawCars = new Map<number, string[]>();
  const inventory = new Map<number, number>();

  for (const loan of loans) {
    const lands = loan.to !== null ? loan.to + 1 : null;
    if (lands !== null && lands <= end) {
      add(repayDay, lands, loan.amount);
      note(repayCars, lands, `${loan.stock} ${loan.amount}`);
    }
    const leaves = loan.from + 1;
    if (leaves >= begin && leaves <= end) {
      add(drawDay, leaves, loan.amount);
      note(drawCars, leaves, `${loan.stock} ${loan.amount}`);
    }
    const stop = loan.to !== null ? loan.to + 1 : end + 1;
    for (let day = Math.max(loan.from + 1, begin); day < stop && day <= end; day += 1) add(inventory, day, loan.amount);
  }

  const daily: CfasDay[] = [];
  const months = new Map<string, CfasMonth & { sumCash: number; sumInv: number; sumBase: number }>();
  let carriedDays = 0;
  let unknownDays = 0;
  let haveAny = false;
  let lastCash = 0;
  let lastFrom: number | null = null;

  for (let day = begin; day <= end; day += 1) {
    let cash = 0;
    let state: CfasDay["state"] = "unknown";
    let carriedFrom: number | null = null;
    if (cashByDay.has(day)) {
      state = "reported";
      haveAny = true;
      cash = cashByDay.get(day) || 0;
      lastCash = cash;
      lastFrom = day;
    } else if (haveAny) {
      state = "carried";
      carriedDays += 1;
      let next: number | null = null;
      for (let j = day + 1; j <= end; j += 1) {
        if (cashByDay.has(j)) {
          next = j;
          break;
        }
      }
      if (next !== null) {
        cash = cashByDay.get(next) || 0;
        carriedFrom = next;
      } else {
        cash = lastCash;
        carriedFrom = lastFrom;
      }
    } else {
      unknownDays += 1;
    }

    const inv = inventory.get(day) || 0;
    const base = cash + inv;
    const interest = (base * CFAS_RATE) / 365;
    const iso = isoOf(day);
    daily.push({ date: iso, cash, state, carriedFrom: carriedFrom !== null ? isoOf(carriedFrom) : null, inventory: inv, base, interest });

    const key = iso.slice(0, 7);
    if (!months.has(key)) {
      const [y, m] = key.split("-").map(Number);
      months.set(key, {
        month: key,
        days: 0,
        daysInMonth: new Date(Date.UTC(y, m, 0)).getUTCDate(),
        avgCash: 0,
        avgInventory: 0,
        avgBase: 0,
        open: base,
        close: base,
        peak: 0,
        interest: 0,
        draws: 0,
        drawAmount: 0,
        daysWithoutBalance: 0,
        unknownDays: 0,
        sumCash: 0,
        sumInv: 0,
        sumBase: 0,
      });
    }
    const month = months.get(key)!;
    month.days += 1;
    month.sumCash += cash;
    month.sumInv += inv;
    month.sumBase += base;
    month.interest += interest;
    month.close = base;
    month.peak = Math.max(month.peak, base);
    if (state !== "reported") month.daysWithoutBalance += 1;
    if (state === "unknown") month.unknownDays += 1;
  }

  for (const loan of loans) {
    if (loan.from < begin) continue;
    const month = months.get(isoOf(loan.from).slice(0, 7));
    if (month) {
      month.draws += 1;
      month.drawAmount += loan.amount;
    }
  }

  const capDay = new Map<number, number>();
  const capWho = new Map<number, string[]>();
  for (const c of capitalRows) {
    const day = dayOf(c.day);
    add(capDay, day, Number(c.amount));
    note(capWho, day, `${c.who || "added"} ${Number(c.amount)}${c.note ? ` — ${c.note}` : ""}`);
  }

  // DOES THE CASH MATCH THE CARS? Darren, 23 Sep 2026: "are you catching the
  // paid inventory coming down as the cash grows." One-sided on purpose: a
  // repayment must show up as cash in a CFAS account, a draw need not (the
  // facility often pays the seller direct), so a draw is shown as context
  // and never scored. Compared reported day to reported day, summing what
  // happened across the gap - comparing neighbouring days hid a Friday
  // movement behind the weekend. What is left over is cash that moved with
  // no car and no capital to explain it: named, never adjusted.
  const swings: CfasSwing[] = [];
  const reported = daily.map((d, i) => (d.state === "reported" ? i : -1)).filter((i) => i >= 0);
  for (let r = 1; r < reported.length; r += 1) {
    const previous = daily[reported[r - 1]];
    const current = daily[reported[r]];
    let repaid = 0;
    let drawn = 0;
    let capital = 0;
    const repaidList: string[] = [];
    const drawnList: string[] = [];
    const capitalNotes: string[] = [];
    for (let q = reported[r - 1] + 1; q <= reported[r]; q += 1) {
      const day = begin + q;
      repaid += repayDay.get(day) || 0;
      drawn += drawDay.get(day) || 0;
      capital += capDay.get(day) || 0;
      repaidList.push(...(repayCars.get(day) || []));
      drawnList.push(...(drawCars.get(day) || []));
      capitalNotes.push(...(capWho.get(day) || []));
    }
    const cashChange = current.cash - previous.cash;
    const unexplained = cashChange - repaid - capital;
    if (Math.abs(unexplained) < SWING_FLOOR) continue;
    swings.push({
      date: current.date,
      since: previous.date,
      days: reported[r] - reported[r - 1],
      cashChange,
      repaid,
      drawn,
      capital,
      unexplained,
      repaidCars: repaidList,
      drawnCars: drawnList,
      capitalNote: capitalNotes.join(" · "),
    });
  }

  const monthRows: CfasMonth[] = Array.from(months.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map(({ sumCash, sumInv, sumBase, ...m }) => ({
      ...m,
      avgCash: m.days ? sumCash / m.days : 0,
      avgInventory: m.days ? sumInv / m.days : 0,
      avgBase: m.days ? sumBase / m.days : 0,
    }));

  const open = loans.filter((l) => l.to === null && l.from <= end!);
  const last = daily[daily.length - 1];

  return {
    ...empty,
    live: true,
    through: isoOf(end),
    totalInterest: monthRows.reduce((s, m) => s + m.interest, 0),
    openCars: open.length,
    openAmount: open.reduce((s, l) => s + l.amount, 0),
    cash: last.cash,
    base: last.base,
    carriedDays,
    unknownDays,
    months: monthRows,
    daily,
    swings,
  };
}
