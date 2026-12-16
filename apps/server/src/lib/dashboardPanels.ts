import db from "./db";
import { ensureRepColumns } from "./reps";
import { auctionFeeCounts, auctionFeeOf, ensureBookExtras } from "./bookExtras";
import { foldLocation, loadBookConfig } from "./bookConfig";
import { bookAsOf } from "./dealerStatements";
import { ensureD2dBookColumns, liveD2dDeals } from "./d2dBook";
import { retailCarIds } from "./retailLeg";

const sum2 = <T>(xs: T[], f: (x: T) => number) => Math.round(xs.reduce((s, x) => s + f(x), 0) * 100) / 100;

// The Dashboard panels Darren's "Main" tab had (VB-811, rebuilt 2026-11-10): channel and market, month
// breakdown, money on the street, pipeline, buy fees, kicks and buybacks, D2D - and the list of cars
// behind any number (clicking a tile). Everything is worked out from the book in one pass.
//
// Rules (Darren's, as on the rest of the app):
//   total cost = purchase + pack + recon + transport lines (+ the auction fee paid, Settings > Book Rules);  gross = sale - total cost - buy fee
//   owed       = sold, the dealer has not paid (no sale paid date)
//   fully exposed = owed, delivered, and the title gone (shipped, or status Clear)
//   age / days owed count to Darren's as-of date: the newest date in the book, never after today.
//   age        = days since purchase. Darren measures age from ENTER DATE, which the book does not hold
//                yet; the purchase date stands in for it.

const COST_TYPES = ["recon", "retail_pdi", "pdi", "transport_in", "transport_out", "other"];
const DAY = 86400000;

export interface BookCar {
  id: string;
  vin: string;
  stock_number: string | null;
  location: string;
  channel: string;
  purchase_date: string | null;
  sale_date: string | null;
  sale_price: number | null;
  sold_to: string | null;
  buy_fee: number;
  cost: number; // purchase + pack + recon + transport (+ auction fee paid)
  gross: number | null;
  owed: boolean;
  exposed: boolean;
  delivered_at: string | null;
  title_sent_at: string | null;
  dealer_paid_at: string | null;
  days: number | null; // owed: days since sale; unsold: days since purchase
  buyback: boolean;
}

const iso = (d: unknown): string | null => {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(String(d));
  return Number.isNaN(x.getTime()) ? null : x.toISOString().slice(0, 10);
};

export async function loadBookCars(): Promise<BookCar[]> {
  await Promise.all([ensureRepColumns(), ensureBookExtras()]); // title_sent_at; delivered_no_date
  const cfg = await loadBookConfig(); // a market's other spellings read as the market (Settings > Book setup)
  const [rows, costs] = await Promise.all([
    db("vehicle").select("id", "vin", "stock_number", "location", "channel", "purchase_price", "purchase_date", "pack_amount", "sale_price", "sale_date", "sold_to", "buy_fee", "dealer_paid_at", "delivered_at", "title_sent_at", "delivered_no_date", "auction_fee"),
    db("vehicle_cost_line").whereIn("cost_type", COST_TYPES).select("vehicle_id").sum("amount as total").groupBy("vehicle_id"),
  ]);
  const costBy = new Map(costs.map((c) => [c.vehicle_id, Number(c.total) || 0]));
  const feeCounts = await auctionFeeCounts();
  // Darren's as-of date (newest date in the book, never after today), the same as Dealers, so the two agree
  const now = Date.parse(await bookAsOf());
  return rows.map((v) => {
    const cost = Number(v.purchase_price || 0) + Number(v.pack_amount || 0) + (costBy.get(v.id) || 0) + auctionFeeOf(v, feeCounts);
    const sale = v.sale_price === null ? null : Number(v.sale_price);
    const sold = !!v.sale_date && sale !== null;
    const owed = sold && !v.dealer_paid_at;
    // Darren: the title is gone when it was sent to the dealer (the sheet's DATE TITLE SENT, or marked on Titles)
    const titleGone = !!v.title_sent_at;
    const saleDate = iso(v.sale_date);
    const purchaseDate = iso(v.purchase_date);
    const from = owed ? saleDate : !sold ? purchaseDate : null;
    return {
      id: v.id,
      vin: v.vin,
      stock_number: v.stock_number,
      location: foldLocation(cfg, v.location) || "Unknown",
      channel: v.channel || "Unknown",
      purchase_date: purchaseDate,
      sale_date: saleDate,
      sale_price: sale,
      sold_to: v.sold_to,
      buy_fee: Number(v.buy_fee || 0),
      cost,
      gross: sold ? (sale as number) - cost - Number(v.buy_fee || 0) : null,
      owed,
      // delivered includes the DELIVERED sheet's "delivered, no date" (Darren's dealer exposure uses v.delivered)
      exposed: owed && (!!v.delivered_at || !!v.delivered_no_date) && titleGone,
      delivered_at: iso(v.delivered_at),
      title_sent_at: iso(v.title_sent_at),
      dealer_paid_at: iso(v.dealer_paid_at),
      days: from ? Math.floor((now - new Date(from).getTime()) / DAY) : null,
      buyback: /BB$/i.test(String(v.vin || "").trim()),
    };
  });
}

