import db from "./db";
import { ensureVehiclePayrollColumns, ensureVehicleSoldToColumn, ensureUserTable, ensureBankAccountTables } from "./schema";
import { foldName } from "./nameFold";
import { baseVin } from "./vin";
import { bookConfigNow, isBuyCenter, loadBookConfig } from "./bookConfig";
import { ensureBookExtras } from "./bookExtras";
import { datelessDeliveryPays } from "./openCars";

// THE PAY RUN - Darren's Payroll tab (17 Sept face, source/part4c_payroll.js), rebuilt so it
// writes. His words (8 Sept): "when we hit that payroll point ... we can run a report and pay
// that broker on the cars that have been delivered and paid on that he has not been paid on ...
// And we can add bonuses and if we have to lay a chargeback on a vehicle that's already been
// paid on, then we can do it on that vehicle."
//
// The unit of work is a PAY SHEET per person: the cars that pay him this run, bonus lines,
// chargeback lines against cars he was already paid on, a total, and how the money goes out.
//
// THE GATE, by lane (his GATES table; the lane comes from the CAR's channel, as in his buildRun):
//   wholesale   a non-Buy-Center car with a sale price; delivered AND the buying dealer paid
//   bc          a Buy Center car (a channel that counts as Buy Center in Settings > Book setup), or a Buy Center commission line; we paid for it
//   retail      funded - the book has no retail sales or retail commission, so this lane is empty
//
// THE PAY CALENDAR: wholesale on the 1st and the 15th; Buy Center and retail biweekly,
// Wednesday to Tuesday, paid the Friday (anchor: Friday 2 Jan 2026, his BW_ANCHOR).
// His semiOnOrAfter() never moved a payday off a weekend and nobody has decided the rule
// (CLAUDE.md "Still open"). WORKING ASSUMPTION, shown on the page: a payday on a Saturday or
// Sunday is paid the Monday after. Holidays are not moved (no holiday calendar was agreed).
//
// Closing a run is the write his file could not do: it stamps paid_at on the commission lines,
// saves the run, its sheets and every line, and marks the bonuses/chargebacks as taken. Nothing
// is ever deleted: a removed bonus or a waived buyback is marked, not dropped.

export type Lane = "wholesale" | "bc" | "retail";
export type Sweep = "all" | "period";
export type PayMethod = "pay_velocity" | "ach" | "check";

// Names on a side that are not a person to pay (his HOUSE_BUYER / HOUSE_SELLER / TRADE_BUYER / OWNER_NAME).
const NOT_A_PERSON = new Set(["BUY CENTER", "NOT WHOLESALED", "TRADE", "DARREN COLBY"]);

// Michelle Link, 16 Sept 2026 (his CHG_COLLECTED file, a blanket rule): "All the buybacks have
// been deducted from the sellers. Jen has the spreadsheet." A buyback that came back on or before
// this date was already taken off the seller and is never suggested again. That file has no
// upload in Stock Data yet, so its one rule is kept here.
export const BUYBACKS_COLLECTED_THROUGH = "2026-09-16";

// ---------------------------------------------------------------------------------------------
// schema

let payrollRunTablesEnsured = false;

export async function ensurePayrollRunTables() {
  if (payrollRunTablesEnsured) return;
  await ensureUserTable();
  await ensureVehiclePayrollColumns();
  await ensureVehicleSoldToColumn();
  await ensureBankAccountTables();
  await db.raw(`
    -- Payroll is its own permission on top of full admin (Darren, 8 Sept). Tech Support always has it.
    ALTER TABLE app_user ADD COLUMN IF NOT EXISTS payroll_access boolean NOT NULL DEFAULT false;

    CREATE TABLE IF NOT EXISTS pay_run (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      lane text NOT NULL,
      pay_date date NOT NULL,
      scheduled_date date,
      sweep text NOT NULL,
      window_start date,
      window_end date,
      sheet_count integer NOT NULL DEFAULT 0,
      line_count integer NOT NULL DEFAULT 0,
      total numeric(12,2) NOT NULL DEFAULT 0,
      closed_by text,
      closed_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_pay_run_pay_date ON pay_run(pay_date);

    CREATE TABLE IF NOT EXISTS pay_run_sheet (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pay_run_id uuid NOT NULL REFERENCES pay_run(id),
      staff_id text NOT NULL,
      method text NOT NULL,
      reference text,
      paid_date date,
      account_id uuid,
      account_label text,
      email text,
      total numeric(12,2) NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_pay_run_sheet_run ON pay_run_sheet(pay_run_id);

    -- A copy of every line as it went out. commission_id / vehicle_id are deliberately not
    -- foreign keys: a commission upload replaces its lines, and the record of what was paid
    -- must outlive that.
    CREATE TABLE IF NOT EXISTS pay_run_line (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pay_run_id uuid NOT NULL REFERENCES pay_run(id),
      sheet_id uuid NOT NULL REFERENCES pay_run_sheet(id),
      staff_id text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('commission', 'bonus', 'chargeback', 'buyback')),
      commission_id uuid,
      commission_type text,
      adjustment_id uuid,
      vehicle_id uuid,
      vin text,
      stock_number text,
      role text,
      sold_to text,
      delivered_at date,
      dealer_paid_at date,
      paid_for_at date,
      amount numeric(12,2) NOT NULL,
      reason text
    );
    CREATE INDEX IF NOT EXISTS idx_pay_run_line_run ON pay_run_line(pay_run_id);

    -- Bonuses and chargebacks keyed on the run before it closes (pay_run_id null = on the next run).
    CREATE TABLE IF NOT EXISTS pay_adjustment (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      lane text NOT NULL,
      staff_id text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('bonus', 'chargeback', 'buyback')),
      amount numeric(12,2) NOT NULL,
      reason text NOT NULL,
      vehicle_id uuid,
      vin text,
      stock_number text,
      bb_vehicle_id uuid,
      created_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      removed_at timestamptz,
      removed_by text,
      pay_run_id uuid REFERENCES pay_run(id)
    );
    CREATE INDEX IF NOT EXISTS idx_pay_adjustment_open ON pay_adjustment(lane) WHERE pay_run_id IS NULL AND removed_at IS NULL;

    -- How each person is paid, kept between visits (one row per lane and person).
    CREATE TABLE IF NOT EXISTS pay_sheet_detail (
      lane text NOT NULL,
      staff_id text NOT NULL,
      method text,
      reference text,
      paid_date date,
      account_id uuid,
      email text,
      updated_by text,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (lane, staff_id)
    );

    -- A suggested $100 buyback chargeback someone said not to take (settled some other way).
    CREATE TABLE IF NOT EXISTS pay_buyback_waive (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bb_vehicle_id uuid NOT NULL,
      staff_id text NOT NULL,
      reason text,
      created_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      removed_at timestamptz,
      removed_by text
    );
  `);
  payrollRunTablesEnsured = true;
}

