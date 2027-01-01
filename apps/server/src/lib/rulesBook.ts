import { CAR_COST_TYPES } from "./carCost";
import { parseSheet } from "./csvSheet";
import type { Knex } from "knex";
import db from "./db";
import { businessToday } from "./businessDay";
import { baseVin } from "./vin";
import { BC_EXCLUDE, foldName } from "./nameFold";
import { ensureRepColumns } from "./reps";
import { auctionFeeCounts, auctionFeeOf, ensureBookExtras } from "./bookExtras";
import { openCarDefinition } from "./openCars";
import { getSetting } from "./appSettings";
import type { ReportLine } from "./importReport";
import { activeMarkets, foldLocation, bookConfigNow, fleetAccountNames, foldFleetLoose, isBuyCenter, isDriveway, isFleet, loadBookConfig } from "./bookConfig";

// Rules & Data Check (VB-811 rebuild of Darren's "Rules", "Data check" and "Fleet audit" tabs, 17 Sept face,
// source/part5_checks.js and part4_faces.js). Every figure here is recomputed from the book on each request;
// nothing is cached and nothing on the page is a typed-in number ("a figure written into prose is correct on
// the day it is written and wrong on every day after it" - Darren's own comment in part5_checks.js).
//
// Darren's definitions, mapped to the book:
//   sold = SALE DATE (sale_date) · paid = SALE PAID DATE (dealer_paid_at) · delivered = D-DELV (delivered_at)
//   paid for = PAID FOR DATE (paid_for_at) · CFAS funded = CFAS flag or CFAS PMT date (cfas_flag, cfas_funded_at)
//   total cost = purchase + pack + recon + in / out / kicked transport (cost lines)
//   gross = sale − total cost − buy fee · net = gross − seller comm − buyer comm
//   buyer comm = (gross − seller flat) ÷ 2 · seller flat $100 when two different people are on the car,
//   none when the buyer sold it himself, none when Darren is the seller.

export const SELLER_FLAT = 100;
// the fleet accounts are in Settings > Book setup > Fleet accounts (lib/bookConfig.ts)
export const fleetAccounts = (): string[] => fleetAccountNames(bookConfigNow());
const MIN_GPU_CARS = 5; // Darren: GPU greyed under 5 cars sold
const TITLE_STALE = 7; // part4i_titles.js: in the post this long with nobody marking it

// ---------------------------------------------------------------- lead source table (Darren's LEAD_SOURCE)

