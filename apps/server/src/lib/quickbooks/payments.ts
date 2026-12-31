// QuickBooks -> Stock Data: payment dates (read-only on the QuickBooks side).
//
// WHAT IT READS (every pull, the transactions dated in the last N days, Settings "Look back"):
//   money out  Check / Expense / card payment (Purchase), Bill payment (and the bills it pays)
//   money in   Received payment (and the invoices it pays), Sales receipt, Deposit lines not already a received payment
// Each is split into parts: one per bill or invoice a payment pays, one per expense or deposit line that names a car,
// otherwise the whole transaction. A part is matched to a car by the text QuickBooks has on it (memo, reference /
// check number, line descriptions, the bill's or invoice's own text): a full VIN, the stock number, or a VIN's last 8.
// Failing those, a VIN's last 7 or last 6 (the buy centers write "D59610 JAY AZ" for ...LED59610), but only for a car
// bought (money out) or sold (money in) within SHORT_TAIL_DAYS of the payment: a 6-digit number alone is too common.
//
// WHAT COUNTS
//   Seller payment (money out) -> the date we paid for the car (vehicle.paid_for_at)
//     It posts to one of the accounts picked in Settings as "paying a seller". With none picked yet: its amount is the
//     car's purchase price (within $1). A bill with money still owing waits. Paid before the car was bought: to check.
//   Dealer payment (money in) -> the date the dealer paid us (vehicle.dealer_paid_at)
//     A received payment on an invoice that names the car, once that invoice is paid in full; any other money in that
//     names a sold car counts when its amount is the sale price, the sale price plus the buy fee, or the sale price
//     less the fee (the Auction pays out the sale price less its fee: on the real books, Sept-Dec 2026, most of its
//     deposit lines are the sale price less $95 / $300 / $350). With no fee in the book, up to MAX_FEE less counts.
//   The date written is the latest counting payment for the car (the day it was paid in full).
//
// WHO WINS (the same promise as the CRM's "Paid the seller now"): QuickBooks fills a blank date and keeps a date it set
// itself up to date (and takes it off again if the payment is voided or deleted). A date someone set by hand, the
// spreadsheet or another app set is never replaced by itself: the payment is listed "to check" with both dates, and a
// person's "Use it" writes it. Nothing is written while Settings "Write payment dates from QuickBooks" is off; the
// QuickBooks page still shows what would happen.
import db from "../db";
import { getSetting } from "../appSettings";
import { baseVin } from "../vin";
import { ensureVehicleChangeTables, ensureVehiclePayrollColumns } from "../schema";
import { earlierSales } from "../carResale";
import { fieldSources, recordChanges, type Change } from "../vehicleChanges";
import { companyInfo, query } from "./client";
import { getConnection, setCompanyName } from "./connection";
import { ensureQuickBooksTables } from "./schema";

export type Field = "paid_for_at" | "dealer_paid_at";
export type Status = "counts" | "check" | "skipped" | "not_matched" | "ignored" | "gone";

export interface Part {
  key: string;
  entity: string;
  txnId: string;
  kind: string;
  direction: "out" | "in";
  docNumber: string | null;
  txnDate: string | null;
  amount: number;
  party: string | null;
  memo: string;
  accounts: { id: string; name: string }[];
  // money in paid against an invoice: what is still owed on it (0 = paid in full); null for anything else
  invoiceBalance: number | null;
  // money out paying a bill: what is still owed on the bill; null for anything else
  billBalance: number | null;
}