const inYear = (d: string | null, year: number) => !!d && d.startsWith(String(year));
const ageBucket = (days: number | null) => (days === null ? "unknown" : days <= 30 ? "0-30" : days <= 60 ? "31-60" : "60+");

interface Roll {
  key: string;
  units: number;
  revenue: number;
  gross: number;
  gpu: number;
}
function roll(cars: BookCar[], keyOf: (c: BookCar) => string): Roll[] {
  const m = new Map<string, Roll>();
  for (const c of cars) {
    const k = keyOf(c);
    const r = m.get(k) || { key: k, units: 0, revenue: 0, gross: 0, gpu: 0 };
    r.units += 1;
    r.revenue += c.sale_price || 0;
    r.gross += c.gross || 0;
    m.set(k, r);
  }
  return Array.from(m.values())
    .map((r) => ({ ...r, gpu: r.units ? r.gross / r.units : 0 }))
    .sort((a, b) => b.units - a.units);
}

export async function dashboardPanels(year: number) {
  const cars = await loadBookCars();
  const sold = cars.filter((c) => c.gross !== null && inYear(c.sale_date, year));
  const unsold = cars.filter((c) => !c.sale_date);
  const owed = cars.filter((c) => c.owed);
  const owed30 = owed.filter((c) => (c.days ?? 0) > 30);
  const exposed = owed.filter((c) => c.exposed);
  const sum = (xs: BookCar[], f: (c: BookCar) => number) => xs.reduce((s, c) => s + f(c), 0);

  // month x channel x market, for the click-a-month breakdown
  const months = new Map<string, { month: string; units: number; gross: number; buyFees: number; byChannel: Roll[]; byMarket: Roll[] }>();
  for (const m of Array.from(new Set(sold.map((c) => c.sale_date!.slice(0, 7)))).sort()) {
    const mc = sold.filter((c) => c.sale_date!.startsWith(m));
    months.set(m, { month: m, units: mc.length, gross: sum(mc, (c) => c.gross || 0), buyFees: sum(mc, (c) => c.buy_fee), byChannel: roll(mc, (c) => c.channel), byMarket: roll(mc, (c) => c.location) });
  }

  // pipeline: unsold by location and age
  const locations = Array.from(new Set(unsold.map((c) => c.location))).sort();
  const pipeline = locations.map((loc) => {
    const lc = unsold.filter((c) => c.location === loc);
    return {
      location: loc,
      units: lc.length,
      cost: sum(lc, (c) => c.cost),
      "0-30": lc.filter((c) => ageBucket(c.days) === "0-30").length,
      "31-60": lc.filter((c) => ageBucket(c.days) === "31-60").length,
      "60+": lc.filter((c) => ageBucket(c.days) === "60+").length,
    };
  });

  // buy fees on the year's sales
  const tiers = new Map<number, number>();
  for (const c of sold) if (c.buy_fee) tiers.set(c.buy_fee, (tiers.get(c.buy_fee) || 0) + 1);
  const buyFees = {
    charged: sum(sold, (c) => c.buy_fee),
    carsWithFee: sold.filter((c) => c.buy_fee > 0).length,
    collected: sum(sold.filter((c) => !c.owed), (c) => c.buy_fee),
    owed: sum(sold.filter((c) => c.owed), (c) => c.buy_fee),
    tiers: Array.from(tiers.entries()).map(([fee, count]) => ({ fee, count })).sort((a, b) => b.count - a.count),
  };

  // kicks (Fleet Command's copy) and buybacks (BB rows) in the year
  // VB-859: Fleet Command now says which it was; a buyback it recorded is counted once, as its BB row, not as a kick.
  // Who: the dealer each car was kicked by (Fleet Command), and the dealer each BB row was bought back from.
  let kicks = 0;
  const kickedByMap = new Map<string, number>();
  try {
    const fc = await db("fleet_command_vehicle").select("kicks");
    for (const r of fc)
      for (const k of Array.isArray(r.kicks) ? r.kicks : []) {
        if (!inYear(k?.kickedDate ?? null, year) || k?.type === "buyback") continue;
        kicks += 1;
        const who = String(k?.dealer || "").trim() || "Dealer not recorded";
        kickedByMap.set(who, (kickedByMap.get(who) || 0) + 1);
      }
  } catch {
    kicks = 0;
  }
  const buybacks = cars.filter((c) => c.buyback && inYear(c.purchase_date, year)).length;
  const boughtBackMap = new Map<string, number>();
  const bbRows = await db("vehicle")
    .whereRaw("upper(trim(vin)) like '%BB'")
    .whereRaw("extract(year from purchase_date) = ?", [year])
    .select("from_raw");
  for (const r of bbRows) {
    const who = String(r.from_raw || "").trim() || "Dealer not recorded";
    boughtBackMap.set(who, (boughtBackMap.get(who) || 0) + 1);
  }
  const topList = (m: Map<string, number>) =>
    Array.from(m.entries())
      .map(([dealer, count]) => ({ dealer, count }))
      .sort((a, b) => b.count - a.count || a.dealer.localeCompare(b.dealer));

  // D2D in the year. Unwinds (the BB leg) are a reversal, not a deal: held out here as on the D2D tab
  // (the same toDeal rule, so the two agree).
  let d2d = { deals: 0, saleFees: 0, buyFees: 0, goodwill: 0 };
  try {
    await ensureD2dBookColumns();
    // dashboard-d2d package (2026-12-04): the D2D tab's own list, so the register, the deals' own costs and the
    // settings count here exactly as there
    const live = (await liveD2dDeals()).filter((d) => (d.sale_date || "").slice(0, 4) === String(year));
    d2d = {
      deals: live.length,
      saleFees: sum2(live, (d) => d.sale_fee),
      buyFees: sum2(live, (d) => d.buy_fee),
      goodwill: sum2(live, (d) => d.goodwill),
    };
  } catch {
    /* no D2D table yet */
  }

  return {
    year,
    byChannel: roll(sold, (c) => c.channel),
    byMarket: roll(sold, (c) => c.location),
    months: Array.from(months.values()),
    street: {
      unsold: { units: unsold.length, amount: sum(unsold, (c) => c.cost) },
      owed: { units: owed.length, amount: sum(owed, (c) => c.sale_price || 0) },
      owed30: { units: owed30.length, amount: sum(owed30, (c) => c.sale_price || 0) },
      exposed: { units: exposed.length, amount: sum(exposed, (c) => c.sale_price || 0) },
    },
    pipeline,
    buyFees,
    kicks,
    buybacks,
    kickedBy: topList(kickedByMap),
    boughtBackFrom: topList(boughtBackMap),
    d2d,
  };
}