let leadTableReady = false;
export async function ensureLeadSourceTable(): Promise<void> {
  if (leadTableReady) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS lead_source (
      vin text PRIMARY KEY,
      base_vin text NOT NULL,
      stock_number text,
      source text,
      crm_purchase_date date,
      booker text,
      crm_buyer text,
      uploaded_at timestamptz NOT NULL DEFAULT now(),
      uploaded_by text
    )`);
  await db.raw("CREATE INDEX IF NOT EXISTS idx_lead_source_base_vin ON lead_source (base_vin)");
  leadTableReady = true;
}

// Darren's engine (part2_engine.js): the CRM's "facebook" is Facebook MARKETPLACE - a listing the team found,
// not an advert anybody paid for. The other folds are the CRM's own double spellings (car-com / cars-com,
// accu-trade / accutrade, offer-up).
export function foldLeadSource(raw: string | null | undefined): string {
  const s = String(raw || "").trim().toUpperCase();
  if (!s) return "";
  if (s === "FACEBOOK") return "FACEBOOK MARKETPLACE";
  if (s === "CAR-COM" || s === "CARS-COM" || s === "CARS.COM" || s === "CAR.COM") return "CARS.COM";
  if (s === "ACCUTRADE" || s === "ACCU-TRADE") return "ACCU-TRADE";
  if (s === "OFFER-UP" || s === "OFFERUP") return "OFFER UP";
  return s;
}

// Darren's originState() and ORIGIN_STATE (part2_engine.js): "CITY, ST", or an auction lane / region name.
const US_STATES = new Set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(" "));
const ORIGIN_STATE: Record<string, string> = {
  "SALT LAKE CITY": "UT", PENNSYLVANIA: "PA", "SOUTHERN CAL": "CA", "SOUTHERN CALIFORNIA": "CA", PHOENIX: "AZ", RIVERSIDE: "CA", DALLAS: "TX",
  UTAH: "UT", "SAN FRANCISCO": "CA", "SAN FRANCISCO BAY": "CA", OHIO: "OH", DETROIT: "MI", ORLANDO: "FL", DENVER: "CO", "TEXAS HOBBY": "TX",
  FONTANA: "CA", GEORGIA: "GA", NEVADA: "NV", NASHVILLE: "TN", TOLLESON: "AZ", CHICAGO: "IL", TAMPA: "FL", OCEANSIDE: "CA", "NEW MEXICO": "NM",
  FLINT: "MI", "NORTHSTAR MINNESOTA": "MN", CHANDLER: "AZ", "ST LOUIS": "MO", "LOS ANGELES": "CA", "SAN ANTONIO": "TX", MEMPHIS: "TN",
  PENSACOLA: "FL", SEATTLE: "WA", PORTLAND: "OR", ATLANTA: "GA", HOUSTON: "TX", MINNEAPOLIS: "MN", MILWAUKEE: "WI", "KANSAS CITY": "MO",
  "OKLAHOMA CITY": "OK", ALBUQUERQUE: "NM", TUCSON: "AZ", MESA: "AZ", ARIZONA: "AZ", TEXAS: "TX", CALIFORNIA: "CA", FLORIDA: "FL", COLORADO: "CO",
  "NEW JERSEY": "NJ", TENNESSEE: "TN", MISSOURI: "MO", MICHIGAN: "MI", ALABAMA: "AL", LOUISIANA: "LA", OREGON: "OR", WASHINGTON: "WA",
  ILLINOIS: "IL", INDIANA: "IN",
};
export function originState(o: string): string {
  let t = String(o || "").toUpperCase().replace(/\./g, "").trim();
  if (!t) return "";
  const m = t.match(/[,\s]([A-Z]{2})$/);
  if (m && US_STATES.has(m[1])) return m[1];
  t = t.replace(/,/g, " ").replace(/\s+/g, " ").trim();
  return ORIGIN_STATE[t] || "";
}

// The FLEET BC box is typed by hand: HERCRENTALS, EZK LIQUIDATOR, UNTIED RENTALS are the same four accounts.
// Folded for naming where a car came from; anything else is kept as typed. The accounts, their spellings and
// the looser matches used here are in Settings > Book setup > Fleet accounts.
export function foldFleetAccount(raw: string | null | undefined): string {
  return foldFleetLoose(bookConfigNow(), raw);
}

function dateOf(v: string | undefined): string | null {
  const t = String(v || "").trim();
  if (!t) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

// The LEAD_SOURCE sheet is a full extract each time (VIN, STOCK, LEAD SOURCE, CRM PURCHASE DATE, BOOKER, CRM BUYER),
// so an upload replaces the previous one.
export async function ingestLeadSourceCsv(csvText: string, by: string | null) {
  await ensureLeadSourceTable();
  const rows: Record<string, string>[] = parseSheet(csvText, { columns: true });
  if (rows.length && !("VIN" in rows[0]) ) throw new Error("This doesn't look like the LEAD_SOURCE sheet (no VIN column)");
  if (rows.length && !("LEAD SOURCE" in rows[0])) throw new Error("This doesn't look like the LEAD_SOURCE sheet (no LEAD SOURCE column)");
  // what the upload does not take, and why (lib/importReport.ts)
  const report: ReportLine[] = [];
  const rowOf = new Map<string, number>();
  const byVin = new Map<string, Record<string, unknown>>();
  for (const [i, r] of rows.entries()) {
    const rowNumber = i + 2;
    const vin = String(r["VIN"] || "").trim().toUpperCase();
    const stock = String(r["STOCK"] || "").trim() || null;
    if (!vin) {
      if (Object.values(r).some((v) => String(v ?? "").trim())) {
        report.push({ kind: "skipped", rowNumber, vin: null, stock, column: "VIN", sheetValue: null, bookValue: null, reason: "No VIN: a lead source is matched to its car by VIN." });
      }
      continue;
    }
    const purchased = String(r["CRM PURCHASE DATE"] || "").trim();
    if (purchased && !dateOf(purchased)) {
      report.push({ kind: "unreadable", rowNumber, vin, stock, column: "CRM PURCHASE DATE", sheetValue: purchased, bookValue: null, reason: "Not a date the upload can read, so it was taken as blank." });
    }
    const earlier = rowOf.get(vin);
    if (earlier !== undefined) {
      report.push({ kind: "skipped", rowNumber: earlier, vin, stock: (byVin.get(vin)?.stock_number as string | null) ?? null, column: "VIN", sheetValue: vin, bookValue: null, reason: `The VIN is on the sheet more than once; the last one (row ${rowNumber}) was used.` });
    }
    rowOf.set(vin, rowNumber);
    byVin.set(vin, {
      vin,
      base_vin: baseVin(vin),
      stock_number: String(r["STOCK"] || "").trim() || null,
      source: foldLeadSource(r["LEAD SOURCE"]) || null,
      crm_purchase_date: dateOf(r["CRM PURCHASE DATE"]),
      booker: String(r["BOOKER"] || "").trim() ? foldName(r["BOOKER"]) : null,
      crm_buyer: String(r["CRM BUYER"] || "").trim() ? foldName(r["CRM BUYER"]) : null,
      uploaded_by: by,
    });
  }
  const list = Array.from(byVin.values());
  await db.transaction(async (trx) => {
    await trx("lead_source").del();
    for (let i = 0; i < list.length; i += 500) await trx("lead_source").insert(list.slice(i, i + 500));
  });
  const bookBases = new Set((await db("vehicle").select("vin")).map((v) => baseVin(String(v.vin || ""))));
  const matched = new Set(list.map((l) => l.base_vin as string).filter((b) => bookBases.has(b))).size;
  for (const l of list) {
    if (bookBases.has(l.base_vin as string)) continue;
    report.push({
      kind: "unmatched",
      rowNumber: rowOf.get(l.vin as string) ?? null,
      vin: l.vin as string,
      stock: (l.stock_number as string | null) ?? null,
      column: "VIN",
      sheetValue: l.vin as string,
      bookValue: null,
      reason: "No car in the book has this VIN; the lead source was kept but counts for no car until the car is added or the VIN corrected.",
    });
  }
  return { rows: rows.length, loaded: list.length, matchedCars: matched, report };
}

// ---------------------------------------------------------------- the book, loaded once per request

export interface BookCar {
  id: string;
  vin: string;
  base: string;
  bb: boolean;
  stock: string;
  location: string;
  channel: string;
  origin: string;
  from: string;
  fleetTag: string;
  purchase: number | null;
  purchaseDate: string | null;
  pack: number;
  sale: number | null;
  saleDate: string | null;
  soldTo: string;
  buyFee: number;
  buyFeeKnown: boolean;
  delivered: string | null;
  // titles-dealers-reps package (2026-12-04): delivered on the DELIVERED sheet's word, with no date (lib/deliveredRegister.ts)
  deliveredNoDate: boolean;
  dealerPaid: string | null;
  paidFor: string | null;
  cfasFlag: boolean;
  cfasFunded: string | null;
  titleStatus: string;
  titleShipped: string | null;
  titlePresent: string | null;
  titleNumber: string;
  sheetTotalCost: number | null;
  sheetGross: number | null;
  sheetNet: number | null;
  costs: number; // the cost lines in the car's total cost (recon, transport, kicked; not retail PDI: lib/carCost.ts)
  kickedTrans: number;
  kickedLines: number;
  retailRecon: number;
  totalCost: number; // purchase + pack + costs (+ the auction fee paid, while Settings > Book Rules counts it)
  auctionFee: number; // the auction fee paid as it counts in totalCost (0 when the setting is off)
  gross: number | null; // the book's own: sale − total cost − buy fee
  sold: boolean;
  buyer: { name: string; amount: number; paidAt: string | null } | null;
  seller: { name: string; amount: number; paidAt: string | null } | null;
  bcLines: { name: string; amount: number; paidAt: string | null }[];
  leadSource: string;
  leadFrom: "sheet" | "crm" | "";
  leadBooker: string;
  leadCrmBuyer: string;
  leadCrmDate: string | null;
  fcKicked: boolean;
  // the sheet's BUYER / SELLER names (kept even when the commission is $0), KICKED, D.O.G. and DATE TITLE SENT
  buyerRep: string;
  sellerRep: string;
  kickedAt: string | null;
  grounded: string | null;
  titleSent: string | null;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
const isDarren = (name: string) => name.toUpperCase().includes("DARREN");

// opts.base: only the rows of one car (its base VIN, so the original and any BB rows) - for the car page.
export async function loadBook(opts: { base?: string } = {}): Promise<BookCar[]> {
  const cfg = await loadBookConfig(); // fleet accounts and channels (Settings > Book setup)
  await Promise.all([ensureLeadSourceTable(), ensureRepColumns(), ensureBookExtras()]);
  const d = (col: string) => db.raw(`to_char(${col}, 'YYYY-MM-DD') as ${col}`);
  const one = opts.base !== undefined;
  const vq = db("vehicle").select(
    "id", "vin", "stock_number", "location", "channel", "origin", "from_raw", "fleet_bc_raw", "purchase_price", "pack_amount",
    "sale_price", "sold_to", "buy_fee", "cfas_flag", "title_status", "title_number", "source_total_cost", "source_gross", "source_net",
    "buyer_rep", "seller_rep", "delivered_no_date", "auction_fee",
    d("purchase_date"), d("sale_date"), d("delivered_at"), d("dealer_paid_at"), d("paid_for_at"), d("cfas_funded_at"),
    d("title_shipped_at"), d("title_present_at"), d("kicked_at"), d("grounded_at"), d("title_sent_at"),
  );
  if (one) vq.whereRaw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') = ?", [opts.base as string]);
  const vehicles = await vq;
  const ids = vehicles.map((v) => v.id as string);
  const scope = (q: Knex.QueryBuilder, col: string): Knex.QueryBuilder => (one ? q.whereIn(col, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]) : q);
  const baseScope = (q: Knex.QueryBuilder): Knex.QueryBuilder => (one ? q.where("base_vin", opts.base as string) : q);
  type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const [costRows, commRows, leadRows, crmRows, fcRows]: Row[][] = await Promise.all([
    scope(db("vehicle_cost_line"), "vehicle_id")
      .whereIn("cost_type", [...CAR_COST_TYPES, "retail_pdi"])
      .select(
        "vehicle_id",
        db.raw("sum(case when cost_type <> 'retail_pdi' then amount else 0 end) as total"),
        db.raw("sum(case when description like '[KICKED]%' then amount else 0 end) as kicked"),
        db.raw("sum(case when description like '[KICKED]%' then 1 else 0 end) as kicked_n"),
        db.raw("sum(case when cost_type = 'retail_pdi' then amount else 0 end) as retail"),
      )
      .groupBy("vehicle_id"),
    scope(db("vehicle_commission"), "vehicle_id").select("vehicle_id", "commission_type", "staff_id", "amount", db.raw("to_char(paid_at, 'YYYY-MM-DD') as paid_at")),
    baseScope(db("lead_source")).select("vin", "base_vin", "source", "booker", "crm_buyer", db.raw("to_char(crm_purchase_date, 'YYYY-MM-DD') as crm_purchase_date")),
    baseScope(db("crm_vehicle")).select("base_vin", "source", "booker", "buyer", db.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date")).catch(() => []),
    baseScope(db("fleet_command_vehicle")).where({ kicked: true }).select("base_vin", "kicks").catch(() => []),
  ]);

  const costBy = new Map(costRows.map((r) => [r.vehicle_id as string, r]));
  const feeCounts = await auctionFeeCounts();
  const commBy = new Map<string, typeof commRows>();
  for (const c of commRows) {
    const list = commBy.get(c.vehicle_id) || [];
    list.push(c);
    commBy.set(c.vehicle_id, list);
  }
  const leadByVin = new Map(leadRows.map((l) => [l.vin as string, l]));
  const leadByBase = new Map(leadRows.map((l) => [l.base_vin as string, l]));
  const crmByBase = new Map((crmRows as { base_vin: string }[]).map((c) => [String(c.base_vin || "").toUpperCase(), c as Record<string, string | null>]));
  // a car Fleet Command only bought back (VB-859) is not a kick; an older kicked car with no list still is
  const fcKicked = new Set(
    (fcRows as { base_vin: string; kicks?: { type?: string }[] }[])
      .filter((r) => !Array.isArray(r.kicks) || r.kicks.length === 0 || r.kicks.some((k) => k?.type !== "buyback"))
      .map((r) => String(r.base_vin || "").toUpperCase()),
  );

  return vehicles.map((v) => {
    const vin = String(v.vin || "").trim().toUpperCase();
    const base = baseVin(vin);
    const c = costBy.get(v.id);
    const costs = Number(c?.total || 0);
    const purchase = num(v.purchase_price);
    const pack = Number(v.pack_amount || 0);
    const sale = num(v.sale_price);
    const buyFee = Number(v.buy_fee || 0);
    const auctionFee = auctionFeeOf(v, feeCounts);
    const totalCost = (purchase || 0) + pack + costs + auctionFee;
    const comms = commBy.get(v.id) || [];
    const line = (type: string) => {
      const l = comms.find((x) => x.commission_type === type);
      return l ? { name: foldName(l.staff_id), amount: Number(l.amount), paidAt: l.paid_at || null } : null;
    };
    const lead = leadByVin.get(vin) || leadByBase.get(base);
    const crm = crmByBase.get(base);
    const crmSource = foldLeadSource(crm?.source);
    const car: BookCar = {
      id: v.id,
      vin,
      base,
      bb: vin !== base,
      stock: String(v.stock_number || "").trim(),
      location: String(foldLocation(cfg, v.location) || "").trim(),
      channel: String(v.channel || "").trim(),
      origin: String(v.origin || "").trim(),
      from: String(v.from_raw || "").trim().toUpperCase(),
      fleetTag: foldFleetLoose(cfg, v.fleet_bc_raw),
      purchase,
      purchaseDate: v.purchase_date,
      pack,
      sale,
      saleDate: v.sale_date,
      soldTo: String(v.sold_to || "").trim().toUpperCase(),
      buyFee,
      buyFeeKnown: v.buy_fee !== null,
      delivered: v.delivered_at,
      deliveredNoDate: !v.delivered_at && !!v.delivered_no_date,
      dealerPaid: v.dealer_paid_at,
      paidFor: v.paid_for_at,
      cfasFlag: !!v.cfas_flag,
      cfasFunded: v.cfas_funded_at,
      titleStatus: String(v.title_status || "").trim(),
      titleShipped: v.title_shipped_at,
      titlePresent: v.title_present_at,
      titleNumber: String(v.title_number || "").trim(),
      sheetTotalCost: num(v.source_total_cost),
      sheetGross: num(v.source_gross),
      sheetNet: num(v.source_net),
      costs,
      kickedTrans: Number(c?.kicked || 0),
      kickedLines: Number(c?.kicked_n || 0),
      retailRecon: Number(c?.retail || 0),
      totalCost,
      auctionFee,
      gross: sale === null ? null : sale - totalCost - buyFee,
      sold: !!v.sale_date,
      buyer: line("wholesale_buyer"),
      seller: line("wholesale_seller"),
      bcLines: comms
        .filter((x) => x.commission_type === "bc_buyer" || x.commission_type === "booker")
        .map((x) => ({ name: foldName(x.staff_id), amount: Number(x.amount), paidAt: x.paid_at || null })),
      leadSource: lead?.source || crmSource || "",
      leadFrom: lead?.source ? "sheet" : crmSource ? "crm" : "",
      leadBooker: lead?.booker || (crm?.booker ? foldName(crm.booker) : ""),
      leadCrmBuyer: lead?.crm_buyer || (crm?.buyer ? foldName(crm.buyer) : ""),
      leadCrmDate: lead?.crm_purchase_date || crm?.purchase_date || null,
      fcKicked: fcKicked.has(base),
      buyerRep: v.buyer_rep ? foldName(v.buyer_rep) : "",
      sellerRep: v.seller_rep ? foldName(v.seller_rep) : "",
      kickedAt: v.kicked_at,
      grounded: v.grounded_at,
      titleSent: v.title_sent_at,
    };
    return car;
  });
}

// ---------------------------------------------------------------- money rules (part5_checks.js verify())

export interface RuleResult {
  key: string;
  label: string;
  formula: string;
  ok: number;
  n: number;
  note?: string;
  kind: "rate" | "breaks"; // "breaks": the book can only show the cars that break the rule
  missIds: string[];
}

const EPS = 1; // the existing rules use $1; Darren used 2 cents on his own sheet - see the page note

export function moneyRules(book: BookCar[]): RuleResult[] {
  const sold = book.filter((v) => v.sold && v.sale !== null);
  const out: RuleResult[] = [];
  const rule = (key: string, label: string, formula: string, list: BookCar[], pass: (v: BookCar) => boolean, note?: string, kind: "rate" | "breaks" = "rate") => {
    const miss = list.filter((v) => !pass(v));
    out.push({ key, label, formula, ok: list.length - miss.length, n: list.length, note, kind, missIds: miss.map((v) => v.id) });
  };
  const withSheet = sold.filter((v) => v.sheetTotalCost !== null);
  rule("cost", "Total cost", "purchase + pack + recon + in trans + out trans + kicked trans", withSheet, (v) => Math.abs(v.totalCost - v.auctionFee - (v.sheetTotalCost as number)) <= EPS); // the sheet has no auction fee
  rule("gross", "Gross", "sale price − total cost − buy fee", sold.filter((v) => v.sheetGross !== null), (v) => Math.abs((v.gross as number) - (v.sheetGross as number)) <= EPS);
  rule(
    "net",
    "Net",
    "gross − seller comm − buyer comm",
    sold.filter((v) => v.sheetNet !== null),
    (v) => Math.abs((v.gross as number) - (v.seller?.amount || 0) - (v.buyer?.amount || 0) - (v.sheetNet as number)) <= EPS,
  );
  // Darren checks the keyed buyer commission against the sheet's own GROSS (that is the figure it was worked from).
  const grossFor = (v: BookCar) => (v.sheetGross !== null ? v.sheetGross : (v.gross as number));
  rule(
    "buyerComm",
    "Buyer commission",
    "50% × (gross − seller flat)",
    sold.filter((v) => v.buyer && v.buyer.amount !== 0),
    (v) => Math.abs((grossFor(v) - (v.seller?.amount || 0)) / 2 - (v.buyer as { amount: number }).amount) <= EPS,
    "Worked from the sheet's GROSS where the car has one (the figure the commission was keyed from), the book's gross otherwise. A losing car carries a negative half.",
  );
  // Darren's three flat rules, on the sheet's BUYER and SELLER names (folded, so name variants match).
  const sellerComm = (v: BookCar) => v.seller?.amount || 0;
  rule(
    "flat",
    "Seller flat $100, two people on the car",
    "",
    sold.filter((v) => v.buyerRep && v.sellerRep && v.buyerRep !== v.sellerRep && !isDarren(v.sellerRep)),
    (v) => Math.abs(sellerComm(v) - SELLER_FLAT) <= 0.02,
  );
  rule("selfSold", "Buyer sold it himself → no flat", "", sold.filter((v) => v.buyerRep && v.sellerRep && v.buyerRep === v.sellerRep), (v) => sellerComm(v) === 0);
  rule("darren", "Owner as seller → no flat", "", sold.filter((v) => isDarren(v.sellerRep)), (v) => sellerComm(v) === 0);
  return out;
}

// ---------------------------------------------------------------- the data check (part5_checks.js renderCheck())

export type Level = "ok" | "warn" | "bad";
export interface CheckLine {
  key: string;
  group: string;
  level: Level;
  badge: string;
  label: string;
  detail: string;
  ids?: string[]; // the cars behind the line, when it is a set of cars
}

const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
const N = (n: number) => n.toLocaleString("en-US");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const today = () => businessToday();
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const titleInHouse = (v: BookCar) => v.titleStatus === "In House" || v.titleStatus === "Clear" || !!v.titleNumber;
const sum = (list: BookCar[], f: (v: BookCar) => number) => list.reduce((s, v) => s + f(v), 0);
// titles-dealers-reps package (2026-12-04): delivered = a delivered date, or the DELIVERED sheet's word with no date
const isDelivered = (v: { delivered: string | null; deliveredNoDate?: boolean }) => !!v.delivered || !!v.deliveredNoDate;

export async function dataChecks(book: BookCar[]): Promise<CheckLine[]> {
  const cfg = await loadBookConfig();
  const L: CheckLine[] = [];
  const add = (group: string, key: string, level: Level, badge: string | number, label: string, detail: string, list?: BookCar[]) =>
    L.push({ group, key, level, badge: typeof badge === "number" ? N(badge) : badge, label, detail, ids: list?.map((v) => v.id) });
  const real = book;
  const sold = real.filter((v) => v.sold);
  const now = today();

  // ---- money
  {
    const cfasOwed = real.filter((v) => (v.cfasFlag || v.cfasFunded) && !v.paidFor);
    const owedButPaid = cfasOwed.filter((v) => v.dealerPaid);
    add("Money", "cfasOwedButPaid", owedButPaid.length ? "warn" : "ok", owedButPaid.length, "CFAS funded, the dealer has paid, nothing keyed",
      owedButPaid.length
        ? `${money(sum(owedButPaid, (v) => v.purchase || 0))} still counted as owed to CFAS on cars the buying dealer has already paid for. The money is in; only the paid-for date is missing, and until it is keyed these carry interest they should not.`
        : "Every CFAS car the buying dealer has paid for has its paid-for date keyed.", owedButPaid);

    const cfasAll = real.filter((v) => v.cfasFlag || v.cfasFunded);
    add("Money", "cfasOwed", cfasOwed.length ? "warn" : "ok", cfasOwed.length, "CFAS funded and not settled",
      `${money(sum(cfasOwed, (v) => v.purchase || 0))} of ${N(cfasAll.length)} funded. ${N(cfasAll.length - cfasOwed.length)} have both halves (funded and paid-for date).`, cfasOwed);

    const unkeyed = real.filter((v) => !v.cfasFlag && !v.cfasFunded && !v.paidFor);
    add("Money", "unkeyed", unkeyed.length ? "warn" : "ok", unkeyed.length, "Bought with nothing keyed — no funder, no settlement",
      `${money(sum(unkeyed, (v) => v.purchase || 0))} of purchases with no payment record at all. A CFAS draw made since the last keyed payment is invisible until this is filled in.`, unkeyed);

    // a car delivered with no date (DELIVERED sheet) counts as delivered here, as in Darren's v.delivered
    const paidNoDelv = real.filter((v) => v.dealerPaid && !isDelivered(v));
    const withFlat = paidNoDelv.filter((v) => v.seller && !v.seller.paidAt);
    add("Money", "paidNoDelivery", paidNoDelv.length ? "bad" : "ok", paidNoDelv.length, "The dealer has paid and nothing records a delivery",
      `${money(sum(paidNoDelv, (v) => v.sale || 0))} of collected money against cars with no delivery date in the book.` +
        (withFlat.length ? ` ${N(withFlat.length)} of them hold ${money(sum(withFlat, (v) => v.seller?.amount || 0))} of unpaid seller flats, because the wholesale gate needs the delivery date.` : "") +
        " Either the cars are still here and the dealers paid early, or they are gone and nobody keyed it.", paidNoDelv);

    const unsold = real.filter((v) => !v.sold);
    const owed = real.filter((v) => v.sold && !v.dealerPaid);
    const paid = real.filter((v) => v.dealerPaid);
    const sums = unsold.length + owed.length + paid.length === real.length;
    add("Money", "buckets", sums ? "ok" : "bad", sums ? "sums" : "off", "Unsold + owed + paid = every vehicle",
      `${N(unsold.length)} unsold + ${N(owed.length)} sold-not-paid + ${N(paid.length)} paid = ${N(unsold.length + owed.length + paid.length)} against ${N(real.length)} vehicles.` +
        (sums ? "" : " A car can be paid with no sale date: " + N(paid.filter((v) => !v.sold).length) + " are."));

    // titles-dealers-reps package (2026-12-04): which definition wins is Settings > Book Rules "Which cars count as open"
    const defA = real.filter((v) => !(v.sold && isDelivered(v)) && !v.dealerPaid);
    const defB = real.filter((v) => !(v.sold && isDelivered(v)));
    const defC = real.filter((v) => !v.dealerPaid);
    const which = await openCarDefinition();
    const inUse = which === 2 ? defB : which === 3 ? defC : defA;
    const words = ["", "not sold-and-delivered, and the dealer hasn't paid", "not sold-and-delivered", "the dealer hasn't paid"];
    add("Money", "openCars", "ok", inUse.length, "How many cars are open",
      `Counted as ${words[which]} (Settings > Book Rules): ${N(inUse.length)}. ` +
        `The other answers: not sold-and-delivered and unpaid ${N(defA.length)}; not sold-and-delivered ${N(defB.length)}; the dealer hasn't paid ${N(defC.length)}.`, inUse);

    const blind = real.filter((v) => v.sold && isDelivered(v) && !v.dealerPaid);
    add("Money", "deliveredUnpaid", blind.length ? "warn" : "ok", blind.length, "Delivered and still unpaid",
      `${money(sum(blind, (v) => v.sale || 0))} an open-cars filter would drop.`, blind);

    const unrun = real.filter((v) => (v.buyer && v.buyer.amount !== 0 && !v.buyer.paidAt) || (v.seller && v.seller.amount !== 0 && !v.seller.paidAt));
    const unrunAmt = sum(unrun, (v) => (v.buyer && !v.buyer.paidAt ? v.buyer.amount : 0) + (v.seller && !v.seller.paidAt ? v.seller.amount : 0));
    add("Money", "commNotRun", unrun.length ? "warn" : "ok", unrun.length, "Cars with commission never run",
      `${money(unrunAmt)} of wholesale commission earned with no paid date. The Payroll tab splits it by the gate.`, unrun);

    const year = new Date().getFullYear();
    const ytd = sold.filter((v) => (v.saleDate || "").startsWith(String(year)));
    const charged = ytd.filter((v) => v.buyFee > 0);
    add("Money", "buyFeeCoverage", "ok", pct(charged.length, ytd.length), `Buy fee coverage ${year}`, `${N(charged.length)} of ${N(ytd.length)} cars sold this year carry a buy fee.`,
      ytd.filter((v) => !(v.buyFee > 0)));

    // Darren's "TOTAL GROSS does not equal GROSS + RETAIL GROSS + DOC + RECON FEE": a car where the parts are keyed and
    // the total is not reports its wholesale half only. Read from the sheet's own columns (lib/retailLeg.ts).
    const { ensureVehicleRetailColumns } = await import("./retailLeg");
    await ensureVehicleRetailColumns();
    const rcols: { id: string; g: string | null; rg: string | null; doc: string | null; fee: string | null; tg: string | null }[] = await db("vehicle")
      .whereNotNull("sale_date")
      .where((q) => q.whereNotNull("retail_total_gross").orWhereNotNull("retail_gross").orWhereNotNull("retail_doc").orWhereNotNull("retail_recon_fee"))
      .select("id", "source_gross as g", "retail_gross as rg", "retail_doc as doc", "retail_recon_fee as fee", "retail_total_gross as tg");
    if (!rcols.length) {
      add("Money", "totalGrossParts", "ok", "—", "TOTAL GROSS against its parts",
        "No sold car in the book carries the retail columns (RETAIL GROSS, DOC, RECON FEE, TOTAL GROSS) yet: they come with a STOCK_DATA upload that has them.");
    } else {
      const f = (x: string | null) => Number(x || 0);
      const parts = (r: (typeof rcols)[number]) => f(r.g) + f(r.rg) + f(r.doc) + f(r.fee);
      const bad = rcols.filter((r) => Math.abs(f(r.tg) - parts(r)) > 1);
      const missing = bad.reduce((t, r) => t + parts(r) - f(r.tg), 0);
      const ids = new Set(bad.map((r) => r.id));
      const badCars = real.filter((v) => ids.has(v.id));
      add("Money", "totalGrossParts", bad.length ? "warn" : "ok", bad.length, "TOTAL GROSS does not equal GROSS + RETAIL GROSS + DOC + RECON FEE",
        bad.length
          ? `${money(missing)} unaccounted — ${badCars.slice(0, 6).map((v) => v.stock).join(" · ")}${bad.length > 6 ? ` and ${N(bad.length - 6)} more` : ""}. The parts are keyed but the total is not, so that car reports its wholesale half only.`
          : `Every sold car's total gross adds up from its parts (${N(rcols.length)} cars carry the retail columns).`, badCars);
    }
  }

  // ---- buybacks and kicks
  {
    const byBase = new Map<string, BookCar[]>();
    real.forEach((v) => byBase.set(v.base, [...(byBase.get(v.base) || []), v]));
    const bbRows = real.filter((v) => v.bb);
    // Darren's "Buyback chargebacks already collected" (part5_checks): each chargeback is collected (CHG_COLLECTED, or
    // Michelle's blanket rule until that sheet is uploaded), taken on a pay run here, waived, or still open.
    const { collectedRules, collectedBy } = await import("./payroll/chgCollected");
    const chgRules = await collectedRules();
    const takenHere = new Set(
      ((await db("pay_adjustment").where({ kind: "buyback" }).whereNull("removed_at").select("bb_vehicle_id", "staff_id").catch(() => [])) as { bb_vehicle_id: string; staff_id: string }[])
        .concat((await db("pay_buyback_waive").whereNull("removed_at").select("bb_vehicle_id", "staff_id").catch(() => [])) as { bb_vehicle_id: string; staff_id: string }[])
        .map((r) => `${r.bb_vehicle_id}|${foldName(r.staff_id)}`),
    );
    const col: { car: BookCar; amt: number; blanket: boolean }[] = [];
    const open: { car: BookCar; amt: number; who: string }[] = [];
    const settled: BookCar[] = [];
    bbRows.filter((b) => !b.soldTo.includes("OVERSTOCK")).forEach((b) => {
      const orig = (byBase.get(b.base) || []).filter((o) => !o.bb);
      orig.forEach((o) => {
        if (!(o.seller && o.seller.amount && o.seller.paidAt)) return;
        const staff = foldName(o.seller.name);
        const rule = collectedBy(chgRules, { bbVin: b.vin, bbStock: b.stock, origStock: o.stock, staff, cameBack: b.purchaseDate });
        if (rule) col.push({ car: o, amt: o.seller.amount, blanket: rule.scope === "ALL" });
        else if (takenHere.has(`${b.id}|${staff}`)) settled.push(o);
        else open.push({ car: o, amt: o.seller.amount, who: o.seller.name });
      });
    });
    const blanket = col.filter((c) => c.blanket).length;
    const builtIn = chgRules.some((r) => r.built_in);
    add("Buybacks and kicks", "buybackCollected", blanket ? "warn" : "ok", col.length, "Buyback chargebacks already collected",
      col.length
        ? `${money(sum(col.map((c) => c.car), (v) => v.seller?.amount || 0))} across ${N(col.length)} cars is marked collected and will not land on another run. ` +
            (blanket
              ? `${N(blanket)} of those rest on a blanket rule, not a record${builtIn ? ` (Michelle, 16 Sept: "All the buybacks have been deducted from the sellers. Jen has the spreadsheet.")` : " (a SCOPE ALL row in CHG_COLLECTED)"}. Upload CHG_COLLECTED with one row per car and each gets its own record.`
              : "Every one is backed by its own row in CHG_COLLECTED.")
        : "No buyback chargeback is marked collected.", col.map((c) => c.car));
    const openWho = new Map<string, number>();
    open.forEach((c) => openWho.set(c.who, (openWho.get(c.who) || 0) + c.amt));
    add("Buybacks and kicks", "buybackCharges", open.length ? "warn" : "ok", open.length, "Buyback chargebacks still owed back by sellers",
      open.length
        ? `${money(open.reduce((s, c) => s + c.amt, 0))} of seller flats paid on cars we then bought back, not collected, not taken on a pay run here and not waived — ${Array.from(openWho.entries()).sort((a, b) => b[1] - a[1]).map(([k, a]) => `${k} ${money(a)}`).join(" · ")}. The flat comes back off the seller's next cheque; the Pay run suggests each one.` +
            (settled.length ? ` ${N(settled.length)} more were taken or waived on a pay run here.` : "")
        : `Nothing outstanding.${settled.length ? ` ${N(settled.length)} were taken or waived on a pay run here.` : ""}`, open.map((c) => c.car));

    const pulled = bbRows.filter((b) => b.soldTo.includes("OVERSTOCK"));
    add("Buybacks and kicks", "bbOverstock", "ok", pulled.length, "Buybacks that are not buybacks",
      "Sold on to Overstock — pulled for retail, not rejected, so no kick and no chargeback.", pulled);

    const kicked = real.filter((v) => (v.kickedAt || v.fcKicked) && !v.soldTo.includes("OVERSTOCK"));
    const named = kicked.filter((v) => v.seller);
    const paidFlat = named.filter((v) => v.seller?.paidAt);
    add("Buybacks and kicks", "kickedNamed", paidFlat.length ? "warn" : "ok", named.length, "Kicked cars still carrying a seller's name",
      `Of ${N(kicked.length)} kicked cars (a KICKED date on the sheet, or kicked in Fleet Command; Overstock pulls left out), ${N(named.length)} still name a seller and ${N(paidFlat.length)} of those were paid the flat — ${money(sum(paidFlat, (v) => v.seller?.amount || 0))}. None of it should be charged back: a chargeback follows a buyback, never a kick. The name is supposed to come off a kicked car at source.`, named);

    const repeats = Array.from(byBase.values()).filter((g) => g.length > 1);
    add("Buybacks and kicks", "vinRepeats", repeats.length ? "warn" : "ok", repeats.length, "VINs with more than one row",
      (repeats.length ? repeats.slice(0, 6).map((g) => `${g[0].base} (${g.map((v) => v.stock || "no stock").join(", ")})`).join(" · ") + (repeats.length > 6 ? " …" : "") + ". " : "No VIN appears twice. ") +
        "A car bought, sold, taken back and sold again is several rows sharing one VIN (the buyback carries BB on the end). A title notice carries nothing but the VIN, so it goes to the most current row only.",
      repeats.flat());
  }

  // ---- the payroll packet (Darren's part5_checks "THE PAYROLL PACKET"): the signed sheets are a day ahead of the
  // export, so a line the commission file has not got yet is not an error. Worth a look: a cheque paying a car the
  // book has not got, a line keyed differently in the two files, a gap in the cheque run, a cheque with nothing on it.
  {
    const { buildPacket } = await import("./payroll/packet");
    const p = await buildPacket();
    const G = "Payroll packet";
    if (!p.uploads.PAYROLL && !p.uploads.BC_PAID) {
      add(G, "packetMissing", "warn", "—", "The payroll packet was not loaded",
        "Upload PAYROLL (one row per cheque) and BC_PAID (cheque number and date per Buy Center commission line) in the payroll packet on the Payroll page, and these checks run.");
    } else {
      const byStock = new Map(real.map((v) => [v.stock.toUpperCase(), v]));
      if (p.uploads.BC_PAID) {
        add(G, "bcPaidFilled", "ok", p.bc_paid.filled, "Commission lines closed by the payroll packet",
          `The cheque number and paid date came off the signed pay sheets (BC_PAID), where the commission line had none. A blank is filled; a keyed value is never overwritten. ${N(p.bc_paid.already)} more already matched.`);
        add(G, "bcPaidClash", p.clashes.length ? "bad" : "ok", p.clashes.length, "The packet and the commission file disagree",
          p.clashes.length
            ? `${p.clashes.slice(0, 6).map((c) => `${c.stock || "?"} ${c.person}: the line says ${c.line_check || "no check"} ${c.line_date || ""}, the packet says ${c.packet_check || "no check"} ${c.packet_date || ""}`).join(" · ")}${p.clashes.length > 6 ? " …" : ""}. The commission line was left alone. One of the two is wrong.`
            : "Every packet line that found its commission line agrees with it.",
          p.clashes.map((c) => byStock.get(String(c.stock || "").toUpperCase())).filter(Boolean) as BookCar[]);
        const noCar = p.orphans.filter((o) => !o.stock || !byStock.has(o.stock.toUpperCase()));
        add(G, "bcPaidOrphan", noCar.length ? "warn" : "ok", p.orphans.length, "Paid on the packet, not yet on the commission sheet",
          p.orphans.length
            ? `${p.orphans.slice(0, 8).map((o) => `${o.stock || "?"} ${o.person} ${money(o.amount)}`).join(" · ")}${p.orphans.length > 8 ? " …" : ""}. ` +
                (noCar.length
                  ? `${N(noCar.length)} of these name a stock number the book has not got (${Array.from(new Set(noCar.map((o) => o.stock || "?"))).slice(0, 8).join(" · ")}): most likely cars bought after the book was last filled; if not, a keying slip, and money went out against a car that does not exist.`
                  : "Every one of them matches a car in the book.")
            : "Every line on the packet is on the commission file.",
          p.orphans.map((o) => byStock.get(String(o.stock || "").toUpperCase())).filter(Boolean) as BookCar[]);
      }
      if (p.uploads.PAYROLL) {
        add(G, "payrunGaps", p.gaps.length ? "warn" : "ok", p.gaps.length, "Cheque numbers in the run with no sheet behind them",
          p.gaps.length
            ? `${p.gaps.slice(0, 20).join(" · ")}${p.gaps.length > 20 ? " …" : ""}. Most likely people paid by direct deposit through Pay Velocity, which prints no cheque sheet, so the packet holds only the cheque-written part of the payroll and its total is a floor.`
            : "The cheque numbers run without a gap.");
        add(G, "payrunZero", p.zero.length ? "warn" : "ok", p.zero.length, "On the payroll with nothing on the cheque",
          p.zero.length
            ? `${p.zero.slice(0, 10).map((z) => `${z.person}${z.note ? ` — ${z.note}` : z.check_number ? ` (check ${z.check_number})` : " — no check number"}`).join(" · ")}. A sheet with no money and no hours on it is a name that should probably not be printing.`
            : "Every cheque carries money or hours.");
      }
    }
  }

  // ---- delivery and the driveway register
  {
    const dw = await db("driveway_register").select("vin", "marked_delivered", db.raw("to_char(sold_date, 'YYYY-MM-DD') as sold_date"), db.raw("to_char(pickup_date, 'YYYY-MM-DD') as pickup_date")).catch(() => []);
    if (!dw.length) {
      add("Delivery and driveway", "dwyMissing", "warn", "—", "The driveway register was not loaded", "It is the only source of MARKED DELIVERED and the chase list. Upload it on the Titles tab.");
    } else {
      const byVin = new Map(real.map((v) => [v.vin, v]));
      const byBaseCur = new Map<string, BookCar>();
      real.forEach((v) => {
        const cur = byBaseCur.get(v.base);
        if (!cur || (v.purchaseDate || "") > (cur.purchaseDate || "") || v.vin.length > cur.vin.length) byBaseCur.set(v.base, v);
      });
      const lines = dw.map((l: { vin: string; marked_delivered: boolean; sold_date: string | null; pickup_date: string | null }) => ({
        ...l,
        car: byVin.get(String(l.vin).trim().toUpperCase()) || byBaseCur.get(baseVin(String(l.vin))),
      }));
      const open = lines.filter((l) => !l.marked_delivered && !l.car?.delivered);
      const closedByBook = lines.filter((l) => !l.marked_delivered && l.car?.delivered);
      const tickNoDelv = lines.filter((l) => l.marked_delivered && l.car && !l.car.delivered);
      const paidOpen = open.filter((l) => l.car?.dealerPaid);
      const carsOf = (ls: typeof lines) => ls.map((l) => l.car).filter(Boolean) as BookCar[];
      add("Delivery and driveway", "dwyClosedByBook", closedByBook.length ? "warn" : "ok", closedByBook.length, "On the driveway chase list after they had gone",
        "The book carries a delivery date for each; the register was never ticked. The book closes a row, the register only raises one — the register still needs updating at source.", carsOf(closedByBook));
      add("Delivery and driveway", "dwyTickNoDelv", tickNoDelv.length ? "bad" : "ok", tickNoDelv.length, "Picked up on the register, no delivery date in the book",
        `${money(sum(carsOf(tickNoDelv), (v) => v.sale || 0))} of cars the register says are gone with no delivered date keyed. The wholesale commission gate needs that date, so the seller is unpaid on a car that has left.`, carsOf(tickNoDelv));
      add("Delivery and driveway", "dwyPaidOpen", paidOpen.length ? "bad" : "ok", paidOpen.length, "Driveway cars paid for and still not picked up",
        paidOpen.length ? `${money(sum(carsOf(paidOpen), (v) => v.sale || 0))} of a dealer's money collected against cars still on our ground.` : "Every paid driveway car has been collected.", carsOf(paidOpen));
      const stale = open.filter((l) => l.sold_date && daysBetween(l.sold_date, now) > 21);
      add("Delivery and driveway", "dwyStale", stale.length ? "warn" : "ok", stale.length, "Driveway deals open more than 21 days",
        stale.length ? stale.slice(0, 10).map((l) => `${l.car?.stock || String(l.vin).slice(-6)} (${daysBetween(l.sold_date as string, now)}d)`).join(" · ") : "Nothing has been sitting three weeks.", carsOf(stale));
      const onList = new Set(lines.map((l) => baseVin(String(l.vin))));
      const notOnList = real.filter((v) => isDriveway(cfg, v.channel) && !onList.has(v.base));
      add("Delivery and driveway", "dwyNotOnList", notOnList.length ? "warn" : "ok", notOnList.length, "BC driveway in the book but not on the register",
        notOnList.length ? "Nobody is chasing the delivery on these — the register has never seen them." : "The book and the register agree on which cars are driveway.", notOnList);
    }
    const fcDelivered = await db("vehicle_field_source").where({ field: "delivered_at", source: "fleet_command" }).count({ n: "*" }).first().catch(() => ({ n: 0 }));
    add("Delivery and driveway", "deliveredByFeed", "ok", Number(fcDelivered?.n ?? 0), "Delivered dates written by Fleet Command",
      "Filled from the day Fleet Command marked the outbound transport delivered — a blank filled, nothing overwritten. The DELIVERED sheet (uploaded on this page) fills only what neither Fleet Command nor a person has.");
    // titles-dealers-reps package (2026-12-04): Darren's "delivered on somebody's word, not the book"
    const noDate = real.filter((v) => v.deliveredNoDate);
    add("Delivery and driveway", "deliveredNoDate", noDate.length ? "warn" : "ok", noDate.length, "Delivered on somebody's word, not the book",
      noDate.length
        ? `${noDate.slice(0, 10).map((v) => `${v.stock || v.vin.slice(-6)} (no date)`).join(" · ")}${noDate.length > 10 ? " …" : ""}. The DELIVERED sheet says these left with no date. They count as delivered for open cars and money owed, but the pay run waits for a date: key the delivered date at source.`
        : "Every car the DELIVERED sheet says has left has a delivered date in the book.", noDate);
  }

  // ---- costs and vendors
  {
    // titles-dealers-reps package (2026-12-04): RETAIL PDI sheet lines with no paid date are "paid date not on the
    // sheet", not unpaid, unless Settings > Book Rules says otherwise
    const retailNoDateUnpaid = !!(await getSetting("retailPdiNoPaidDateUnpaid"));
    const vendorLines: Record<string, string>[] = await db("vehicle_cost_line")
      .whereIn("cost_type", ["pdi", "retail_pdi", "recon", "transport_in", "transport_out", "other"])
      .whereNull("paid_date")
      .modify((q) => {
        if (!retailNoDateUnpaid) q.whereNot((w) => w.where("cost_type", "retail_pdi").whereNull("source_event_id"));
      })
      .select("vehicle_id")
      .count({ n: "*" })
      .sum({ amt: "amount" })
      .groupBy("vehicle_id");
    const unpaidN = vendorLines.reduce((s, r) => s + Number(r.n), 0);
    const unpaidAmt = vendorLines.reduce((s, r) => s + Number(r.amt), 0);
    const ids = new Set(vendorLines.map((r) => r.vehicle_id as string));
    add("Costs and vendors", "vendorUnpaid", unpaidN ? "warn" : "ok", unpaidN, "Vendor lines with no payment run date",
      `${money(unpaidAmt)} billed and not shown as paid, across ${N(ids.size)} cars. The run date comes from an unnamed column in the spend sheets (read by position) or from Fleet Command's paid date.` +
        (retailNoDateUnpaid ? "" : " RETAIL PDI lines from the sheet with no paid date are left out: the sheet does not carry their paid date (Settings > Book Rules)."),
      real.filter((v) => ids.has(v.id)));

    const refLines = await db("vehicle_cost_line")
      .whereIn("cost_type", ["pdi", "recon", "retail_pdi", "other"])
      .where((q) => q.whereRaw("description ~* 'REFERR|FINDER|BIRD ?DOG|SPIFF'").orWhereRaw("vendor ~* 'REFERR|FINDER|BIRD ?DOG|SPIFF'"))
      .select("vehicle_id", "amount");
    const refIds = new Set(refLines.map((r) => r.vehicle_id as string));
    const refCars = real.filter((v) => refIds.has(v.id));
    const bitten = refCars.filter((v) => v.buyer && v.buyer.amount);
    add("Costs and vendors", "referralInRecon", refLines.length ? "warn" : "ok", refLines.length, "Referral fees still booked as recon",
      refLines.length
        ? `${money(refLines.reduce((s, r) => s + Number(r.amount), 0))} paid to people outside the company, sitting inside total cost. That reduces gross before anybody looks at it, and on the ${N(bitten.length)} where a rep was on the deal, half of it came out of his cheque. These belong as outside commission. Nothing is moved automatically.`
        : "No recon line reads as a referral, finder's fee or spiff.", refCars);

    // Darren's "hauled here, no inbound transport billed" (part2_engine.js transMissing): FROM is not a buy center or
    // a trade, ORIGIN resolves to a state other than home (TX for Dallas, AZ for Phoenix), the car is on the ground
    // (D.O.G.), and no inbound line. Cars whose ORIGIN never resolves are the "cannot reach" line.
    const inbound = new Set((await db("vehicle_cost_line").where({ cost_type: "transport_in" }).distinct("vehicle_id")).map((r) => r.vehicle_id as string));
    const candidate = (v: BookCar) => !!v.grounded && !inbound.has(v.id) && !v.from.includes("BUY CENTER") && !v.from.includes("TRADE");
    // home = the state of the car's market (Settings > Book setup), else the first market's (AZ)
    const homeState = (loc: string) => cfg.markets.find((m) => m.active && m.name === loc)?.state || activeMarkets(cfg)[0]?.state || "AZ";
    const miss = real.filter((v) => {
      const st = originState(v.origin);
      return candidate(v) && st && st !== homeState(v.location);
    });
    const avgIn = await db("vehicle_cost_line").where({ cost_type: "transport_in" }).where("amount", ">", 0).avg({ a: "amount" }).first();
    const avg = Number(avgIn?.a || 0);
    add("Costs and vendors", "transMissing", miss.length ? "bad" : "ok", miss.length, "Hauled here, and no inbound transport ever billed",
      `Bought out of market (origin in another state), on the ground, and no inbound line. At the ${money(avg)} average haul that is about ${money(miss.length * avg)} of cost never booked — ${N(miss.filter((v) => v.sold).length)} have already sold with gross overstated by that much, and ${N(miss.filter((v) => v.buyer?.paidAt).length)} have had commission run on it. Buy Center and trade cars are left out; a customer drives those in.`, miss);
    const untestable = real.filter((v) => candidate(v) && !originState(v.origin));
    add("Costs and vendors", "originNoState", untestable.length ? "warn" : "ok", untestable.length, "Auction cars the same test cannot reach",
      "On the ground with no inbound line, but ORIGIN never resolves to a state (blank, or an auction lane name that isn't mapped). The count above is a floor, not a ceiling.", untestable);
  }

  // ---- adjustments (Darren's "Per-car adjustments applied" and "Standing adjustment rules")
  {
    const { adjRulesView } = await import("./adjustments");
    const a = await adjRulesView(book);
    const G = "Adjustments";
    if (a.fees.cars || a.outside.cars) {
      add(G, "adjApplied", "ok", a.fees.cars + a.outside.cars, "Per-car adjustments applied",
        (a.fees.cars
          ? `${N(a.fees.cars)} cars give ${money(a.fees.given)} back out of the fee — ${money(a.fees.collected)} collected, ${money(a.fees.kept)} kept. Gross is untouched on those, which is the rule: goodwill, transportation assistance and promo assistance come out of the fee. `
          : "") +
          (a.outside.cars ? `${N(a.outside.cars)} carry ${money(a.outside.amount)} of outside commission, which does come off the gross before the split.` : "No outside commission keyed yet."));
    }
    if (a.rules.length) {
      const live = a.rules.filter((r) => !r.to);
      add(G, "adjRules", "ok", a.rules.length, "Standing adjustment rules",
        a.rules.map((r) => `${r.dealer} · ${money(r.amount)} ${r.type}${r.whenBuyFee ? ` on every ${money(r.whenBuyFee)} buy fee` : ""} from ${r.from || "the start"}${r.to ? ` to ${r.to}` : " and still running"} — ${N(r.cars)} cars, ${money(r.total)}`).join(" · ") +
          (live.length ? `. ${N(live.length)} rule${live.length === 1 ? " is" : "s are"} open-ended: to end one, put its last day in the TO column of ADJ_RULES. Every car sold up to that date keeps its adjustment and every car after it stops getting one.` : "."));
    } else {
      add(G, "adjRules", "ok", 0, "Standing adjustment rules", "None loaded. ADJ_RULES is uploaded on this page (Standing adjustments).");
    }
  }

  // ---- titles
  {
    const paidFor = real.filter((v) => v.paidFor || v.cfasFunded);
    const noTitle = paidFor.filter((v) => !titleInHouse(v));
    const owedNoTitle = noTitle.filter((v) => v.sold && !v.dealerPaid);
    add("Titles", "paidNoTitle", owedNoTitle.length ? "bad" : "ok", noTitle.length, "Paid for and no title in house",
      noTitle.length
        ? `${N(owedNoTitle.length)} of them are sold and still owed — ${money(sum(owedNoTitle, (v) => v.sale || 0))} a dealer cannot pay us for until the title arrives. ${N(noTitle.filter((v) => !v.sold).length)} are unsold and cannot be moved.`
        : "Every car we have paid for has its title.", noTitle);
    const nothingMoving = noTitle.filter((v) => !v.titleShipped && !v.titlePresent);
    add("Titles", "titleNothingMoving", nothingMoving.length ? "bad" : "ok", nothingMoving.length, "Paid for, no title, and nothing says it is even moving",
      nothingMoving.length
        ? `No shipping notice and no "title present" notice — ${N(nothingMoving.filter((v) => v.sold && !v.dealerPaid).length)} of them are cars a dealer owes us ${money(sum(nothingMoving.filter((v) => v.sold && !v.dealerPaid), (v) => v.sale || 0))} for. These are the calls to make first.`
        : "Every untitled car has a notice against it.", nothingMoving);
    const shipped = real.filter((v) => v.titleShipped);
    const inPost = shipped.filter((v) => !titleInHouse(v));
    const stale = inPost.filter((v) => daysBetween(v.titleShipped as string, now) > TITLE_STALE);
    add("Titles", "titleInPost", stale.length ? "warn" : "ok", shipped.length, "Title-shipped notices read",
      `${N(inPost.length)} of those titles are still not marked in house` + (stale.length ? `, and ${N(stale.length)} have been in the post more than ${TITLE_STALE} days — lost, wrong desk, or arrived and not keyed.` : "."), stale);
    const withNo = real.filter((v) => v.titleNumber);
    const badFormat = withNo.filter((v) => !/^A\d{9}$/i.test(v.titleNumber));
    const noCount = new Map<string, number>();
    withNo.forEach((v) => noCount.set(v.titleNumber.toUpperCase(), (noCount.get(v.titleNumber.toUpperCase()) || 0) + 1));
    const dup = withNo.filter((v) => (noCount.get(v.titleNumber.toUpperCase()) || 0) > 1 && !v.bb);
    add("Titles", "titleNumbers", badFormat.length || dup.length ? "bad" : "ok", badFormat.length + dup.length, "Title numbers that will not look up",
      `${N(withNo.length)} cars carry a title number. ${N(badFormat.length)} are not written as A followed by nine digits (Arizona's form; another state's title can legitimately differ), and ${N(dup.length)} rows share a number with another car — one of each pair is wrong.`,
      [...badFormat, ...dup]);
    const ph = real.filter((v) => [v.titleSent, v.delivered].some((d) => d && d < "2010-01-01"));
    add("Titles", "placeholderDates", ph.length ? "warn" : "ok", ph.length, "Placeholder dates (1/1/2001)",
      ph.length ? `${ph.slice(0, 6).map((v) => v.stock).join(", ")}${ph.length > 6 ? ` +${N(ph.length - 6)}` : ""} — should be blank.` : "None.", ph);
  }

  // ---- dates
  {
    const cols: [keyof BookCar, string][] = [
      ["purchaseDate", "purchase date"], ["saleDate", "sale date"], ["delivered", "delivered"], ["dealerPaid", "sale paid date"],
      ["paidFor", "paid-for date"], ["cfasFunded", "CFAS date"], ["titleShipped", "title shipped"], ["titlePresent", "title present"],
    ];
    const future: BookCar[] = [];
    const impossible: BookCar[] = [];
    const futureCols = new Map<string, number>();
    const badCols = new Map<string, number>();
    real.forEach((v) => {
      let f = false;
      let b = false;
      cols.forEach(([k, label]) => {
        const d = v[k] as string | null;
        if (!d) return;
        if (d > now) { f = true; futureCols.set(label, (futureCols.get(label) || 0) + 1); }
        if (d < "2010-01-01" && k !== "titleShipped" && k !== "titlePresent" && k !== "delivered") { b = true; badCols.set(label, (badCols.get(label) || 0) + 1); }
      });
      if (f) future.push(v);
      if (b) impossible.push(v);
    });
    add("Dates", "futureDates", future.length ? "warn" : "ok", future.length, "Dates later than today",
      future.length ? `${Array.from(futureCols.entries()).map(([k, n]) => `${k} ${N(n)}`).join(" · ")}. A date keyed ahead of time ages every car wrongly and can open an interest day that has not happened.` : "None.", future);
    add("Dates", "impossibleDates", impossible.length ? "warn" : "ok", impossible.length, "Dates that cannot be true (before 2010)",
      impossible.length ? `${Array.from(badCols.entries()).map(([k, n]) => `${k} ${N(n)}`).join(" · ")}. They parse as dates, so nothing errors — they silently skew any ageing that touches them.` : "None.", impossible);
    const backwards = real.filter((v) => v.saleDate && v.purchaseDate && v.saleDate < v.purchaseDate);
    add("Dates", "soldBeforeBought", backwards.length ? "warn" : "ok", backwards.length, "Sold before it was bought", backwards.length ? "Sale date earlier than the purchase date." : "None.", backwards);
  }

  // ---- lead source
  {
    const bc = real.filter((v) => isBuyCenter(cfg, v.channel));
    const fleet = bc.filter((v) => isFleet(cfg, v.channel) && v.fleetTag);
    const lead = bc.filter((v) => !(isFleet(cfg, v.channel) && v.fleetTag) && v.leadSource);
    const none = bc.filter((v) => !(isFleet(cfg, v.channel) && v.fleetTag) && !v.leadSource);
    const anyLead = real.some((v) => v.leadSource);
    if (!anyLead) {
      add("Lead source", "noLeadSource", "warn", "—", "No lead source loaded", "Upload the LEAD_SOURCE sheet below, or let the CRM feed pull: the CRM knows where every Buy Center lead came from.");
    } else {
      add("Lead source", "bcNamed", none.length ? "warn" : "ok", pct(fleet.length + lead.length, bc.length), "Buy Center cars with a source named",
        `${N(fleet.length + lead.length)} of ${N(bc.length)} — ${N(fleet.length)} bought direct off a fleet account and ${N(lead.length)} off a lead joined out of the CRM. The remaining ${N(none.length)} are neither, and that gap can only be closed going forward.`, none);
      const both = fleet.filter((v) => v.leadSource);
      if (both.length)
        add("Lead source", "fleetWithLead", "ok", both.length, "Fleet cars that also carry a CRM lead",
          "The fleet account wins on these — the car came off the account, so no advertising should be charged against it. The CRM lead is kept either way.", both);
    }
  }

  // ---- the accounts money moves through
  {
    const banks = await db("bank_account").select("entity", "bank", "last_four", "active").catch(() => []);
    if (banks.length) {
      const live = banks.filter((a: { active: boolean; bank: string | null }) => a.active && a.bank);
      const noLast4 = live.filter((a: { last_four: string | null }) => !String(a.last_four || "").trim());
      const ents = new Map<string, number>();
      live.forEach((a: { entity: string | null }) => ents.set(a.entity || "—", (ents.get(a.entity || "—") || 0) + 1));
      add("Accounts", "banks", noLast4.length ? "warn" : "ok", live.length, "Bank accounts on file",
        `${Array.from(ents.entries()).map(([e, n]) => `${e} ${n}`).join(" · ")}.` + (noLast4.length ? ` ${N(noLast4.length)} have no last four yet, so a payment can name the account but not prove which one it was.` : " Every one carries its last four."));
    }
  }

  // ---- keys
  {
    const noOrigin = real.filter((v) => !v.origin);
    add("Keys", "noOrigin", noOrigin.length ? "warn" : "ok", noOrigin.length, "Vehicles with no ORIGIN", `${pct(noOrigin.length, real.length)} of the book · cannot be reconstructed later.`, noOrigin);
    const noChannel = real.filter((v) => !v.channel);
    add("Keys", "noChannel", noChannel.length ? "bad" : "ok", noChannel.length, "Vehicles with no channel", "The channel sets the pack and which commission applies.", noChannel);
    const locs = new Map<string, number>();
    real.forEach((v) => v.location && locs.set(v.location, (locs.get(v.location) || 0) + 1));
    const rawLocs: Record<string, string>[] = await db("vehicle").whereNotNull("location").select("location").count({ n: "*" }).groupBy("location");
    const variants = rawLocs.filter((r) => String(r.location) !== String(r.location).trim().toUpperCase() && String(r.location).trim());
    add("Keys", "locationVariants", variants.length ? "warn" : "ok", variants.length, "LOCATION spelling variants",
      variants.length ? variants.map((r) => `"${r.location}" × ${N(Number(r.n))}`).join(" · ") : `Clean: ${Array.from(locs.entries()).map(([k, n]) => `${k} ${N(n)}`).join(" · ")}.`);
    const badStock = real.filter((v) => !v.bb && !/^[A-Z0-9]{8}$/i.test(v.stock));
    add("Keys", "badStock", badStock.length ? "warn" : "ok", badStock.length, "Stock numbers that are not 8 characters", "VIN is the join key, not stock number — but a stock number is the last 8 of the VIN, so a different length is a keying slip.", badStock);
    const stockCount = new Map<string, number>();
    real.forEach((v) => v.stock && stockCount.set(v.stock, (stockCount.get(v.stock) || 0) + 1));
    const shared = real.filter((v) => v.stock && (stockCount.get(v.stock) || 0) > 1);
    add("Keys", "sharedStock", shared.length ? "warn" : "ok", new Set(shared.map((v) => v.stock)).size, "Stock numbers used by more than one car",
      shared.length ? Array.from(new Set(shared.map((v) => v.stock))).slice(0, 8).join(", ") + (shared.length > 8 ? "…" : "") : "All unique.", shared);
    add("Keys", "rows", "ok", real.length, "Vehicle rows in the book", "DUMMY rows (an accrual against a person, not a car) are left out at upload.");
  }

  return L;
}

