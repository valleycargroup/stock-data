import db from "../db";
import { foldName } from "../nameFold";
import { bookConfigNow, isBuyCenter, loadBookConfig } from "../bookConfig";
import type { Lane } from "./schema";
import { ensureRetailColumns } from "./sheetTables";
import { payrollRules } from "./settings";
import { ensureBookExtras } from "../bookExtras";
import { datelessDeliveryPays } from "../openCars";
import { resalesToCheck } from "../carResale";
import { paymentsOffTheirLine } from "./commissionPayments";
import type { Knex } from "knex";

// The book's commission lines as the pay run reads them, which lane each pays in, and its gate.
//
// THE GATE, by lane (his GATES table; the lane comes from the CAR's channel, as in his buildRun):
//   wholesale   a non-Buy-Center car with a sale price; delivered AND the buying dealer paid
//   bc          a Buy Center car (a channel that counts as Buy Center in Settings > Book setup), or a Buy Center commission line; we paid for it
//   retail      a car with RETAIL GROSS (his pool: v.retailGross !== 0): its buyer / seller commission; funded.
//               Funded = the funded date typed on the car, or (Settings > Book Rules (Payroll), on by default, as his code
//               does: gateMet retail = v.dPaid) its SALE PAID DATE. Such a car pays in the retail lane only, so
//               it is never paid twice (his code offered it on the wholesale run as well). Settings > Book Rules (Payroll)
//               "Retail cars pay in the Retail lane" off puts them back in the wholesale lane.

// Names on a side that are not a person to pay (his HOUSE_BUYER / HOUSE_SELLER / TRADE_BUYER / OWNER_NAME).
export const NOT_A_PERSON = new Set(["BUY CENTER", "NOT WHOLESALED", "TRADE", "DARREN COLBY"]);

export interface BookLine {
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
  retail_gross: number | null;
  funded_at: string | null; // typed on the car
  funded: string | null; // the retail gate: funded_at, or the sale paid date when the setting says so
  retail: boolean; // pays in the retail lane (a car with RETAIL GROSS, and the retail lane on)
  // titles-dealers-reps package (2026-12-04): the DELIVERED sheet says delivered with no date, and whether that may
  // pass the gate (Settings > Book Rules "A car delivered with no date can be paid"; off = Darren's rule, it waits)
  delivered_no_date?: boolean;
  dateless_pays?: boolean;
  // Settings > Book Rules (Payroll): a Buy Center car's seller commission waits for delivered + dealer paid
  bc_seller_waits?: boolean;
  // the car was sold again and nobody has checked who sold it this time (lib/carResale.ts): its seller line waits
  resale_check?: boolean;
  // Payroll > Sheet view
  sale_date?: string | null;
  vehicle?: string | null;
  check_number?: string | null;
  paid_from?: string | null;
  payment_id?: string | null;
  payment_typed_by?: string | null;
  run_date?: string | null; // paid in a pay run closed here
  // a payment typed for this commission before the sheet changed its amount or person: the line waits for a person
  paid_before?: { id: string; staff: string; amount: number; date: string } | null;
}

const lineKey = (vehicleId: string, type: string, staff: string, amount: number) => `${vehicleId}|${type}|${staff}|${amount.toFixed(2)}`;

// vehicleId: just that car's lines (the car page); left out, every line in the book (Payroll)
// q: read the lines inside a transaction that has changed or locked them
export async function loadBookLines(vehicleId?: string, q: Knex | Knex.Transaction = db): Promise<BookLine[]> {
  await loadBookConfig(); // laneOf reads the channels (Settings > Book setup)
  await ensureRetailColumns();
  const rules = await payrollRules();
  await ensureBookExtras();
  const datelessPays = await datelessDeliveryPays();
  const toCheck = new Set((await resalesToCheck()).map((r) => r.vehicleId));
  const offTheirLine = await paymentsOffTheirLine(vehicleId); // also makes the columns below
  const rows = await q("vehicle_commission as c")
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
      "v.retail_gross",
      db.raw("to_char(v.funded_at, 'YYYY-MM-DD') as funded_at"),
      "v.delivered_no_date",
      "c.check_number",
      "c.paid_from",
      "c.payment_id",
      "c.payment_typed_by",
      "v.year",
      "v.make",
      "v.model",
      db.raw("to_char(v.sale_date, 'YYYY-MM-DD') as sale_date"),
    )
    .modify((b) => {
      if (vehicleId) b.where("c.vehicle_id", vehicleId);
    });
  const lines: BookLine[] = rows.map((r: Record<string, unknown>) => {
    const retailGross = r.retail_gross === null || r.retail_gross === undefined ? null : Number(r.retail_gross);
    const fundedAt = (r.funded_at as string | null) ?? null;
    const dealerPaid = (r.dealer_paid_at as string | null) ?? null;
    return {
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
      retail_gross: retailGross,
      funded_at: fundedAt,
      funded: fundedAt ?? (rules.retailSalePaidFunded ? dealerPaid : null),
      retail: rules.retailLane && !!retailGross,
      delivered_no_date: !r.delivered_at && !!r.delivered_no_date,
      dateless_pays: datelessPays,
      bc_seller_waits: rules.bcSellerWaits,
      resale_check: r.commission_type === "wholesale_seller" && toCheck.has(r.vehicle_id as string),
      sale_date: (r.sale_date as string | null) ?? null,
      vehicle: [r.year, r.make, r.model].filter(Boolean).join(" ") || null,
      check_number: (r.check_number as string | null) ?? null,
      paid_from: (r.paid_from as string | null) ?? null,
      payment_id: (r.payment_id as string | null) ?? null,
      payment_typed_by: (r.payment_typed_by as string | null) ?? null,
    };
  });
  await matchClosedRuns(lines);
  for (const p of offTheirLine) {
    // wholesale has one line a side, so whoever is on it now; Buy Center has one a person
    const staff = foldName(p.staff);
    const line = lines.find((l) => l.vehicle_id === p.vehicle_id && l.commission_type === p.commission_type && !isPaid(l) && !l.paid_before && (l.staff === staff || l.commission_type.startsWith("wholesale_")));
    if (line) line.paid_before = { id: p.id, staff, amount: Number(p.amount), date: p.typed.paid_date as string };
  }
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
    const k = lineKey(c.vehicle_id, c.commission_type, foldName(c.staff_id), Number(c.amount));
    const hit = (byKey.get(k) ?? []).find((l) => !used.has(l.id) && l.paid_at === c.pay_date);
    if (hit) {
      used.add(hit.id);
      hit.run_date = c.pay_date;
    } else lost.push({ key: k, date: c.pay_date });
  }
  for (const c of lost) {
    const hit = (byKey.get(c.key) ?? []).find((l) => !used.has(l.id) && !l.paid_at);
    if (hit) {
      used.add(hit.id);
      hit.paid_here = c.date;
      hit.run_date = c.date;
    }
  }
}