export interface Car {
  id: string;
  vin: string;
  stock_number: string | null;
  purchase_date: string | null;
  sale_date: string | null;
  purchase_price: number | null;
  sale_price: number | null;
  buy_fee: number | null;
  paid_for_at: string | null;
  dealer_paid_at: string | null;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
const money = (n: number | null) => (n === null ? "—" : `$${n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`);
const near = (a: number, b: number | null) => b !== null && Math.abs(a - b) < 1;
const clip = (s: string, n = 600) => (s.length > n ? s.slice(0, n) + "…" : s);

// ── Reading QuickBooks ─────────────────────────────────────────────────────────

const texts = (...xs: unknown[]) =>
  xs
    .flat()
    .map((x) => (x === null || x === undefined ? "" : String(x).trim()))
    .filter(Boolean)
    .join(" | ");

function expenseAccounts(lines: any[] | undefined): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  for (const l of lines || []) {
    const ref = l?.AccountBasedExpenseLineDetail?.AccountRef;
    if (ref?.value) out.push({ id: String(ref.value), name: String(ref.name || ref.value) });
  }
  return out;
}

async function byIds(entity: string, ids: string[]): Promise<Map<string, any>> {
  const out = new Map<string, any>();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const rows = await query(entity, `Id in (${chunk.map((id) => `'${id.replace(/'/g, "")}'`).join(", ")})`);
    for (const r of rows) out.set(String(r.Id), r);
  }
  return out;
}

const PURCHASE_KIND: Record<string, string> = { Check: "Check", CreditCard: "Card payment", Cash: "Expense" };