// ---------------------------------------------------------------- fleet credit and lead source views (part4_faces.js)

export interface GroupRow {
  key: string;
  label: string;
  kind?: string;
  cars: number;
  sold: number;
  gross: number;
  gpu: number | null;
  spend?: number;
  commission?: number;
  share?: string;
}

const gpuOf = (list: BookCar[]) => {
  const s = list.filter((v) => v.sold && v.gross !== null);
  const g = sum(s, (v) => v.gross as number);
  return { sold: s.length, gross: g, gpu: s.length ? g / s.length : null };
};

export function salesYears(book: BookCar[]): number[] {
  return Array.from(new Set(book.filter((v) => v.saleDate).map((v) => Number((v.saleDate as string).slice(0, 4))))).sort((a, b) => b - a);
}

// "Who is credited on Buy Center fleet cars · <year>": every Buy Center commission line on a BC fleet car sold
// that year, by person - cars, gross, GPU, commission - and how many of the year's fleet cars name nobody.
export function fleetCredit(book: BookCar[], year: number) {
  const cfg = bookConfigNow(); // loaded by loadBook()
  const fleetSold = book.filter((v) => isFleet(cfg, v.channel) && v.sold && (v.saleDate as string).startsWith(String(year)));
  const byWho = new Map<string, { cars: Map<string, BookCar>; amt: number }>();
  // Darren's table reads the board's lines (M.bcc), which leave out the override held off the board (BC_EXCLUDE,
  // James Onken), so a car only he is on counts as naming nobody.
  const onBoard = (v: BookCar) => v.bcLines.filter((l) => !BC_EXCLUDE.has(l.name));
  fleetSold.forEach((v) =>
    onBoard(v).forEach((l) => {
      const e = byWho.get(l.name) || { cars: new Map(), amt: 0 };
      e.cars.set(v.id, v);
      e.amt += l.amount;
      byWho.set(l.name, e);
    }),
  );
  const rows: (GroupRow & { ids: string[] })[] = Array.from(byWho.entries())
    .map(([name, e]) => {
      const cars = Array.from(e.cars.values());
      const g = gpuOf(cars);
      return { key: name, label: name, cars: cars.length, sold: g.sold, gross: g.gross, gpu: g.gpu, commission: e.amt, ids: cars.map((v) => v.id) };
    })
    .sort((a, b) => b.cars - a.cars);
  const nobody = fleetSold.filter((v) => !onBoard(v).length);
  return { year, rows, fleetSold: fleetSold.length, nobody: nobody.length, nobodyIds: nobody.map((v) => v.id), fleetSoldIds: fleetSold.map((v) => v.id) };
}