// Payroll permission: "Open and close pay runs" (payroll.run) in Settings > Access. The old payroll_access column
// was moved into it once (lib/access.ts) and is no longer read.

// ---------------------------------------------------------------------------------------------
// dates: plain YYYY-MM-DD strings, worked in UTC so a date never slides a day

const d2s = (d: Date) => d.toISOString().slice(0, 10);
const s2d = (s: string) => new Date(`${s}T00:00:00Z`);
const addDays = (s: string, n: number) => {
  const d = s2d(s);
  d.setUTCDate(d.getUTCDate() + n);
  return d2s(d);
};
export const isIsoDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(s2d(s).getTime());

const BW_ANCHOR = "2026-01-02"; // a known Friday payday (his BW_ANCHOR)
export const isBiweekly = (lane: Lane) => lane !== "wholesale";

// The weekend rule (working assumption): Saturday or Sunday moves to the Monday after.
export function shiftOffWeekend(s: string): string {
  const dow = s2d(s).getUTCDay();
  if (dow === 6) return addDays(s, 2);
  if (dow === 0) return addDays(s, 1);
  return s;
}

// The scheduled payday on or before a date (semi-monthly: the 1st or 15th; biweekly: anchor + 14n).
function scheduledOnOrBefore(s: string, lane: Lane): string {
  if (!isBiweekly(lane)) {
    const d = s2d(s);
    const day = d.getUTCDate() >= 15 ? 15 : 1;
    return d2s(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day)));
  }
  const diff = Math.floor((s2d(s).getTime() - s2d(BW_ANCHOR).getTime()) / 86400000);
  return addDays(BW_ANCHOR, Math.floor(diff / 14) * 14);
}

function scheduledOnOrAfter(s: string, lane: Lane): string {
  const before = scheduledOnOrBefore(s, lane);
  if (before === s) return s;
  if (isBiweekly(lane)) return addDays(before, 14);
  const d = s2d(before);
  return d.getUTCDate() === 1
    ? d2s(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 15)))
    : d2s(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)));
}

// A pay date moved off a weekend still belongs to its scheduled payday: look back up to two days.
function scheduledFor(payDate: string, lane: Lane): string {
  for (let back = 0; back <= 2; back++) {
    const cand = addDays(payDate, -back);
    if (scheduledOnOrBefore(cand, lane) === cand && shiftOffWeekend(cand) === payDate) return cand;
  }
  return scheduledOnOrBefore(payDate, lane);
}

// The window a payday covers (his periodOf): biweekly closes the Tuesday before the Friday and
// opens the Wednesday 13 days earlier; semi-monthly runs from the previous scheduled payday.
function windowOf(scheduled: string, lane: Lane): { start: string; end: string } {
  if (isBiweekly(lane)) {
    const end = addDays(scheduled, -3);
    return { start: addDays(end, -13), end };
  }
  return { start: scheduledOnOrBefore(addDays(scheduled, -1), lane), end: scheduled };
}

export function nextPayDate(lane: Lane, from: string): string {
  return shiftOffWeekend(scheduledOnOrAfter(from, lane));
}