export async function readParts(since: string): Promise<Part[]> {
  const where = `TxnDate >= '${since}'`;
  const [purchases, billPayments, payments, receipts, deposits] = await Promise.all([
    query("Purchase", where),
    query("BillPayment", where),
    query("Payment", where),
    query("SalesReceipt", where),
    query("Deposit", where),
  ]);
  const bills = await byIds(
    "Bill",
    billPayments.flatMap((bp: any) => (bp.Line || []).flatMap((l: any) => (l.LinkedTxn || []).filter((t: any) => t.TxnType === "Bill").map((t: any) => String(t.TxnId)))),
  );
  const invoices = await byIds(
    "Invoice",
    payments.flatMap((p: any) => (p.Line || []).flatMap((l: any) => (l.LinkedTxn || []).filter((t: any) => t.TxnType === "Invoice").map((t: any) => String(t.TxnId)))),
  );

  const parts: Part[] = [];
  const base = (entity: string, t: any, kind: string, direction: "out" | "in", party: unknown) => ({
    entity,
    txnId: String(t.Id),
    kind,
    direction,
    docNumber: t.DocNumber ? String(t.DocNumber) : t.PaymentRefNum ? String(t.PaymentRefNum) : null,
    txnDate: t.TxnDate || null,
    party: party ? String(party) : null,
    invoiceBalance: null,
    billBalance: null,
  });

  for (const t of purchases) {
    if (t.Credit === true) continue; // a refund / credit card credit is not a payment
    const kind = PURCHASE_KIND[t.PaymentType] || "Expense";
    const head = texts(t.PrivateNote, t.DocNumber);
    const lines = (t.Line || []).filter((l: any) => Number(l.Amount) !== 0);
    // one part per line when the lines name cars on their own; otherwise the whole expense
    if (lines.length > 1 && lines.some((l: any) => l.Description)) {
      lines.forEach((l: any, i: number) => {
        parts.push({
          ...base("Purchase", t, kind, "out", t.EntityRef?.name),
          key: `Purchase:${t.Id}:${l.Id ?? i}`,
          amount: Number(l.Amount) || 0,
          memo: clip(texts(l.Description, head)),
          accounts: expenseAccounts([l]),
        });
      });
    } else {
      parts.push({
        ...base("Purchase", t, kind, "out", t.EntityRef?.name),
        key: `Purchase:${t.Id}`,
        amount: Number(t.TotalAmt) || 0,
        memo: clip(texts(head, lines.map((l: any) => l.Description))),
        accounts: expenseAccounts(lines),
      });
    }
  }

  for (const t of billPayments) {
    const kind = t.PayType === "CreditCard" ? "Bill payment (card)" : "Bill payment";
    let any = false;
    for (const l of t.Line || []) {
      for (const link of (l.LinkedTxn || []).filter((x: any) => x.TxnType === "Bill")) {
        const bill = bills.get(String(link.TxnId));
        any = true;
        parts.push({
          ...base("BillPayment", t, kind, "out", t.VendorRef?.name),
          key: `BillPayment:${t.Id}:Bill:${link.TxnId}`,
          amount: Number(l.Amount) || 0,
          memo: clip(texts(bill?.PrivateNote, bill?.DocNumber ? `Bill ${bill.DocNumber}` : null, (bill?.Line || []).map((x: any) => x.Description), t.PrivateNote, t.DocNumber)),
          accounts: expenseAccounts(bill?.Line),
          billBalance: bill ? Number(bill.Balance) || 0 : null,
        });
      }
    }
    if (!any) {
      parts.push({
        ...base("BillPayment", t, kind, "out", t.VendorRef?.name),
        key: `BillPayment:${t.Id}`,
        amount: Number(t.TotalAmt) || 0,
        memo: clip(texts(t.PrivateNote, t.DocNumber)),
        accounts: [],
      });
    }
  }

  for (const t of payments) {
    let any = false;
    for (const l of t.Line || []) {
      for (const link of (l.LinkedTxn || []).filter((x: any) => x.TxnType === "Invoice")) {
        const inv = invoices.get(String(link.TxnId));
        any = true;
        parts.push({
          ...base("Payment", t, "Received payment", "in", t.CustomerRef?.name),
          key: `Payment:${t.Id}:Invoice:${link.TxnId}`,
          amount: Number(l.Amount) || 0,
          memo: clip(
            texts(
              inv?.DocNumber ? `Invoice ${inv.DocNumber}` : null,
              inv?.PrivateNote,
              inv?.CustomerMemo?.value,
              (inv?.Line || []).map((x: any) => x.Description),
              t.PrivateNote,
              t.PaymentRefNum,
            ),
          ),
          accounts: [],
          invoiceBalance: inv ? Number(inv.Balance) || 0 : null,
        });
      }
    }
    if (!any) {
      parts.push({
        ...base("Payment", t, "Received payment", "in", t.CustomerRef?.name),
        key: `Payment:${t.Id}`,
        amount: Number(t.TotalAmt) || 0,
        memo: clip(texts(t.PrivateNote, t.PaymentRefNum)),
        accounts: [],
      });
    }
  }

  for (const t of receipts) {
    parts.push({
      ...base("SalesReceipt", t, "Sales receipt", "in", t.CustomerRef?.name),
      key: `SalesReceipt:${t.Id}`,
      amount: Number(t.TotalAmt) || 0,
      memo: clip(texts(t.PrivateNote, t.CustomerMemo?.value, t.DocNumber, (t.Line || []).map((x: any) => x.Description))),
      accounts: [],
    });
  }

  for (const t of deposits) {
    (t.Line || []).forEach((l: any, i: number) => {
      // a line that deposits a received payment is that payment again: it is read as the payment
      if ((l.LinkedTxn || []).length) return;
      if (!(Number(l.Amount) > 0)) return;
      const d = l.DepositLineDetail || {};
      parts.push({
        ...base("Deposit", t, "Deposit", "in", d.Entity?.name),
        key: `Deposit:${t.Id}:${l.Id ?? i}`,
        amount: Number(l.Amount) || 0,
        memo: clip(texts(l.Description, d.CheckNum ? `Check ${d.CheckNum}` : null, t.PrivateNote)),
        accounts: d.AccountRef?.value ? [{ id: String(d.AccountRef.value), name: String(d.AccountRef.name || d.AccountRef.value) }] : [],
      });
    });
  }
  return parts;
}

// ── Matching a part to a car ───────────────────────────────────────────────────

export interface CarIndex {
  byBase: Map<string, Car[]>;
  byStock: Map<string, Car[]>;
  byLast8: Map<string, Car[]>;
  byLast7: Map<string, Car[]>;
  byLast6: Map<string, Car[]>;
  byId: Map<string, Car>;
}