// "Where the Buy Center cars came from": fleet accounts first, then the advertised lead sources, then the gap.
export function leadSourceView(book: BookCar[]) {
  const cfg = bookConfigNow(); // loaded by loadBook()
  const bc = book.filter((v) => isBuyCenter(cfg, v.channel));
  const groups = new Map<string, { kind: string; list: BookCar[] }>();
  bc.forEach((v) => {
    const fleet = isFleet(cfg, v.channel) && v.fleetTag;
    const kind = fleet ? "fleet" : v.leadSource ? "lead" : "none";
    const key = fleet ? v.fleetTag : v.leadSource || "(nothing recorded)";
    const g = groups.get(key) || { kind, list: [] };
    g.list.push(v);
    groups.set(key, g);
  });
  const ord: Record<string, number> = { fleet: 0, lead: 1, none: 2 };
  const rows: (GroupRow & { ids: string[] })[] = Array.from(groups.entries())
    .map(([key, g]) => {
      const a = gpuOf(g.list);
      return { key, label: key, kind: g.kind, cars: g.list.length, share: pct(g.list.length, bc.length), sold: a.sold, gross: a.gross, gpu: a.gpu, spend: sum(g.list, (v) => v.purchase || 0), ids: g.list.map((v) => v.id) };
    })
    .sort((x, y) => ord[x.kind as string] - ord[y.kind as string] || y.cars - x.cars);
  const fromSheet = book.filter((v) => v.leadFrom === "sheet").length;
  const fromCrm = book.filter((v) => v.leadFrom === "crm").length;
  return { bcCars: bc.length, rows, minGpuCars: MIN_GPU_CARS, fromSheet, fromCrm };
}