export function upcomingPaydays(lane: Lane, from: string, count = 6): { scheduled: string; pay_date: string }[] {
  const out: { scheduled: string; pay_date: string }[] = [];
  let s = scheduledOnOrAfter(from, lane);
  for (let i = 0; i < count; i++) {
    out.push({ scheduled: s, pay_date: shiftOffWeekend(s) });
    s = scheduledOnOrAfter(addDays(s, 1), lane);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// the book's commission lines

interface BookLine {
  id: string;
  vehicle_id: string;
  commission_type: string;
  staff: string; // folded
  amount: number;
  paid_at: string | null; // the sheet's paid date (or one a closed run stamped)
  paid_here: string | null; // paid in a run closed here that the sheet has since lost (see matchClosedRuns)
  vin: string;
  stock_number: string | null;
  channel: string | null;
  sale_price: number | null;
  sold_to: string | null;
  from_raw: string | null;
  delivered_at: string | null;
  dealer_paid_at: string | null;
  paid_for_at: string | null;
  purchase_date: string | null;
  // titles-dealers-reps package (2026-12-04): the DELIVERED sheet says delivered with no date, and whether that may
  // pass the gate (Settings > Decisions "A car delivered with no date can be paid"; off = Darren's rule, it waits)
  delivered_no_date?: boolean;
  dateless_pays?: boolean;
}

const lineKey = (vehicleId: string, type: string, staff: string, amount: number) => `${vehicleId}|${type}|${staff}|${amount.toFixed(2)}`;

async function loadBookLines(): Promise<BookLine[]> {
  await loadBookConfig(); // laneOf reads the channels (Settings > Book setup)
  await ensureBookExtras();
  const datelessPays = await datelessDeliveryPays();
  const rows = await db("vehicle_commission as c")
    .join("vehicle as v", "v.id", "c.vehicle_id")
    .select(
      "c.id",
      "c.vehicle_id",
      "c.commission_type",
      "c.staff_id",
      "c.amount",
      db.raw("to_char(c.paid_at, 'YYYY-MM-DD') as paid_at"),
      "v.vin",
      "v.stock_number",
      "v.channel",
      "v.sale_price",
      "v.sold_to",
      "v.from_raw",
      db.raw("to_char(v.delivered_at, 'YYYY-MM-DD') as delivered_at"),
      db.raw("to_char(v.dealer_paid_at, 'YYYY-MM-DD') as dealer_paid_at"),
      db.raw("to_char(v.paid_for_at, 'YYYY-MM-DD') as paid_for_at"),
      db.raw("to_char(v.purchase_date, 'YYYY-MM-DD') as purchase_date"),
      "v.delivered_no_date",
    );
  const lines: BookLine[] = rows.map((r: Record<string, unknown>) => ({
    id: r.id as string,
    vehicle_id: r.vehicle_id as string,
    commission_type: r.commission_type as string,
    staff: foldName(String(r.staff_id ?? "")),
    amount: Number(r.amount),
    paid_at: (r.paid_at as string | null) ?? null,
    paid_here: null,
    vin: r.vin as string,
    stock_number: (r.stock_number as string | null) ?? null,
    channel: (r.channel as string | null) ?? null,
    sale_price: r.sale_price === null ? null : Number(r.sale_price),
    sold_to: (r.sold_to as string | null) ?? null,
    from_raw: (r.from_raw as string | null) ?? null,
    delivered_at: (r.delivered_at as string | null) ?? null,
    dealer_paid_at: (r.dealer_paid_at as string | null) ?? null,
    paid_for_at: (r.paid_for_at as string | null) ?? null,
    purchase_date: (r.purchase_date as string | null) ?? null,
    delivered_no_date: !r.delivered_at && !!r.delivered_no_date,
    dateless_pays: datelessPays,
  }));
  await matchClosedRuns(lines);
  return lines;
}

// A sheet upload writes PAID dates from the spreadsheet, and a Buy Center commission upload
// replaces its lines, so a paid_at stamped by a run closed here can be wiped by the next upload
// if Michelle has not keyed it into the sheet yet. Every closed run's commission lines are
// matched back to the book by car + type + person + amount on the run's pay date; one the book
// has lost is matched to an unpaid book line, which then counts as paid on that date. A car is
// never paid twice because the sheet is behind.
async function matchClosedRuns(lines: BookLine[]) {
  const closed: { vehicle_id: string; commission_type: string; staff_id: string; amount: string; pay_date: string }[] = await db("pay_run_line as l")
    .join("pay_run as r", "r.id", "l.pay_run_id")
    .where("l.kind", "commission")
    .whereNotNull("l.vehicle_id")
    .select("l.vehicle_id", "l.commission_type", "l.staff_id", "l.amount", db.raw("to_char(r.pay_date, 'YYYY-MM-DD') as pay_date"));
  if (!closed.length) return;
  const byKey = new Map<string, BookLine[]>();
  for (const l of lines) {
    const k = lineKey(l.vehicle_id, l.commission_type, l.staff, l.amount);
    const list = byKey.get(k);
    if (list) list.push(l);
    else byKey.set(k, [l]);
  }
  const used = new Set<string>();
  const lost: { key: string; date: string }[] = [];
  for (const c of closed) {
    const k = lineKey(c.vehicle_id, c.commission_type, c.staff_id, Number(c.amount));
    const hit = (byKey.get(k) ?? []).find((l) => !used.has(l.id) && l.paid_at === c.pay_date);
    if (hit) used.add(hit.id);
    else lost.push({ key: k, date: c.pay_date });
  }
  for (const c of lost) {
    const hit = (byKey.get(c.key) ?? []).find((l) => !used.has(l.id) && !l.paid_at);
    if (hit) {
      used.add(hit.id);
      hit.paid_here = c.date;
    }
  }
}

const isPaid = (l: BookLine) => !!l.paid_at || !!l.paid_here;

// Which lane a commission line pays in (his buildRun pool): the CAR's channel decides.
export function laneOf(l: { commission_type: string; channel: string | null; sale_price: number | null }): Lane | null {
  if (l.commission_type === "bc_buyer") return "bc";
  if (isBuyCenter(bookConfigNow(), l.channel, { anyCase: true })) return "bc"; // a channel that counts as Buy Center
  if ((l.sale_price ?? 0) > 0) return "wholesale";
  return null; // not sold yet: not on any run (his pool needs v.sale > 0)
}

// The date a car cleared its gate - the later of the two things the wholesale gate needs.
function gateMet(l: BookLine, lane: Lane): string | null {
  if (lane === "bc") return l.paid_for_at;
  // delivered with no date (DELIVERED sheet): passes only when Settings > Decisions allows it, on the dealer-paid date
  if (!l.delivered_at && l.delivered_no_date && l.dateless_pays && l.dealer_paid_at) return l.dealer_paid_at;
  if (!l.delivered_at || !l.dealer_paid_at) return null;
  return l.delivered_at > l.dealer_paid_at ? l.delivered_at : l.dealer_paid_at;
}

function gateMissing(l: BookLine, lane: Lane): string {
  if (lane === "bc") return "we have not paid for it yet";
  if (!l.delivered_at && l.delivered_no_date && !l.dateless_pays) return l.dealer_paid_at ? "delivered with no date: key the delivered date" : "delivered with no date: key the delivered date + dealer payment";
  if (!l.delivered_at && !l.dealer_paid_at) return "delivery + dealer payment";
  return !l.delivered_at ? "delivery date" : "dealer payment";
}

const roleOf = (type: string) => (type === "wholesale_buyer" ? "buyer" : type === "wholesale_seller" ? "seller" : type === "bc_buyer" ? "buy center" : type);

export const GATE_RULES: Record<Lane, string> = {
  wholesale: "delivered AND the buying dealer paid",
  bc: "we paid for the vehicle",
  retail: "funded by the bank, or cash in the bank",
};

// ---------------------------------------------------------------------------------------------
// the summary tiles (earned / paid / due / waiting per person), same lanes and gates as the run

export async function buildSummary() {
  await ensurePayrollRunTables();
  const lines = await loadBookLines();
  const byStaff = new Map<string, { staff_id: string; earned: number; paid: number; due: number; waiting: number }>();
  for (const l of lines) {
    const e = byStaff.get(l.staff) || { staff_id: l.staff, earned: 0, paid: 0, due: 0, waiting: 0 };
    e.earned += l.amount;
    const lane = laneOf(l);
    if (isPaid(l)) e.paid += l.amount;
    else if (lane && gateMet(l, lane)) e.due += l.amount;
    else e.waiting += l.amount;
    byStaff.set(l.staff, e);
  }
  return Array.from(byStaff.values()).sort((a, b) => b.earned - a.earned);
}

// ---------------------------------------------------------------------------------------------
// building a run

export interface RunCarLine {
  commission_id: string;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  commission_type: string;
  role: string;
  other_party: string | null; // sold to (wholesale) or bought from (Buy Center)
  gate_date_1: string | null; // delivered (wholesale) or we paid (Buy Center)
  gate_date_2: string | null; // dealer paid (wholesale)
  delivered_at: string | null;
  dealer_paid_at: string | null;
  paid_for_at: string | null;
  amount: number;
}

export interface RunAdjustment {
  id: string;
  kind: "bonus" | "chargeback" | "buyback";
  amount: number;
  reason: string;
  vehicle_id: string | null;
  vin: string | null;
  stock_number: string | null;
  created_by: string | null;
  created_at: string;
}

export interface SheetDetail {
  method: PayMethod | null;
  reference: string | null;
  paid_date: string | null;
  account_id: string | null;
  email: string | null;
}

export interface PaySheet {
  staff_id: string;
  lines: RunCarLine[];
  adjustments: RunAdjustment[];
  cars_total: number;
  bonus_total: number;
  chargeback_total: number;
  total: number;
  detail: SheetDetail;
  missing: string[];
}

export interface WaitingLine {
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  staff_id: string;
  role: string;
  amount: number;
  why: string;
}

export interface BuybackSuggestion {
  bb_vehicle_id: string;
  bb_vin: string;
  bb_stock: string | null;
  orig_vehicle_id: string;
  orig_stock: string | null;
  staff_id: string;
  amount: number; // negative
  seller_paid_on: string;
  back_from: string | null;
  bought_back: string | null;
  resold_to: string | null;
  resold_on: string | null;
  reason: string;
  status: "suggested" | "applied" | "waived" | "collected";
  waive_id: string | null;
  waive_reason: string | null;
  adjustment_id: string | null;
}

export interface PayRun {
  lane: Lane;
  pay_date: string;
  scheduled_date: string;
  moved_off_weekend: boolean;
  on_schedule: boolean;
  sweep: Sweep;
  window: { start: string; end: string };
  gate_rule: string;
  sheets: PaySheet[];
  waiting: WaitingLine[];
  waiting_total: number;
  buybacks: BuybackSuggestion[];
  total: number;
  car_count: number;
  line_count: number;
  missing_count: number;
  upcoming: { scheduled: string; pay_date: string }[];
  note: string | null;
}

export function sheetMissing(detail: SheetDetail): string[] {
  const m: string[] = [];
  if (!detail.method) return ["how they're paid"];
  if (!detail.paid_date) m.push(detail.method === "check" ? "date written" : "date sent");
  if (detail.method === "check" && !detail.reference) m.push("check number");
  if (detail.method === "ach" && !detail.reference) m.push("reference");
  if ((detail.method === "check" || detail.method === "ach") && !detail.account_id) m.push("account");
  return m;
}

async function loadAdjustments(lane: Lane): Promise<Map<string, RunAdjustment[]>> {
  const rows = await db("pay_adjustment")
    .where({ lane })
    .whereNull("pay_run_id")
    .whereNull("removed_at")
    .orderBy("created_at")
    .select("*");
  const out = new Map<string, RunAdjustment[]>();
  for (const r of rows) {
    const a: RunAdjustment = {
      id: r.id,
      kind: r.kind,
      amount: Number(r.amount),
      reason: r.reason,
      vehicle_id: r.vehicle_id,
      vin: r.vin,
      stock_number: r.stock_number,
      created_by: r.created_by,
      created_at: new Date(r.created_at).toISOString(),
    };
    const list = out.get(r.staff_id);
    if (list) list.push(a);
    else out.set(r.staff_id, [a]);
  }
  return out;
}

async function loadDetails(lane: Lane): Promise<Map<string, SheetDetail>> {
  const rows = await db("pay_sheet_detail")
    .where({ lane })
    .select("staff_id", "method", "reference", db.raw("to_char(paid_date, 'YYYY-MM-DD') as paid_date"), "account_id", "email");
  return new Map(
    rows.map((r: Record<string, unknown>) => [
      r.staff_id as string,
      {
        method: (r.method as PayMethod | null) ?? null,
        reference: (r.reference as string | null) ?? null,
        paid_date: (r.paid_date as string | null) ?? null,
        account_id: (r.account_id as string | null) ?? null,
        email: (r.email as string | null) ?? null,
      },
    ]),
  );
}

// The $100 buyback chargebacks (his engine, Darren 9 Sept): a seller PAID his flat on a car we then
// bought back owes it back on his next cheque. Three guards: paid, not merely earned; not an
// Overstock pull; the seller's flat only. A kick is never a buyback ("there's not a $100
// chargeback if we just kick the car", 16 Sept). Pending VB-859 (buybacks will come from Fleet
// Command), so these are SUGGESTIONS: nothing comes off a sheet until someone applies one.
export async function buildBuybacks(lines: BookLine[], lane: Lane, sweep: Sweep, window: { start: string; end: string }): Promise<BuybackSuggestion[]> {
  const vehicles: { id: string; vin: string; stock_number: string | null; sold_to: string | null; sale_date: string | null; purchase_date: string | null; paid_for_at: string | null }[] = await db("vehicle").select(
    "id",
    "vin",
    "stock_number",
    "sold_to",
    db.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"),
    db.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
    db.raw("to_char(paid_for_at, 'YYYY-MM-DD') as paid_for_at"),
  );
  const origByBase = new Map<string, (typeof vehicles)[number]>();
  for (const v of vehicles) {
    if (/BB$/i.test(v.stock_number ?? "")) continue;
    const b = baseVin(v.vin);
    if (b && !origByBase.has(b)) origByBase.set(b, v);
  }
  const sellerLines = new Map<string, BookLine[]>();
  for (const l of lines) {
    if (l.commission_type !== "wholesale_seller") continue;
    const list = sellerLines.get(l.vehicle_id);
    if (list) list.push(l);
    else sellerLines.set(l.vehicle_id, [l]);
  }
  const waives = await db("pay_buyback_waive").whereNull("removed_at").select("id", "bb_vehicle_id", "staff_id", "reason");
  const applied = await db("pay_adjustment").where({ kind: "buyback" }).whereNull("removed_at").select("id", "bb_vehicle_id", "staff_id");

  const out: BuybackSuggestion[] = [];
  for (const v of vehicles) {
    if (!/BB$/i.test(v.stock_number ?? "")) continue;
    if ((v.sold_to ?? "").toUpperCase().includes("OVERSTOCK")) continue; // pulled for retail, not a buyback
    const orig = origByBase.get(baseVin(v.vin));
    if (!orig || orig.id === v.id) continue;
    for (const s of sellerLines.get(orig.id) ?? []) {
      if (!s.staff || NOT_A_PERSON.has(s.staff) || !s.amount) continue;
      const paidOn = s.paid_at ?? s.paid_here;
      if (!paidOn) continue; // earned but never run: the gate stops it, nothing to claw back
      const origLane = laneOf(s);
      if (origLane !== lane) continue;
      const cameBack = v.purchase_date; // the BB row's enter date is when the car came back
      if (sweep === "period" && (!cameBack || cameBack < window.start || cameBack > window.end)) continue;
      const waive = waives.find((w: { bb_vehicle_id: string; staff_id: string }) => w.bb_vehicle_id === v.id && w.staff_id === s.staff);
      const adj = applied.find((a: { bb_vehicle_id: string; staff_id: string }) => a.bb_vehicle_id === v.id && a.staff_id === s.staff);
      const collected = !!cameBack && cameBack <= BUYBACKS_COLLECTED_THROUGH;
      out.push({
        bb_vehicle_id: v.id,
        bb_vin: v.vin,
        bb_stock: v.stock_number,
        orig_vehicle_id: orig.id,
        orig_stock: orig.stock_number,
        staff_id: s.staff,
        amount: -s.amount,
        seller_paid_on: paidOn,
        back_from: orig.sold_to,
        bought_back: v.paid_for_at ?? v.purchase_date,
        resold_to: v.sale_date ? v.sold_to : null,
        resold_on: v.sale_date,
        reason: `Buyback - seller flat paid ${paidOn} on ${orig.stock_number ?? orig.vin}`,
        status: adj ? "applied" : waive ? "waived" : collected ? "collected" : "suggested",
        waive_id: waive?.id ?? null,
        waive_reason: waive?.reason ?? null,
        adjustment_id: adj?.id ?? null,
      });
    }
  }
  return out.sort((a, b) => (b.bought_back ?? "").localeCompare(a.bought_back ?? ""));
}

export async function buildRun(lane: Lane, payDateIn: string | null, sweep: Sweep, today: string): Promise<PayRun> {
  await ensurePayrollRunTables();
  // A scheduled payday typed as is (e.g. Sunday the 15th) is paid on the weekday the weekend rule moves it to.
  const payDate = payDateIn
    ? scheduledOnOrBefore(payDateIn, lane) === payDateIn
      ? shiftOffWeekend(payDateIn)
      : payDateIn
    : nextPayDate(lane, today);
  const scheduled = scheduledFor(payDate, lane);
  const window = windowOf(scheduled, lane);
  const base = {
    lane,
    pay_date: payDate,
    scheduled_date: scheduled,
    moved_off_weekend: scheduled !== payDate && shiftOffWeekend(scheduled) === payDate,
    on_schedule: shiftOffWeekend(scheduled) === payDate,
    sweep,
    window,
    gate_rule: GATE_RULES[lane],
    upcoming: upcomingPaydays(lane, today),
  };

  if (lane === "retail") {
    return {
      ...base,
      sheets: [],
      waiting: [],
      waiting_total: 0,
      buybacks: [],
      total: 0,
      car_count: 0,
      line_count: 0,
      missing_count: 0,
      note: "The book has no retail sales or retail commission yet (no RETAIL GROSS or funded date has been loaded), so there is nothing to pay in this lane.",
    };
  }

  const lines = await loadBookLines();
  const people = new Map<string, PaySheet>();
  const cars = new Set<string>();
  const waiting: WaitingLine[] = [];
  const slot = (name: string): PaySheet => {
    let p = people.get(name);
    if (!p) {
      p = { staff_id: name, lines: [], adjustments: [], cars_total: 0, bonus_total: 0, chargeback_total: 0, total: 0, detail: { method: null, reference: null, paid_date: null, account_id: null, email: null }, missing: [] };
      people.set(name, p);
    }
    return p;
  };

  for (const l of lines) {
    if (isPaid(l) || !l.amount) continue;
    if (laneOf(l) !== lane) continue;
    if (!l.staff || NOT_A_PERSON.has(l.staff)) continue;
    const met = gateMet(l, lane);
    const wait = (why: string) => waiting.push({ vehicle_id: l.vehicle_id, vin: l.vin, stock_number: l.stock_number, staff_id: l.staff, role: roleOf(l.commission_type), amount: l.amount, why });
    if (!met) {
      wait(gateMissing(l, lane));
      continue;
    }
    if (met > payDate) {
      wait("clears after this pay date");
      continue;
    }
    if (sweep === "period" && met < window.start) {
      wait("earlier than this run window");
      continue;
    }
    const p = slot(l.staff);
    p.lines.push({
      commission_id: l.id,
      vehicle_id: l.vehicle_id,
      vin: l.vin,
      stock_number: l.stock_number,
      commission_type: l.commission_type,
      role: roleOf(l.commission_type),
      other_party: lane === "bc" ? l.from_raw : l.sold_to,
      gate_date_1: lane === "bc" ? l.paid_for_at : l.delivered_at,
      gate_date_2: lane === "bc" ? null : l.dealer_paid_at,
      delivered_at: l.delivered_at,
      dealer_paid_at: l.dealer_paid_at,
      paid_for_at: l.paid_for_at,
      amount: l.amount,
    });
    p.cars_total += l.amount;
    cars.add(l.vehicle_id);
  }

  // Somebody can have a bonus or a chargeback and no cars on this run. He still needs a sheet,
  // or the money is never paid or asked for.
  const adjustments = await loadAdjustments(lane);
  for (const [name, adjs] of adjustments) {
    const p = slot(name);
    p.adjustments = adjs;
    for (const a of adjs) {
      if (a.kind === "bonus") p.bonus_total += a.amount;
      else p.chargeback_total += a.amount;
    }
  }

  const details = await loadDetails(lane);
  const sheets = Array.from(people.values());
  for (const p of sheets) {
    p.lines.sort((a, b) => b.amount - a.amount);
    p.total = round2(p.cars_total + p.bonus_total + p.chargeback_total);
    p.detail = details.get(p.staff_id) ?? p.detail;
    p.missing = sheetMissing(p.detail);
  }
  sheets.sort((a, b) => b.total - a.total);

  const buybacks = await buildBuybacks(lines, lane, sweep, window);
  return {
    ...base,
    sheets,
    waiting: waiting.sort((a, b) => b.amount - a.amount),
    waiting_total: round2(waiting.reduce((s, w) => s + w.amount, 0)),
    buybacks,
    total: round2(sheets.reduce((s, p) => s + p.total, 0)),
    car_count: cars.size,
    line_count: sheets.reduce((s, p) => s + p.lines.length + p.adjustments.length, 0),
    missing_count: sheets.filter((p) => p.missing.length).length,
    note: null,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------------------------
// chargeback: only against a car the person was already paid on

export async function findPaidCar(staff: string, stockOrVin: string): Promise<{ vehicle_id: string; vin: string; stock_number: string | null } | { error: string }> {
  const q = stockOrVin.trim().toUpperCase();
  if (!q) return { error: "Enter the stock number (last 8 of the VIN) or the VIN." };
  const rows: { id: string; vin: string; stock_number: string | null }[] = await db("vehicle")
    .whereRaw("upper(stock_number) = ?", [q])
    .orWhereRaw("upper(vin) = ?", [q])
    .orWhereRaw("regexp_replace(upper(vin), '(BB)+$', '') = ?", [baseVin(q)])
    .orWhereRaw("right(regexp_replace(upper(vin), '(BB)+$', ''), 8) = ?", [q.replace(/(BB)+$/, "")])
    .select("id", "vin", "stock_number");
  if (!rows.length) return { error: `No car in the book matches ${stockOrVin}.` };
  const bases = new Set(rows.map((r) => baseVin(r.vin)));
  if (bases.size > 1) return { error: `${stockOrVin} matches more than one car; enter the full VIN.` };
  // every row of that car (original and buybacks): was this person paid on any of them?
  const base = Array.from(bases)[0];
  const allRows: { id: string; vin: string; stock_number: string | null }[] = await db("vehicle")
    .whereRaw("regexp_replace(upper(vin), '(BB)+$', '') = ?", [base])
    .select("id", "vin", "stock_number");
  const ids = new Set(allRows.map((r) => r.id));
  const lines = (await loadBookLines()).filter((l) => ids.has(l.vehicle_id) && l.staff === staff && isPaid(l));
  if (!lines.length) {
    return { error: `${staff} has never been paid on that car, so it can't be charged back. If the commission hasn't gone out, pull it instead.` };
  }
  const paidRow = allRows.find((r) => r.id === lines[0].vehicle_id) ?? allRows[0];
  return { vehicle_id: paidRow.id, vin: paidRow.vin, stock_number: paidRow.stock_number };
}

// ---------------------------------------------------------------------------------------------
// closing a run

export async function closeRun(lane: Lane, payDate: string, sweep: Sweep, expectedTotal: number, closedBy: string, today: string): Promise<{ ok: true; run_id: string; stamped: number; total: number; sheets: number } | { ok: false; message: string; problems?: string[] }> {
  if (lane === "retail") return { ok: false, message: "There is nothing to pay in the retail lane." };
  const run = await buildRun(lane, payDate, sweep, today);
  if (!run.sheets.length) return { ok: false, message: "There is nothing on this run to close." };
  if (Math.abs(run.total - expectedTotal) > 0.005) {
    return { ok: false, message: `The run changed since this page was loaded (now ${run.total.toFixed(2)}, the page showed ${expectedTotal.toFixed(2)}). Reload and check it again before closing.` };
  }
  const problems = run.sheets.filter((s) => s.missing.length).map((s) => `${s.staff_id}: ${s.missing.join(", ")}`);
  if (problems.length) return { ok: false, message: `${problems.length} pay sheet${problems.length === 1 ? " is" : "s are"} missing payment details.`, problems };

  const accounts: { id: string; account_name: string | null; bank: string | null; last_four: string | null }[] = await db("bank_account").select("id", "account_name", "bank", "last_four");
  const acctLabel = (id: string | null) => {
    const a = accounts.find((x) => x.id === id);
    return a ? `${a.account_name || a.bank || ""}${a.last_four ? ` ****${a.last_four}` : ""}` : null;
  };

  return db.transaction(async (trx) => {
    const [runRow] = await trx("pay_run")
      .insert({
        lane,
        pay_date: run.pay_date,
        scheduled_date: run.scheduled_date,
        sweep,
        window_start: run.window.start,
        window_end: run.window.end,
        sheet_count: run.sheets.length,
        line_count: run.line_count,
        total: run.total,
        closed_by: closedBy,
      })
      .returning("id");
    const runId: string = runRow.id ?? runRow;
    let stamped = 0;
    for (const s of run.sheets) {
      const [sheetRow] = await trx("pay_run_sheet")
        .insert({
          pay_run_id: runId,
          staff_id: s.staff_id,
          method: s.detail.method,
          reference: s.detail.reference,
          paid_date: s.detail.paid_date,
          account_id: s.detail.account_id,
          account_label: acctLabel(s.detail.account_id),
          email: s.detail.email,
          total: s.total,
        })
        .returning("id");
      const sheetId: string = sheetRow.id ?? sheetRow;
      const lineRows = s.lines.map((l) => ({
        pay_run_id: runId,
        sheet_id: sheetId,
        staff_id: s.staff_id,
        kind: "commission",
        commission_id: l.commission_id,
        commission_type: l.commission_type,
        vehicle_id: l.vehicle_id,
        vin: l.vin,
        stock_number: l.stock_number,
        role: l.role,
        sold_to: l.other_party,
        delivered_at: l.delivered_at,
        dealer_paid_at: l.dealer_paid_at,
        paid_for_at: l.paid_for_at,
        amount: l.amount,
      }));
      const adjRows = s.adjustments.map((a) => ({
        pay_run_id: runId,
        sheet_id: sheetId,
        staff_id: s.staff_id,
        kind: a.kind,
        adjustment_id: a.id,
        vehicle_id: a.vehicle_id,
        vin: a.vin,
        stock_number: a.stock_number,
        amount: a.amount,
        reason: a.reason,
      }));
      for (let i = 0; i < lineRows.length; i += 500) await trx("pay_run_line").insert(lineRows.slice(i, i + 500));
      if (adjRows.length) await trx("pay_run_line").insert(adjRows);
      const ids = s.lines.map((l) => l.commission_id);
      for (let i = 0; i < ids.length; i += 500) {
        stamped += await trx("vehicle_commission").whereIn("id", ids.slice(i, i + 500)).whereNull("paid_at").update({ paid_at: run.pay_date });
      }
      if (s.adjustments.length) {
        await trx("pay_adjustment").whereIn("id", s.adjustments.map((a) => a.id)).whereNull("pay_run_id").update({ pay_run_id: runId });
      }
      // keep how this person is paid for next time; the reference and date belong to this run only
      await trx("pay_sheet_detail").where({ lane, staff_id: s.staff_id }).update({ reference: null, paid_date: null });
    }
    return { ok: true as const, run_id: runId, stamped, total: run.total, sheets: run.sheets.length };
  });
}

// ---------------------------------------------------------------------------------------------
// runs already paid (his lookback): every commission paid date in the book, plus every run closed here

export interface PastRunSummary {
  date: string;
  lines: number;
  total: number;
  closed_runs: { id: string; lane: Lane; total: number; closed_by: string | null; closed_at: string }[];
}

export async function listPastRuns(limit: number): Promise<PastRunSummary[]> {
  await ensurePayrollRunTables();
  const lines = await loadBookLines();
  const runs = await db("pay_run").select("id", "lane", "total", "closed_by", "closed_at", db.raw("to_char(pay_date, 'YYYY-MM-DD') as pay_date"));
  const adjByRun = await db("pay_run_line").whereNot("kind", "commission").groupBy("pay_run_id").select("pay_run_id", db.raw("count(*)::int as n"), db.raw("sum(amount) as amt"));
  const byDate = new Map<string, PastRunSummary>();
  const get = (d: string) => {
    let e = byDate.get(d);
    if (!e) {
      e = { date: d, lines: 0, total: 0, closed_runs: [] };
      byDate.set(d, e);
    }
    return e;
  };
  for (const l of lines) {
    const d = l.paid_at ?? l.paid_here;
    if (!d || !l.amount || !l.staff) continue;
    const e = get(d);
    e.lines++;
    e.total += l.amount;
  }
  for (const r of runs) {
    const e = get(r.pay_date);
    e.closed_runs.push({ id: r.id, lane: r.lane, total: Number(r.total), closed_by: r.closed_by, closed_at: new Date(r.closed_at).toISOString() });
    const a = adjByRun.find((x: { pay_run_id: string }) => x.pay_run_id === r.id);
    if (a) {
      e.lines += Number(a.n);
      e.total += Number(a.amt);
    }
  }
  return Array.from(byDate.values())
    .filter((e) => e.lines)
    .map((e) => ({ ...e, total: round2(e.total) }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, limit);
}

export interface PastSheet {
  staff_id: string;
  lines: { kind: string; vehicle_id: string | null; vin: string | null; stock_number: string | null; role: string; sold_to: string | null; delivered_at: string | null; dealer_paid_at: string | null; amount: number; reason: string | null }[];
  total: number;
  payment: { method: string; reference: string | null; paid_date: string | null; account: string | null; email: string | null; lane: Lane } | null;
}

// One paid date, in the shape it went out in. Car lines come from the book's paid dates (the only
// record a run happened before Stock Data could close one); bonuses, chargebacks and payment
// details exist only for runs closed here.
export async function pastRun(date: string): Promise<{ date: string; sheets: PastSheet[]; total: number; lines: number; closed_here: boolean }> {
  await ensurePayrollRunTables();
  const lines = await loadBookLines();
  const people = new Map<string, PastSheet>();
  const slot = (n: string) => {
    let p = people.get(n);
    if (!p) {
      p = { staff_id: n, lines: [], total: 0, payment: null };
      people.set(n, p);
    }
    return p;
  };
  for (const l of lines) {
    if ((l.paid_at ?? l.paid_here) !== date || !l.amount || !l.staff) continue;
    const p = slot(l.staff);
    p.lines.push({ kind: "commission", vehicle_id: l.vehicle_id, vin: l.vin, stock_number: l.stock_number, role: roleOf(l.commission_type), sold_to: laneOf(l) === "bc" ? l.from_raw : l.sold_to, delivered_at: l.delivered_at, dealer_paid_at: l.dealer_paid_at, amount: l.amount, reason: null });
    p.total += l.amount;
  }
  const runs = await db("pay_run").whereRaw("pay_date = ?::date", [date]).select("id", "lane");
  if (runs.length) {
    const runIds = runs.map((r: { id: string }) => r.id);
    const adj = await db("pay_run_line").whereIn("pay_run_id", runIds).whereNot("kind", "commission").select("*");
    for (const a of adj) {
      const p = slot(a.staff_id);
      p.lines.push({ kind: a.kind, vehicle_id: a.vehicle_id, vin: a.vin, stock_number: a.stock_number, role: a.kind, sold_to: null, delivered_at: null, dealer_paid_at: null, amount: Number(a.amount), reason: a.reason });
      p.total += Number(a.amount);
    }
    const sheets = await db("pay_run_sheet").whereIn("pay_run_id", runIds).select("*", db.raw("to_char(paid_date, 'YYYY-MM-DD') as paid_date_s"));
    for (const s of sheets) {
      const p = people.get(s.staff_id);
      const lane = runs.find((r: { id: string; lane: Lane }) => r.id === s.pay_run_id)?.lane ?? "wholesale";
      if (p) p.payment = { method: s.method, reference: s.reference, paid_date: s.paid_date_s, account: s.account_label, email: s.email, lane };
    }
  }
  const list = Array.from(people.values())
    .map((p) => ({ ...p, total: round2(p.total), lines: p.lines.sort((a, b) => b.amount - a.amount) }))
    .sort((a, b) => b.total - a.total);
  return { date, sheets: list, total: round2(list.reduce((s, p) => s + p.total, 0)), lines: list.reduce((s, p) => s + p.lines.length, 0), closed_here: runs.length > 0 };
}