// A VIN's last 7 / last 6 names a car only when its purchase (money out) or sale (money in) is this close to the payment.
export const SHORT_TAIL_DAYS = 30;
// Money in with no fee in the book: the sale price less up to this much still counts.
export const MAX_FEE = 600;
const SHORT_TAILS = ["last 7 of the VIN", "last 6 of the VIN"];

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
};

export function indexCars(cars: Car[]): CarIndex {
  const idx: CarIndex = { byBase: new Map(), byStock: new Map(), byLast8: new Map(), byLast7: new Map(), byLast6: new Map(), byId: new Map() };
  for (const c of cars) {
    idx.byId.set(c.id, c);
    const b = baseVin(c.vin);
    push(idx.byBase, b, c);
    if (b.length === 17) {
      push(idx.byLast8, b.slice(-8), c);
      push(idx.byLast7, b.slice(-7), c);
      push(idx.byLast6, b.slice(-6), c);
    }
    const s = (c.stock_number || "").trim().toUpperCase();
    if (s.length >= 4) push(idx.byStock, s, c);
  }
  return idx;
}

const dayNo = (d: string) => Math.floor(Date.parse(d + "T00:00:00Z") / 86400000);

// The base VINs a part's text names, and how (a VIN beats a stock number beats a VIN's last 8 beats its last 7 / 6).
// A last 7 / last 6 only names a car bought (money out) or sold (money in) within SHORT_TAIL_DAYS of `date`.
export function carsNamed(
  text: string,
  idx: CarIndex,
  near?: { date: string | null; direction: "out" | "in" },
): { bases: string[]; by: string | null } {
  const tokens = text.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const found: Record<string, Set<string>> = {
    VIN: new Set(),
    "stock number": new Set(),
    "last 8 of the VIN": new Set(),
    "last 7 of the VIN": new Set(),
    "last 6 of the VIN": new Set(),
  };
  const closeEnough = (c: Car) => {
    if (!near?.date) return false;
    const when = near.direction === "out" ? c.purchase_date : c.sale_date;
    return !!when && Math.abs(dayNo(near.date) - dayNo(when)) <= SHORT_TAIL_DAYS;
  };
  for (const t of tokens) {
    if (t.length >= 17) {
      const b = baseVin(t);
      if (idx.byBase.has(b)) found.VIN.add(b);
    }
    if (/\d/.test(t)) {
      for (const c of idx.byStock.get(t) || []) found["stock number"].add(baseVin(c.vin));
      if (t.length === 8) for (const c of idx.byLast8.get(t) || []) found["last 8 of the VIN"].add(baseVin(c.vin));
      if (t.length === 7) for (const c of idx.byLast7.get(t) || []) if (closeEnough(c)) found["last 7 of the VIN"].add(baseVin(c.vin));
      if (t.length === 6) for (const c of idx.byLast6.get(t) || []) if (closeEnough(c)) found["last 6 of the VIN"].add(baseVin(c.vin));
    }
  }
  for (const by of ["VIN", "stock number", "last 8 of the VIN", ...SHORT_TAILS]) if (found[by].size) return { bases: [...found[by]], by };
  return { bases: [], by: null };
}

// One VIN can be two rows (a buyback "BB" row): the one the payment belongs to by its date.
function pickRow(rows: Car[], field: Field, date: string | null): Car {
  const key = field === "paid_for_at" ? "purchase_date" : "sale_date";
  const sorted = [...rows].sort((a, b) => String(a[key] || "").localeCompare(String(b[key] || "")));
  const before = sorted.filter((r) => r[key] && (!date || r[key]! <= date));
  return before[before.length - 1] || sorted[sorted.length - 1];
}

export interface Decision {
  vehicleId: string | null;
  matchedBy: string | null;
  field: Field | null;
  status: Status;
  reason: string;
  onChosenAccount: boolean;
}