export async function leadSourceUploadInfo() {
  await ensureLeadSourceTable();
  const r = await db("lead_source").count({ n: "*" }).max({ at: "uploaded_at" }).first();
  const by = r?.at ? await db("lead_source").where({ uploaded_at: r.at }).first("uploaded_by") : null;
  return { rows: Number(r?.n ?? 0), uploadedAt: r?.at ?? null, uploadedBy: by?.uploaded_by ?? null };
}

// The cars behind any set on the page, as rows for the list dialog.
export function carRows(book: BookCar[], ids: string[]) {
  const want = new Set(ids);
  const now = today();
  return book
    .filter((v) => want.has(v.id))
    .sort((a, b) => (b.saleDate || b.purchaseDate || "").localeCompare(a.saleDate || a.purchaseDate || ""))
    .map((v) => ({
      id: v.id,
      vin: v.vin,
      stock_number: v.stock || null,
      location: v.location,
      channel: v.channel,
      purchase_date: v.purchaseDate,
      sale_date: v.saleDate,
      sold_to: v.soldTo || null,
      cost: v.totalCost,
      sale_price: v.sale,
      gross: v.gross,
      days: v.purchaseDate ? daysBetween(v.purchaseDate, v.saleDate || now) : null,
    }));
}

// ---------------------------------------------------------------- one car's money (the Vehicle card, part4_faces.js)