export const isPaid = (l: BookLine) => !!l.paid_at || !!l.paid_here;

// Which lane a commission line pays in (his buildRun pool): the CAR's channel decides.
export function laneOf(l: { commission_type: string; channel: string | null; sale_price: number | null; retail?: boolean }): Lane | null {
  if (l.commission_type === "bc_buyer") return "bc";
  if (l.retail) return "retail"; // a car with RETAIL GROSS (Settings > Book Rules (Payroll): retail lane on)
  if (isBuyCenter(bookConfigNow(), l.channel, { anyCase: true })) return "bc"; // a channel that counts as Buy Center
  if ((l.sale_price ?? 0) > 0) return "wholesale";
  return null; // not sold yet: not on any run (his pool needs v.sale > 0)
}

// The date a car cleared its gate - the later of the two things the wholesale gate needs.
// The gate a line waits on: its lane's, except a Buy Center car's seller line when the setting says it waits as on a
// wholesale car (it still pays on the Buy Center run).
export function gateOf(l: BookLine, lane: Lane): Lane {
  return lane === "bc" && l.commission_type === "wholesale_seller" && l.bc_seller_waits ? "wholesale" : lane;
}

export function gateMet(l: BookLine, runLane: Lane): string | null {
  return l.resale_check || l.paid_before ? null : datesMet(l, runLane);
}

function datesMet(l: BookLine, runLane: Lane): string | null {
  const lane = gateOf(l, runLane);
  if (lane === "bc") return l.paid_for_at;
  if (lane === "retail") return l.funded;
  // delivered with no date (DELIVERED sheet): passes only when Settings > Book Rules allows it, on the dealer-paid date
  if (!l.delivered_at && l.delivered_no_date && l.dateless_pays && l.dealer_paid_at) return l.dealer_paid_at;
  if (!l.delivered_at || !l.dealer_paid_at) return null;
  return l.delivered_at > l.dealer_paid_at ? l.delivered_at : l.dealer_paid_at;
}

export function gateMissing(l: BookLine, runLane: Lane): string {
  if (l.paid_before) return `a check on Payroll > Sheet view: ${l.paid_before.staff} $${l.paid_before.amount.toFixed(2)} was typed as paid ${l.paid_before.date}, then the sheet changed`;
  if (l.resale_check && datesMet(l, runLane)) return "a check of who sold it (the car was sold again)";
  const lane = gateOf(l, runLane);
  if (lane === "bc") return "we have not paid for it yet";
  if (lane === "retail") return "not funded yet";
  if (!l.delivered_at && l.delivered_no_date && !l.dateless_pays) return l.dealer_paid_at ? "delivered with no date: key the delivered date" : "delivered with no date: key the delivered date + dealer payment";
  if (!l.delivered_at && !l.dealer_paid_at) return "delivery + dealer payment";
  return !l.delivered_at ? "delivery date" : "dealer payment";
}

// Where a commission line stands with Payroll, by the same lanes and gates as a pay run (the car page's Eligible column)
export type PayStatus = { status: "paid" | "ready" | "waiting" | "no_lane"; date: string | null; note: string };
export function payStatus(l: BookLine): PayStatus {
  if (isPaid(l)) return { status: "paid", date: l.paid_at ?? l.paid_here, note: l.paid_at ? "paid" : "paid in a pay run here" };
  const lane = laneOf(l);
  if (!lane) return { status: "no_lane", date: null, note: "not sold yet" };
  const met = gateMet(l, lane);
  if (met) return { status: "ready", date: met, note: "ready to pay" };
  return { status: "waiting", date: null, note: `waiting on ${gateMissing(l, lane)}` };
}

export const roleOf = (type: string) => (type === "wholesale_buyer" ? "buyer" : type === "wholesale_seller" ? "seller" : type === "bc_buyer" ? "buy center" : type);

export const GATE_RULES: Record<Lane, string> = {
  wholesale: "delivered AND the buying dealer paid",
  bc: "we paid for the vehicle",
  retail: "funded by the bank, or cash in the bank",
};