const FIELD_WORDS: Record<Field, string> = { paid_for_at: "the date we paid for the car", dealer_paid_at: "the date the dealer paid us" };
const OWNER_WORDS: Record<string, string> = {
  hand: "set by hand",
  csv: "from the spreadsheet",
  crm: "from the CRM",
  auction: "from the Auction",
  fleet_command: "from Fleet Command",
};

// What a part means for the book. `owners` = vehicle id -> field -> who set it (vehicle_field_source).
export function decide(
  part: Part,
  idx: CarIndex,
  sellerAccounts: Set<string>,
  owners: Map<string, Map<string, string>>,
  pinnedVehicleId: string | null,
): Decision {
  const field: Field = part.direction === "out" ? "paid_for_at" : "dealer_paid_at";
  const onChosenAccount = part.direction === "out" && part.accounts.some((a) => sellerAccounts.has(a.id));
  const out = (status: Status, reason: string, car: Car | null = null, by: string | null = null): Decision => ({
    vehicleId: car?.id ?? null,
    matchedBy: by,
    field: car ? field : null,
    status,
    reason,
    onChosenAccount,
  });
  if (!(part.amount > 0)) return out("skipped", "Voided or $0.");

  let car: Car | null = null;
  let by: string | null = null;
  if (pinnedVehicleId) {
    car = idx.byId.get(pinnedVehicleId) || null;
    by = "picked by hand";
    if (!car) return out("not_matched", "The car picked for it is no longer in the book.");
  } else {
    const named = carsNamed(part.memo, idx, { date: part.txnDate, direction: part.direction });
    if (!named.bases.length) {
      // money out that is not on a seller account is somebody else's bill: not listed
      if (part.direction === "out" && !onChosenAccount) return out("skipped", "Names no car and is not on a seller-payment account.");
      return out("not_matched", "Names no car in the book (no VIN, stock number or last 8 of a VIN; no last 6 or 7 of a car bought or sold within 30 days).");
    }
    if (named.bases.length > 1) return out("check", `Names ${named.bases.length} cars (${named.bases.join(", ")}). Pick the one it paid for.`);
    car = pickRow(idx.byBase.get(named.bases[0])!, field, part.txnDate);
    by = named.by;
  }

  const date = part.txnDate;
  if (part.direction === "out") {
    if (sellerAccounts.size && !onChosenAccount && !pinnedVehicleId) {
      return out("skipped", `Not on a seller-payment account (${part.accounts.map((a) => a.name).join(", ") || "no account"}).`, car, by);
    }
    if (!sellerAccounts.size && !near(part.amount, num(car.purchase_price)) && !pinnedVehicleId) {
      return out("skipped", `${money(part.amount)} is not the purchase price (${money(num(car.purchase_price))}), and no seller-payment account is picked in Settings.`, car, by);
    }
    if (part.billBalance !== null && part.billBalance > 0.005) return out("check", `The bill still has ${money(part.billBalance)} owing.`, car, by);
    if (car.purchase_date && date && date < car.purchase_date && !pinnedVehicleId) return out("check", `Paid ${date}, before the car was bought (${car.purchase_date}).`, car, by);
  } else {
    if (!car.sale_date) return out("check", "The car is not sold in the book.", car, by);
    if (date && date < car.sale_date && !pinnedVehicleId) return out("check", `Paid ${date}, before the car was sold (${car.sale_date}).`, car, by);
    if (part.invoiceBalance !== null) {
      if (part.invoiceBalance > 0.005) return out("check", `The invoice still has ${money(part.invoiceBalance)} owing.`, car, by);
    } else if (!pinnedVehicleId) {
      const sale = num(car.sale_price);
      const fee = num(car.buy_fee);
      const withFee = sale === null ? null : sale + (fee ?? 0);
      const lessFee = sale === null || !fee ? null : sale - fee;
      // no fee in the book: the sale price less a fee of up to MAX_FEE (the Auction's deposits)
      const lessUnknownFee = sale !== null && !fee && part.amount < sale && sale - part.amount <= MAX_FEE + 0.005;
      if (!near(part.amount, sale) && !near(part.amount, withFee) && !near(part.amount, lessFee) && !lessUnknownFee) {
        const also = fee ? `, ${money(withFee)} with the fee or ${money(lessFee)} less it` : `, or up to ${money(MAX_FEE)} less`;
        return out("check", `${money(part.amount)} is not the sale price (${money(sale)}${sale === null ? "" : also}).`, car, by);
      }
    }
  }

  // the car's date now, and who set it
  const current = car[field];
  const owner = owners.get(car.id)?.get(field);
  if (current === date) return out("counts", `Already ${FIELD_WORDS[field]}.`, car, by);
  if (owner === "quickbooks" || pinnedVehicleId) return out("counts", `Sets ${FIELD_WORDS[field]} to ${date}.`, car, by);
  if ((owner === "hand" || owner === "override") && current === null) return out("check", `Someone marked the car not paid yet by hand; QuickBooks says ${date}.`, car, by);
  if (current === null) return out("counts", `Fills ${FIELD_WORDS[field]}: ${date}.`, car, by);
  return out("check", `The car already has ${current} (${OWNER_WORDS[owner ?? "csv"] ?? owner}); QuickBooks says ${date}.`, car, by);
}