// The waterfall on Darren's card ("What the company made"): gross on the car, less the seller flat, the split,
// less the buyer's half, less Buy Center commission, what the company keeps. Plus the bands he drew only when
// the car has that story: the lead (Buy Center cars), retail, buyback, kicked. Full admin only - it shows every
// person's commission and the pack.
export async function carMoney(id: string) {
  const cfg = await loadBookConfig();
  const row = await db("vehicle").where({ id }).first("vin");
  if (!row) return null;
  const base = baseVin(String(row.vin || ""));
  const rows = await loadBook({ base });
  const v = rows.find((r) => r.id === id);
  if (!v) return null;

  const bcTot = sum([v], (x) => x.bcLines.reduce((s, l) => s + l.amount, 0));
  const sellerComm = v.seller?.amount || 0;
  const buyerComm = v.buyer?.amount || 0;
  const grossUsed = v.sheetGross !== null ? v.sheetGross : v.gross;
  // what the flat should be, by Darren's three rules
  let flatRule: { amount: number; why: string } | null = null;
  if (v.sold && v.sellerRep) {
    if (isDarren(v.sellerRep)) flatRule = { amount: 0, why: "The owner is the seller: no flat" };
    else if (v.buyerRep && v.buyerRep === v.sellerRep) flatRule = { amount: 0, why: "The buyer sold it himself: no flat" };
    else if (v.buyerRep) flatRule = { amount: SELLER_FLAT, why: "Two different people on the car: $100 flat" };
  }
  const buyerRule = v.sold && grossUsed !== null && v.buyer ? (grossUsed - sellerComm) / 2 : null;
  const waterfall = v.sold && v.gross !== null
    ? {
        sale: v.sale,
        totalCost: v.totalCost,
        auctionFee: v.auctionFee, // part of totalCost (Settings > Book Rules)
        buyFee: v.buyFee,
        gross: v.gross,
        sheetGross: v.sheetGross,
        buyerRep: v.buyerRep || null,
        sellerRep: v.sellerRep || null,
        seller: v.seller,
        afterFlat: v.gross - sellerComm,
        buyer: v.buyer,
        buyerRule,
        flatRule,
        bc: v.bcLines,
        bcTotal: bcTot,
        companyKeeps: v.gross - sellerComm - buyerComm - bcTot,
        losing: v.gross < 0,
      }
    : null;

  // ---- the bands, only where the book has data for them
  const lead = isBuyCenter(cfg, v.channel)
    ? {
        cameFrom: isFleet(cfg, v.channel) && v.fleetTag ? v.fleetTag : v.leadSource || null,
        kind: isFleet(cfg, v.channel) && v.fleetTag ? "fleet" : v.leadSource ? "lead" : "none",
        from: v.leadFrom || null,
        booker: v.leadBooker || null,
        crmBuyer: v.leadCrmBuyer || null,
        crmPurchaseDate: v.leadCrmDate,
      }
    : null;

  const retailLines = v.retailRecon
    ? await db("vehicle_cost_line").where({ vehicle_id: v.id, cost_type: "retail_pdi" }).select("description", "vendor", "amount", db.raw("to_char(line_date, 'YYYY-MM-DD') as line_date")).orderBy("line_date")
    : [];
  const retail = retailLines.length ? { retailRecon: v.retailRecon, lines: retailLines.map((l) => ({ ...l, amount: Number(l.amount) })) } : null;

  let buyback: Record<string, unknown> | null = null;
  const others = rows.filter((r) => r.id !== v.id);
  if (v.bb) {
    const orig = others.filter((o) => !o.bb).sort((a, b) => (b.purchaseDate || "").localeCompare(a.purchaseDate || ""))[0];
    const overstock = v.soldTo.includes("OVERSTOCK");
    buyback = {
      role: "buyback",
      other: orig ? { id: orig.id, stock: orig.stock, vin: orig.vin } : null,
      originalSoldTo: orig?.soldTo || null,
      originalSeller: orig?.seller?.name || orig?.sellerRep || null,
      flatPaid: orig?.seller?.paidAt ? { amount: orig.seller.amount, paidAt: orig.seller.paidAt } : null,
      chargeBack: overstock
        ? "No — sold on to Overstock: pulled for retail, not a buyback"
        : orig?.seller?.paidAt
          ? `${orig.seller.name} owes the $${orig.seller.amount.toLocaleString("en-US")} flat back on his next cheque. Whether it was collected shows on Payroll's pay run (Take it / Waive).`
          : orig?.seller
            ? "Nothing to claw back — the flat was never paid"
            : "No seller flat on the original",
      originalBuyerComm: orig?.buyer?.amount || null,
    };
  } else {
    const bbRow = others.find((o) => o.bb);
    if (bbRow) buyback = { role: "original", other: { id: bbRow.id, stock: bbRow.stock, vin: bbRow.vin }, boughtBackSoldTo: bbRow.soldTo || null };
  }

  let kicked: Record<string, unknown> | null = null;
  const fc = await db("fleet_command_vehicle").where({ base_vin: base }).whereRaw("jsonb_array_length(kicks) > 0").first("kicks").catch(() => undefined);
  const fcKicks = (fc?.kicks || []) as { type?: string; dealer?: string; reason?: string; kickedDate?: string; soldDate?: string; backOnGroundDate?: string | null }[];
  if (v.kickedAt || v.kickedLines > 0 || fcKicks.length) {
    const lines = v.kickedLines
      ? await db("vehicle_cost_line").where({ vehicle_id: v.id }).where("description", "like", "[KICKED]%").select("description", "vendor", "amount", db.raw("to_char(line_date, 'YYYY-MM-DD') as line_date")).orderBy("line_date")
      : [];
    kicked = {
      kickedAt: v.kickedAt,
      kickedBy: v.soldTo || null,
      onGround: v.grounded,
      returnTransport: v.kickedTrans,
      lines: lines.map((l) => ({ ...l, description: String(l.description || "").replace(/^\[KICKED\]\s*/, ""), amount: Number(l.amount) })),
      fleetCommand: fcKicks.map((k) => ({
        type: k.type === "buyback" ? "buyback" : "kick",
        dealer: k.dealer || null,
        reason: k.reason || null,
        kickedDate: k.kickedDate || null,
        soldDate: k.soldDate || null,
        backOnGroundDate: k.backOnGroundDate || null,
      })),
      overstock: v.soldTo.includes("OVERSTOCK"),
    };
  }

  return { id: v.id, sold: v.sold, waterfall, lead, retail, buyback, kicked };
}

export { gpuOf, MIN_GPU_CARS };
