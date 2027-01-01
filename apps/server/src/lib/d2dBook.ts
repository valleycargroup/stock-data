import db from "./db";
import { ensureD2dAuctionColumns } from "./auctionD2d";
import { bookAsOf } from "./dealerStatements";
// dashboard-d2d package (2026-12-04)
import { costLinesByDeal, registerByDeal, type D2dCostLine, type RegisterRow } from "./d2dExtras";
import { getSetting } from "./appSettings";

// The Dealer to Dealer book worked out the way Darren's 17 Sept face did it (source/part4g_d2d.js,
// part2_engine.js's AUCTION reader, and his test d2dt.js). Rebuilt 2026-11-10 (VB-811).
//
// Darren, 9 Sep 2026: "We take one car from a dealer, sell it to another dealer direct ... There will be a
// sale fee to the selling dealer and a buy fee to the buying dealer ... it does not get a pack, but it could
// potentially have transportation on it, and it also needs goodwill."
//
//   GROSS = sale fee + buy fee + transport margin (TRANS PROFIT, only when we hauled it) - goodwill
//   NET   = gross - the buyer's commission - the seller's commission
//   Commission: 10% of a fee to the person who earned it. The rep who BROUGHT THE CAR IN (BUYER) is paid on
//   the SALE FEE; the rep who SOLD IT (SELLER) is paid on the BUY FEE (the two deals with unequal fees,
//   TC072838 and SB021495, settle which side is which).
//   The vehicle price is a pass-through ("value moved"), never ours, never packed.
//   UNWIND: a deal that comes back through arbitration. Darren's book marks it with a stock number ending
//   in BB (and the VIN ends in BB here too); the dealers swap sides. It is a reversal, not a loss, and it is
//   held out of every figure (Darren's 17 Sept code holds out the BB leg; the original stays in).
//   Not collected: no SALE PAID DATE.
//
// Columns Darren's sheet carries that the D2D book did not keep until now are added here (FROM, BUYER,
// SELLER as reps, transport, commission paid, sale paid date, kicked). The old `seller` column is left as it
// was: it holds the SELLER rep for sheet rows and the selling dealer for rows the Auction feed added.

let ensured = false;
export async function ensureD2dBookColumns() {
  if (ensured) return;
  await ensureD2dAuctionColumns();
  await db.raw(`
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS from_dealer text;
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS buyer_rep text;
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS seller_rep text;
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS year text;
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS make text;
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS model text;
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS charged_trans numeric(12,2);
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS in_trans numeric(12,2);
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS out_trans numeric(12,2);
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS trans_profit numeric(12,2);
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS buyer_comm numeric(12,2);
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS seller_comm numeric(12,2);
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS buyer_comm_paid_at date;
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS seller_comm_paid_at date;
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS sale_paid_at date;
    ALTER TABLE d2d_deal ADD COLUMN IF NOT EXISTS kicked_at date;
  `);
  ensured = true;
}