// ── A pull ─────────────────────────────────────────────────────────────────────

async function loadCars(): Promise<Car[]> {
  await ensureVehiclePayrollColumns();
  const rows = await db("vehicle").select(
    "id",
    "vin",
    "stock_number",
    "purchase_price",
    "sale_price",
    "buy_fee",
    db.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
    db.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"),
    db.raw("to_char(paid_for_at, 'YYYY-MM-DD') as paid_for_at"),
    db.raw("to_char(dealer_paid_at, 'YYYY-MM-DD') as dealer_paid_at"),
  );
  return rows.map((r) => ({ ...r, purchase_price: num(r.purchase_price), sale_price: num(r.sale_price), buy_fee: num(r.buy_fee) }));
}

export async function sellerAccountIds(): Promise<Set<string>> {
  await ensureQuickBooksTables();
  return new Set((await db("qb_account_choice").where({ kind: "seller" }).pluck("account_id")).map(String));
}

const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

let running = false;

export interface PullResult {
  found: number;
  counts: number;
  toCheck: number;
  notMatched: number;
  written: number;
  writing: boolean;
}

export async function pullQuickBooks(by: string): Promise<PullResult> {
  if (running) throw new Error("A QuickBooks pull is already running.");
  running = true;
  await ensureQuickBooksTables();
  await ensureVehicleChangeTables();
  const run = (await db("qb_run").insert({ run_by: by }).returning("id"))[0];
  const runId: string = typeof run === "object" ? run.id : run;
  try {
    const conn = await getConnection();
    if (!conn) throw new Error("QuickBooks is not connected.");
    if (!conn.company_name) {
      const info = await companyInfo().catch(() => null);
      if (info?.CompanyName) await setCompanyName(String(info.CompanyName));
    }
    const lookback = Math.max(7, Math.min(730, Number(await getSetting("qbLookbackDays")) || 90));
    const since = daysAgo(lookback);
    const parts = await readParts(since);
    const result = await evaluateAndWrite(parts, since, by, runId);
    await db("qb_run").where({ id: runId }).update({
      finished_at: db.fn.now(),
      ok: true,
      found: result.found,
      written: result.written,
      to_check: result.toCheck,
      not_matched: result.notMatched,
    });
    return result;
  } catch (e) {
    await db("qb_run").where({ id: runId }).update({ finished_at: db.fn.now(), ok: false, error: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally {
    running = false;
  }
}

// Saves what each part means, then (with the switch on) writes the dates. Also used by Use it / Ignore, with no new
// parts, to apply a person's decision straight away.
export async function evaluateAndWrite(parts: Part[] | null, since: string | null, by: string, runId: string | null): Promise<PullResult> {
  const [cars, sellerAccounts] = await Promise.all([loadCars(), sellerAccountIds()]);
  const idx = indexCars(cars);
  const owners = await fieldSources(db, ["paid_for_at", "dealer_paid_at"]);
  const writing = !!(await getSetting("qbWriteDates"));

  await db.transaction(async (trx) => {
    const saved = new Map<string, any>((await trx("qb_payment").select("key", "status", trx.raw("to_char(txn_date, 'YYYY-MM-DD') as txn_day"))).map((r) => [r.key, r]));
    if (parts) {
      const seen = new Set(parts.map((p) => p.key));
      for (const p of parts) {
        const prev = saved.get(p.key);
        const row = {
          key: p.key,
          entity: p.entity,
          txn_id: p.txnId,
          kind: p.kind,
          direction: p.direction,
          doc_number: p.docNumber,
          txn_date: p.txnDate,
          amount: p.amount,
          party: p.party,
          memo: p.memo,
          accounts: JSON.stringify(p.accounts),
          last_seen_at: trx.fn.now(),
        };
        if (prev) await trx("qb_payment").where({ key: p.key }).update({ ...row, status: prev.status === "gone" ? "skipped" : prev.status });
        else await trx("qb_payment").insert({ ...row, status: "skipped" });
      }
      // gone from QuickBooks (deleted, or its date moved out of the window): stops counting
      if (since) {
        const goneKeys = [...saved.values()].filter((r) => !seen.has(r.key) && r.status !== "gone" && r.txn_day && r.txn_day >= since).map((r) => r.key);
        for (let i = 0; i < goneKeys.length; i += 500) {
          await trx("qb_payment").whereIn("key", goneKeys.slice(i, i + 500)).update({ status: "gone", reason: "No longer in QuickBooks (deleted or voided).", vehicle_id: null, field: null });
        }
      }
    }

    // decide every part that is not ignored / gone
    const rows = await trx("qb_payment").whereNotIn("status", ["ignored", "gone"]).select("*", trx.raw("to_char(txn_date, 'YYYY-MM-DD') as txn_day"));
    const freshByKey = new Map((parts ?? []).map((p) => [p.key, p]));
    for (const r of rows) {
      const part: Part = {
        key: r.key,
        entity: r.entity,
        txnId: r.txn_id,
        kind: r.kind,
        direction: r.direction,
        docNumber: r.doc_number,
        txnDate: r.txn_day,
        amount: Number(r.amount) || 0,
        party: r.party,
        memo: r.memo || "",
        accounts: Array.isArray(r.accounts) ? r.accounts : [],
        invoiceBalance: null,
        billBalance: null,
      };
      const fresh = freshByKey.get(r.key);
      if (fresh) {
        part.invoiceBalance = fresh.invoiceBalance;
        part.billBalance = fresh.billBalance;
      } else if (r.status === "check" && /still has .* owing/.test(r.reason || "")) {
        continue; // no fresh balance without a pull: leave it as it was
      }
      const d = decide(part, idx, sellerAccounts, owners, r.picked_by_hand ? r.vehicle_id : null);
      await trx("qb_payment").where({ key: r.key }).update({
        vehicle_id: d.vehicleId,
        matched_by: d.matchedBy,
        field: d.field,
        status: d.status,
        reason: r.picked_by_hand && d.status === "counts" ? `${d.reason} Used by ${r.decided_by}.` : d.reason,
        on_chosen_account: d.onChosenAccount,
      });
    }
  });

  let written = 0;
  if (writing) written = await writeDates(runId);

  const counts: { status: string; n: string }[] = (await db("qb_payment").select("status").count({ n: "*" }).groupBy("status")) as any;
  const n = (s: string) => Number(counts.find((c) => c.status === s)?.n ?? 0);
  return { found: parts?.length ?? 0, counts: n("counts"), toCheck: n("check"), notMatched: n("not_matched"), written, writing };
}

// The book's dates from the counting parts: the latest per car and field. A date QuickBooks set whose payments no
// longer count is taken off again. Only fields QuickBooks may write (see decide) are touched.
async function writeDates(runId: string | null): Promise<number> {
  return db.transaction(async (trx) => {
    const counting = await trx("qb_payment")
      .where({ status: "counts" })
      .whereNotNull("vehicle_id")
      .whereNotNull("field")
      .select("vehicle_id", "field", "kind", "doc_number", "party", "picked_by_hand", "decided_by", trx.raw("to_char(txn_date, 'YYYY-MM-DD') as txn_date"));
    const want = new Map<string, (typeof counting)[number]>();
    for (const c of counting) {
      const k = `${c.vehicle_id}:${c.field}`;
      const prev = want.get(k);
      if (!prev || String(c.txn_date) > String(prev.txn_date)) want.set(k, c);
    }
    const owners = await fieldSources(trx, ["paid_for_at", "dealer_paid_at"]);
    const ids = [...new Set([...want.values()].map((w) => w.vehicle_id as string))];
    // cars whose date QuickBooks set: also checked, to take a date off when nothing counts any more
    for (const [vid, m] of owners) for (const [f, src] of m) if (src === "quickbooks" && (f === "paid_for_at" || f === "dealer_paid_at")) ids.push(vid);
    const current = new Map<string, Record<string, string | null>>();
    const unique = [...new Set(ids)];
    for (let i = 0; i < unique.length; i += 1000) {
      const rows = await trx("vehicle")
        .whereIn("id", unique.slice(i, i + 1000))
        .select("id", trx.raw("to_char(paid_for_at, 'YYYY-MM-DD') as paid_for_at"), trx.raw("to_char(dealer_paid_at, 'YYYY-MM-DD') as dealer_paid_at"));
      for (const r of rows) current.set(r.id, r);
    }
    const earlier = await earlierSales(trx); // cars sold again after a kick
    const changes: Change[] = [];
    for (const vid of unique) {
      for (const field of ["paid_for_at", "dealer_paid_at"] as const) {
        const w = want.get(`${vid}:${field}`);
        const owner = owners.get(vid)?.get(field);
        const now = current.get(vid)?.[field] ?? null;
        const next = w ? (w.txn_date as string) : owner === "quickbooks" ? null : now;
        if (next === now) continue;
        // a person's Use it may replace anyone's date; otherwise only a blank (not cleared by hand) or QuickBooks' own
        const mayWrite = w?.picked_by_hand || owner === "quickbooks" || (now === null && owner !== "hand" && owner !== "override");
        if (!mayWrite) continue;
        if (field === "dealer_paid_at" && next && !w?.picked_by_hand && earlier.isEarlier(vid, next)) continue; // the first dealer's payment
        await trx("vehicle").where({ id: vid }).update({ [field]: next, updated_at: trx.fn.now() });
        const ref = w ? [w.kind, w.doc_number ? `#${w.doc_number}` : null, w.party].filter(Boolean).join(" ") : "";
        changes.push({
          vehicleId: vid,
          field,
          oldValue: now,
          newValue: next,
          source: "quickbooks",
          by: w ? `QuickBooks (${ref}${w.picked_by_hand ? `, used by ${w.decided_by}` : ""})` : "QuickBooks (the payment was voided or deleted)",
          runId,
        });
      }
    }
    await recordChanges(trx, changes);
    return changes.length;
  });
}

export async function lastRuns(limit = 10) {
  await ensureQuickBooksTables();
  return db("qb_run").orderBy("started_at", "desc").limit(limit);
}

export const isRunning = () => running;