// The cars behind a number. `set` names the tile: sold | unsold | owed | owed30 | exposed |
// channel:<name> | market:<name> | month:<yyyy-mm> | age:<location>:<0-30|31-60|60+> | buyfee:<amount>
export async function carsBehind(set: string, year: number, q = ""): Promise<BookCar[]> {
  const cars = await loadBookCars();
  const sold = cars.filter((c) => c.gross !== null && inYear(c.sale_date, year));
  const [kind, a, b] = set.split(":");
  let out: BookCar[];
  switch (kind) {
    case "sold": out = sold; break;
    case "unsold": out = cars.filter((c) => !c.sale_date); break;
    case "owed": out = cars.filter((c) => c.owed); break;
    case "owed30": out = cars.filter((c) => c.owed && (c.days ?? 0) > 30); break;
    case "exposed": out = cars.filter((c) => c.exposed); break;
    case "channel": out = sold.filter((c) => c.channel === a); break;
    case "market": out = sold.filter((c) => c.location === a); break;
    case "month": out = sold.filter((c) => c.sale_date!.startsWith(a)); break;
    case "age": out = cars.filter((c) => !c.sale_date && c.location === a && ageBucket(c.days) === b); break;
    case "buyfee": out = sold.filter((c) => c.buy_fee === Number(a)); break;
    // dashboard-d2d package (2026-12-04): the year's sold cars carrying a retail figure (lib/retailLeg.ts)
    case "retail": {
      const ids = await retailCarIds();
      out = sold.filter((c) => ids.has(c.id));
      break;
    }
    default: out = [];
  }
  const find = q.trim().toUpperCase();
  if (find) out = out.filter((c) => c.vin.toUpperCase().includes(find) || (c.stock_number || "").toUpperCase().includes(find) || (c.sold_to || "").toUpperCase().includes(find));
  return out.sort((x, y) => (y.days ?? 0) - (x.days ?? 0) || String(y.sale_date).localeCompare(String(x.sale_date)));
}