export const FEE_COMM_PCT = 0.1;
const CENT = 0.01;

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const iso = (d: unknown): string | null => {
  if (!d) return null;
  if (d instanceof Date) {
    if (Number.isNaN(d.getTime())) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  return String(d).slice(0, 10);
};
const up = (s: unknown) => String(s ?? "").trim().toUpperCase();

export interface D2dBookDeal {
  id: string;
  vin: string;
  stock_number: string | null;
  vehicle: string | null;
  sale_date: string | null;
  from_dealer: string | null; // the dealer we took the car from (pays the sale fee)
  sold_to: string | null; // the dealer we sold it to (pays the buy fee)
  brought_in_by: string | null; // BUYER rep, paid on the sale fee
  sold_by: string | null; // SELLER rep, paid on the buy fee
  vehicle_price: number;
  sale_fee: number;
  buy_fee: number;
  we_hauled: boolean;
  trans_profit: number;
  goodwill: number; // typed + the register's
  goodwill_typed: number; // the deal's own GOODWILL
  goodwill_register: number; // from the GOODWILL_TP_ASSISTANCE register (lib/d2dExtras.ts)
  goodwill_lines: { type: string; amount: number; who: string | null; company: string | null; date: string | null; paid: string | null; note: string | null }[];
  // dashboard-d2d package (2026-12-04): values worked out because the field was blank (setting d2dFillBlanks)
  trans_profit_worked: boolean; // CHARGED - IN - OUT
  buyer_comm_worked: boolean; // 10% of the sale fee, the seller's side being recorded
  seller_comm_worked: boolean; // 10% of the buy fee, the buyer's side being recorded
  // held out of every figure: an unwind's BB leg, and with d2dUnwindBothHalves also the deal it reverses
  held_out: boolean;
  // the deal's own transport and PDI (the AUCTION_ tabs, lib/d2dExtras.ts)
  charged_trans: number | null;
  in_trans: number | null; // typed IN TRANS, else the AUCTION_IN_TRANS lines (setting on)
  out_trans: number | null;
  in_from_lines: boolean;
  out_from_lines: boolean;
  pdi_lines: number;
  kick_lines: number;
  own_costs: number; // PDI + kicked transport taken off the gross (0 with the setting off)
  cost_lines: { kind: string; description: string | null; amount: number; vendor: string | null; date: string | null; check: string | null; invoice: string | null }[];
  line_in: number | null;
  line_out: number | null;
  gross: number; // worked out
  typed_gross: number | null; // as typed or uploaded
  buyer_comm: number;
  seller_comm: number;
  comm_by_rule: boolean; // no commission recorded, so 10% of each fee is used
  buyer_comm_paid_at: string | null;
  seller_comm_paid_at: string | null;
  net: number; // worked out
  typed_net: number | null;
  sale_paid_at: string | null;
  collected: boolean;
  unwind: boolean;
  unwind_of: string | null; // stock # of the deal this one reverses
  unwound_by: string | null; // stock # of the unwind that reversed this one
  from_auction: boolean;
  missing_sale_fee: boolean;
}

// dashboard-d2d package (2026-12-04): what the deal gets from outside the AUCTION sheet (lib/d2dExtras.ts)
export interface DealExtras {
  goodwillRegister: RegisterRow[]; // GOODWILL_TP_ASSISTANCE rows on this deal: added to its goodwill (Darren's gwAmt)
  costLines: D2dCostLine[]; // the AUCTION_ tabs' lines on this deal
}
// the settings for what Darren has not settled (lib/appSettings.ts), read once per book. Absent = the old behaviour.
export interface D2dBookRules {
  countCosts: boolean; // d2dAuctionCostsAgainstGross
  fillBlanks: boolean; // d2dFillBlanks
  unwindBothHalves: boolean; // d2dUnwindBothHalves
}
const OLD_RULES: D2dBookRules = { countCosts: false, fillBlanks: false, unwindBothHalves: false };
async function loadBookRules(): Promise<D2dBookRules> {
  const [countCosts, fillBlanks, unwindBothHalves] = await Promise.all([
    getSetting("d2dAuctionCostsAgainstGross"),
    getSetting("d2dFillBlanks"),
    getSetting("d2dUnwindBothHalves"),
  ]);
  return { countCosts: !!countCosts, fillBlanks: !!fillBlanks, unwindBothHalves: !!unwindBothHalves };
}
async function loadDealExtras(): Promise<Map<string, DealExtras>> {
  const [reg, costs] = await Promise.all([registerByDeal(), costLinesByDeal()]);
  const out = new Map<string, DealExtras>();
  for (const id of new Set([...reg.keys(), ...costs.keys()])) out.set(id, { goodwillRegister: reg.get(id) ?? [], costLines: costs.get(id) ?? [] });
  return out;
}

export function toDeal(d: Record<string, any>, x?: DealExtras, rules: D2dBookRules = OLD_RULES): D2dBookDeal {
  const fromAuction = Array.isArray(d.auction_fields) && d.auction_fields.length > 0;
  const auctionRow = !!d.auction_po_id || d.created_by === "auction feed";
  const saleFee = num(d.sale_fee) ?? 0;
  const buyFee = num(d.buy_fee) ?? 0;
  const typedTransProfit = num(d.trans_profit);
  const register = x?.goodwillRegister ?? [];
  const goodwillTyped = num(d.goodwill) ?? 0;
  const goodwillRegister = money2(register.reduce((s, r) => s + r.amount, 0));
  const goodwill = goodwillTyped + goodwillRegister;
  // the deal's own transport and PDI (the AUCTION_ tabs): IN / OUT lines only where the sheet's IN / OUT TRANS is
  // blank (never counted twice), PDI and kicked transport off the gross; all only with the setting on
  const lines = x?.costLines ?? [];
  const kindSum = (k: string) => money2(lines.filter((l) => l.kind === k).reduce((s, l) => s + l.amount, 0));
  const lineIn = kindSum("in_trans");
  const lineOut = kindSum("out_trans");
  const pdiLines = kindSum("pdi");
  const kickLines = kindSum("kick_trans");
  const typedIn = num(d.in_trans);
  const typedOut = num(d.out_trans);
  const inUsed = typedIn ?? (rules.countCosts && lines.some((l) => l.kind === "in_trans") ? lineIn : null);
  const outUsed = typedOut ?? (rules.countCosts && lines.some((l) => l.kind === "out_trans") ? lineOut : null);
  const ownCosts = rules.countCosts ? money2(pdiLines + kickLines) : 0;
  // dashboard-d2d package (2026-12-04), setting d2dFillBlanks: a blank TRANS PROFIT is worked out as the sheet's own
  // formula, CHARGED TRANS - IN TRANS - OUT TRANS (NW175962: 1,236 - 200 - 850 = 186), when any of the three is there.
  // A typed TRANS PROFIT (even 0) is never replaced. Off: a blank margin is 0, as before.
  const chargedTrans = num(d.charged_trans);
  const marginWorked = typedTransProfit === null && rules.fillBlanks && (chargedTrans !== null || inUsed !== null || outUsed !== null);
  const transProfit = typedTransProfit ?? (marginWorked ? money2((chargedTrans ?? 0) - (inUsed ?? 0) - (outUsed ?? 0)) : 0);
  const gross = saleFee + buyFee + transProfit - goodwill - ownCosts;
  const recordedBuyer = num(d.buyer_comm);
  const recordedSeller = num(d.seller_comm);
  const byRule = recordedBuyer === null && recordedSeller === null;
  const broughtInBy = d.buyer_rep || null;
  const soldBy = d.seller_rep || (auctionRow ? null : d.seller) || null;
  // d2dFillBlanks, one side recorded and the other blank: the blank side is 10% of its own fee when that side has a
  // rep (Darren's 10% rule); with no rep on that side it stays 0. Both blank: the 10% rule on both, as before.
  const buyerWorked = !byRule && recordedBuyer === null && rules.fillBlanks && !!broughtInBy;
  const sellerWorked = !byRule && recordedSeller === null && rules.fillBlanks && !!soldBy;
  const buyerComm = byRule || buyerWorked ? saleFee * FEE_COMM_PCT : recordedBuyer ?? 0;
  const sellerComm = byRule || sellerWorked ? buyFee * FEE_COMM_PCT : recordedSeller ?? 0;
  const vehicle = [d.year, d.make, d.model].filter((x) => x && String(x).trim()).join(" ") || null;
  const stock = d.stock_number ? String(d.stock_number).trim() : null;
  return {
    id: d.id,
    vin: d.vin,
    stock_number: stock,
    vehicle,
    sale_date: iso(d.sale_date),
    from_dealer: d.from_dealer || (auctionRow ? d.seller : null) || null,
    sold_to: d.sold_to || null,
    brought_in_by: broughtInBy,
    sold_by: soldBy,
    vehicle_price: num(d.vehicle_price) ?? 0,
    sale_fee: saleFee,
    buy_fee: buyFee,
    we_hauled: (num(d.charged_trans) ?? 0) > 0 || (inUsed ?? 0) > 0 || (outUsed ?? 0) > 0,
    trans_profit: transProfit,
    trans_profit_worked: marginWorked,
    buyer_comm_worked: buyerWorked,
    seller_comm_worked: sellerWorked,
    held_out: false, // set after the unwinds are linked (allDeals)
    charged_trans: chargedTrans,
    in_trans: inUsed,
    out_trans: outUsed,
    in_from_lines: typedIn === null && inUsed !== null,
    out_from_lines: typedOut === null && outUsed !== null,
    pdi_lines: pdiLines,
    kick_lines: kickLines,
    own_costs: ownCosts,
    cost_lines: lines.map((l) => ({ kind: l.kind, description: l.description, amount: l.amount, vendor: l.vendor, date: l.date, check: l.check, invoice: l.invoice })),
    // the lines beside a typed IN / OUT TRANS, for the data check (the typed one is used)
    line_in: lines.some((l) => l.kind === "in_trans") ? lineIn : null,
    line_out: lines.some((l) => l.kind === "out_trans") ? lineOut : null,
    goodwill,
    goodwill_typed: goodwillTyped,
    goodwill_register: goodwillRegister,
    goodwill_lines: register.map((r) => ({ type: r.type, amount: r.amount, who: r.who, company: r.company, date: r.date, paid: r.paid, note: r.note })),
    gross,
    typed_gross: num(d.gross),
    buyer_comm: buyerComm,
    seller_comm: sellerComm,
    comm_by_rule: byRule,
    buyer_comm_paid_at: iso(d.buyer_comm_paid_at),
    seller_comm_paid_at: iso(d.seller_comm_paid_at),
    net: gross - buyerComm - sellerComm,
    typed_net: num(d.net),
    sale_paid_at: iso(d.sale_paid_at),
    collected: !!d.sale_paid_at,
    unwind: /BB[2-9]{0,1}$/i.test(stock || "") || /BB[2-9]{0,1}$/i.test(String(d.vin || "").trim()),
    unwind_of: null,
    unwound_by: null,
    from_auction: fromAuction,
    missing_sale_fee: fromAuction && d.sale_fee === null,
  };
}

// Darren's link: the BB leg's stem matches the original's stock number, and the dealers swap sides.
// Here the VIN carries the BB too, so the base VIN is tried first, then his stock-number stem.
function linkUnwinds(deals: D2dBookDeal[]) {
  const byVin = new Map<string, D2dBookDeal>();
  const byStem = new Map<string, D2dBookDeal>();
  deals.forEach((d) => {
    if (d.unwind) return;
    byVin.set(up(d.vin), d);
    if (d.stock_number) byStem.set(up(d.stock_number).replace(/^[A-Z0-9]{2}/, ""), d);
  });
  deals.forEach((d) => {
    if (!d.unwind) return;
    const orig = byVin.get(up(d.vin).replace(/(BB[2-9]{0,1})+$/, "")) || byStem.get(up(d.stock_number).replace(/(BB[2-9]{0,1})+$/, ""));
    if (orig && up(orig.sold_to) === up(d.from_dealer) && up(orig.from_dealer) === up(d.sold_to)) {
      d.unwind_of = orig.stock_number || orig.vin;
      orig.unwound_by = d.stock_number || d.vin;
    }
  });
}

// One deal worked out, with its unwind link both ways ("Unwound by" on the original, "Reverses" on the BB
// leg). The link needs the other deals, so the whole book is read, as buildD2dBook does.
export async function workedDeal(row: Record<string, any>): Promise<D2dBookDeal> {
  const every = await allDeals();
  return every.find((d) => d.id === row.id) ?? toDeal(row);
}

const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
const money2 = (n: number) => Math.round(n * 100) / 100;

export type D2dPeriod = "all" | "ytd" | "mtd";

function inPeriod(date: string | null, period: D2dPeriod, today: string) {
  if (period === "all") return true;
  if (!date) return false;
  if (period === "ytd") return date.slice(0, 4) === today.slice(0, 4) && date <= today;
  return date.slice(0, 7) === today.slice(0, 7) && date <= today;
}

function totals(live: D2dBookDeal[]) {
  return {
    deals: live.length,
    saleFees: money2(sum(live, (d) => d.sale_fee)),
    buyFees: money2(sum(live, (d) => d.buy_fee)),
    transProfit: money2(sum(live, (d) => d.trans_profit)),
    goodwill: money2(sum(live, (d) => d.goodwill)),
    ownCosts: money2(sum(live, (d) => d.own_costs)), // dashboard-d2d package: the deals' own PDI and kicked transport
    gross: money2(sum(live, (d) => d.gross)),
    commission: money2(sum(live, (d) => d.buyer_comm + d.seller_comm)),
    net: money2(sum(live, (d) => d.net)),
    valueMoved: money2(sum(live, (d) => d.vehicle_price)),
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// dashboard-d2d package (2026-12-04): every deal worked out with its extras and unwind links, newest first
async function allDeals(): Promise<D2dBookDeal[]> {
  await ensureD2dBookColumns();
  const rows = await db("d2d_deal").orderBy("sale_date", "desc");
  const [extras, rules] = await Promise.all([loadDealExtras(), loadBookRules()]);
  const every = rows.map((d) => toDeal(d, extras.get(d.id), rules));
  linkUnwinds(every);
  // Darren's 17 Sept code holds out only the BB leg (the original stays in). Setting d2dUnwindBothHalves (off) holds
  // out the original it reverses too, so an unwound deal counts nowhere.
  for (const d of every) d.held_out = d.unwind || (rules.unwindBothHalves && !!d.unwound_by);
  return every;
}
/** The deals every figure counts (unwinds held out), for the Dashboard's D2D line. */
export async function liveD2dDeals(): Promise<D2dBookDeal[]> {
  return (await allDeals()).filter((d) => !d.held_out);
}

// Periods count to the book's as-of date (the newest date in the book, never after today in Phoenix), the
// same date the Dashboard, Dealers and the test scenarios use, not the server's UTC clock.
export async function buildD2dBook(period: D2dPeriod = "all", asOf?: string) {
  const today = asOf || (await bookAsOf());
  const every = await allDeals();
  const all = every.filter((d) => inPeriod(d.sale_date, period, today));
  // dashboard-d2d package (2026-12-04): held_out = the BB leg, and its original too with d2dUnwindBothHalves on
  const live = all.filter((d) => !d.held_out);
  const unwinds = all.filter((d) => d.unwind);
  const heldOriginals = all.filter((d) => d.held_out && !d.unwind);
  const notCollected = live.filter((d) => !d.collected);
  const losing = live.filter((d) => d.gross < 0);
  const hauled = live.filter((d) => d.we_hauled);
  const ids = (xs: D2dBookDeal[]) => xs.map((d) => d.id);

  // grouping (Darren's 4 Sept fold): by month, buying dealer, selling dealer
  const group = (key: (d: D2dBookDeal) => string, label: (k: string) => string) => {
    const m = new Map<string, D2dBookDeal[]>();
    live.forEach((d) => {
      const k = key(d);
      m.set(k, [...(m.get(k) || []), d]);
    });
    return Array.from(m.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, l]) => ({
        key: k,
        label: label(k),
        deals: l.length,
        price: money2(sum(l, (d) => d.vehicle_price)),
        fees: money2(sum(l, (d) => d.sale_fee + d.buy_fee)),
        gross: money2(sum(l, (d) => d.gross)),
        net: money2(sum(l, (d) => d.net)),
        notCollected: l.filter((d) => !d.collected).length,
        ids: ids(l),
      }));
  };
  const groups = {
    month: group(
      (d) => (d.sale_date ? d.sale_date.slice(0, 7) : "(no date)"),
      (k) => (/^\d{4}-\d{2}$/.test(k) ? `${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}` : k),
    ),
    buying: group((d) => d.sold_to || "(blank)", (k) => k),
    selling: group((d) => d.from_dealer || "(blank)", (k) => k),
  };

  // by dealer, both sides, with the loss ratio (the gross is credited once per side, so a dealer's own row
  // reads true; it is deliberately not summed across dealers)
  const byDealer = new Map<string, { from: number; to: number; gross: number; goodwill: number; lost: number; deals: Set<string> }>();
  live.forEach((d) => {
    ([[d.from_dealer, "from"], [d.sold_to, "to"]] as const).forEach(([name, side]) => {
      if (!name) return;
      const a = byDealer.get(name) || { from: 0, to: 0, gross: 0, goodwill: 0, lost: 0, deals: new Set<string>() };
      a[side] += 1;
      a.gross += d.gross;
      a.goodwill += d.goodwill;
      if (d.gross < 0) a.lost += 1;
      a.deals.add(d.id);
      byDealer.set(name, a);
    });
  });
  const dealers = Array.from(byDealer.entries())
    .map(([name, a]) => {
      const n = a.from + a.to;
      return { name, boughtFrom: a.from, soldTo: a.to, deals: n, gross: money2(a.gross), goodwill: money2(a.goodwill), losing: a.lost, lossRatio: n ? a.lost / n : 0, ids: Array.from(a.deals) };
    })
    .sort((x, y) => y.deals - x.deals || x.name.localeCompare(y.name));

  // who gets paid: fees each rep earned on, what was recorded as paid, what is not yet run
  const byRep = new Map<string, { broughtIn: number; sold: number; saleFees: number; buyFees: number; paid: number; recorded: number; notRun: number; deals: Set<string> }>();
  const repSlot = (k: string) => {
    const a = byRep.get(k) || { broughtIn: 0, sold: 0, saleFees: 0, buyFees: 0, paid: 0, recorded: 0, notRun: 0, deals: new Set<string>() };
    byRep.set(k, a);
    return a;
  };
  live.forEach((d) => {
    if (d.brought_in_by) {
      const a = repSlot(d.brought_in_by);
      a.broughtIn += 1;
      a.saleFees += d.sale_fee;
      a.recorded += d.buyer_comm;
      if (d.buyer_comm_paid_at) a.paid += d.buyer_comm;
      else if (d.buyer_comm) a.notRun += d.buyer_comm;
      a.deals.add(d.id);
    }
    if (d.sold_by) {
      const b = repSlot(d.sold_by);
      b.sold += 1;
      b.buyFees += d.buy_fee;
      b.recorded += d.seller_comm;
      if (d.seller_comm_paid_at) b.paid += d.seller_comm;
      else if (d.seller_comm) b.notRun += d.seller_comm;
      b.deals.add(d.id);
    }
  });
  const reps = Array.from(byRep.entries())
    .map(([name, a]) => ({ name, broughtIn: a.broughtIn, sold: a.sold, saleFees: money2(a.saleFees), buyFees: money2(a.buyFees), commission: money2(a.recorded), paid: money2(a.paid), notRun: money2(a.notRun), ids: Array.from(a.deals) }))
    .sort((x, y) => y.commission - x.commission || x.name.localeCompare(y.name));
  const noRep = live.filter((d) => !d.brought_in_by && !d.sold_by);

  // its own data check: does the typed arithmetic hold?
  const grossOff = live.filter((d) => d.typed_gross !== null && Math.abs(d.typed_gross - d.gross) > CENT);
  const netOff = live.filter((d) => d.typed_net !== null && Math.abs(d.typed_net - d.net) > CENT);
  const commOff = live.filter(
    (d) => !d.comm_by_rule && (Math.abs(d.buyer_comm - d.sale_fee * FEE_COMM_PCT) > CENT || Math.abs(d.seller_comm - d.buy_fee * FEE_COMM_PCT) > CENT),
  );
  const unlinkedUnwinds = unwinds.filter((d) => !d.unwind_of);
  // dashboard-d2d package (2026-12-04): an AUCTION_IN / OUT_TRANS line beside a typed IN / OUT TRANS that disagrees
  const costLinesOff = live.filter(
    (d) => (!d.in_from_lines && d.line_in !== null && d.in_trans !== null && Math.abs(d.line_in - d.in_trans) > CENT) || (!d.out_from_lines && d.line_out !== null && d.out_trans !== null && Math.abs(d.line_out - d.out_trans) > CENT),
  );
  const check = {
    grossOff: grossOff.map((d) => ({ id: d.id, stock: d.stock_number || d.vin, typed: d.typed_gross, worked: d.gross })),
    netOff: netOff.map((d) => ({ id: d.id, stock: d.stock_number || d.vin, typed: d.typed_net, worked: d.net })),
    commOff: commOff.map((d) => ({ id: d.id, stock: d.stock_number || d.vin, buyerComm: d.buyer_comm, sellerComm: d.seller_comm, saleFee: d.sale_fee, buyFee: d.buy_fee })),
    commByRule: live.filter((d) => d.comm_by_rule).length,
    missingSaleFee: live.filter((d) => d.missing_sale_fee || d.sale_fee === 0).length,
    noRep: noRep.length,
    noFromDealer: live.filter((d) => !d.from_dealer).length,
    unlinkedUnwinds: unlinkedUnwinds.map((d) => d.stock_number || d.vin),
    withTypedGross: live.filter((d) => d.typed_gross !== null).length,
    withTypedNet: live.filter((d) => d.typed_net !== null).length,
    // dashboard-d2d package (2026-12-04)
    costLinesOff: costLinesOff.map((d) => ({ id: d.id, stock: d.stock_number || d.vin, typedIn: d.in_from_lines ? null : d.in_trans, lineIn: d.line_in, typedOut: d.out_from_lines ? null : d.out_trans, lineOut: d.line_out })),
    withCostLines: live.filter((d) => d.cost_lines.length).length,
    marginWorked: live.filter((d) => d.trans_profit_worked).length,
    commWorked: live.filter((d) => d.buyer_comm_worked || d.seller_comm_worked).length,
  };

  // month to date and year to date are always given, whatever period is picked
  const periodTotals = (p: D2dPeriod) => totals(every.filter((d) => !d.held_out && inPeriod(d.sale_date, p, today)));

  return {
    period,
    today,
    feeCommPct: FEE_COMM_PCT,
    totals: totals(live),
    mtd: periodTotals("mtd"),
    ytd: periodTotals("ytd"),
    unwindCount: unwinds.length,
    // dashboard-d2d package (2026-12-04): originals held out with their unwind (d2dUnwindBothHalves on)
    unwoundHeldOut: ids(heldOriginals),
    unwindBothHalves: !!(await getSetting("d2dUnwindBothHalves")),
    notCollected: { deals: notCollected.length, gross: money2(sum(notCollected, (d) => d.gross)) },
    losing: { deals: losing.length, gross: money2(sum(losing, (d) => d.gross)) },
    hauled: hauled.length,
    withSaleFee: live.filter((d) => d.sale_fee).length,
    withBuyFee: live.filter((d) => d.buy_fee).length,
    fromAuctionMissingFee: live.filter((d) => d.missing_sale_fee).length,
    sets: { live: ids(live), unwinds: ids(unwinds), notCollected: ids(notCollected), losing: ids(losing), hauled: ids(hauled) },
    groups,
    dealers,
    reps,
    check,
    deals: all,
  };
}
