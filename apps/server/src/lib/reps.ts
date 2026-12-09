import db from "./db";
import { foldName } from "./nameFold";
import { activeMarkets, foldLocation, isTrade as isTradeChannel, isWholesale, loadBookConfig, type BookConfig } from "./bookConfig";
import { ensureBookExtras } from "./bookExtras";
import { datelessDeliveryPays, isOpenCar, openCarDefinition, repAtCostWithPack } from "./openCars";

// Buyers & Sellers (VB-811, rebuilt 2026-11-10 from Darren's 17 Sept face, source/part4_faces.js
// renderReps / repFace / marketSplit, and the car states in source/part2_engine.js).
//
// Darren's rules, kept as he wrote them:
//   - The board is for one year: cars SOLD that year (sale date). "Bought" = cars sold that year that he
//     bought; "Sold" = cars sold that year that he sold.
//   - Who is on the board: whose name is on the car AND who was paid on it (commission not zero) on at
//     least 5 sides. Darren's own name is a placeholder: as buyer it means a Buy Center car ("BUY CENTER"),
//     as seller it means nobody wholesaled it ("NOT WHOLESALED"), except his real buys from CUDA INC;
//     a trade-in has buyer "TRADE". People with 5+ cars and no commission go to "Not on the board".
//   - Order: by cars bought + sold (his code), most first.
//   - GPU greyed under 5 cars on a side (MIN_GPU_CARS).
//   - GPU belongs to the buyer. GPU is the rep's number, pack charged against the car; "with pack" adds
//     the pack back (what the company kept). Reps never see pack or "with pack" (Darren, 7 Sep).
//   - Open car = not (sold and delivered) and the dealer has not paid (Settings > Decisions can pick one of the
//     other two definitions, lib/openCars.ts; delivered includes the DELIVERED sheet's "delivered, no date").
//   - Phoenix against Dallas (the first two markets in Settings > Book setup): wholesale channels only, cars sold that year, bought by someone on the
//     board; the same-buyer cut needs 25+ cars in each market.
//
// From the book (not Darren's sheet columns): gross = sale - (purchase + pack + recon + transport) - buy
// fee, the app's settled rule; the sheet's own GROSS is not used. BUYER / SELLER / D.O.G. / KICKED /
// DATE TITLE SENT are read from the STOCK_DATA file by the Buyers & Sellers import into the columns
// below; until a file has been imported, the buyer and seller come from the commission lines.

export const MIN_GPU_CARS = 5;
export const MKT_MIN = 25;
export const AGE_AMBER = 60;
const TRADE = "TRADE";
const OWNER_NAME = "DARREN COLBY";
const OWNER_REAL_BUYS = ["CUDA INC"];
export const HOUSE_BUYER = "BUY CENTER";
export const HOUSE_SELLER = "NOT WHOLESALED";
// the markets come from Settings > Book setup (set up as PHOENIX, DALLAS)
const COST_TYPES = ["recon", "retail_pdi", "pdi", "transport_in", "transport_out", "other"];
const RECON_TYPES = ["recon", "pdi"];
const DAY = 86400000;

let ensured: Promise<void> | null = null;
export function ensureRepColumns(): Promise<void> {
  if (!ensured) {
    ensured = db
      .raw(
        `ALTER TABLE vehicle
           ADD COLUMN IF NOT EXISTS buyer_rep text,
           ADD COLUMN IF NOT EXISTS seller_rep text,
           ADD COLUMN IF NOT EXISTS grounded_at date,
           ADD COLUMN IF NOT EXISTS kicked_at date,
           ADD COLUMN IF NOT EXISTS title_sent_at date`,
      )
      .then(() => undefined)
      .catch((e) => {
        ensured = null;
        throw e;
      });
  }
  return ensured;
}

const iso = (d: unknown): string | null => {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(String(d));
  return Number.isNaN(x.getTime()) ? null : x.toISOString().slice(0, 10);
};

export interface Car {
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
  pack: number;
  costNoPack: number; // purchase + recon + transport
  cost: number; // + pack (the sheet's TOTAL COST)
  gross: number | null; // sale - cost - buy fee
  sold: boolean;
  delivered: boolean;
  dealerPaid: boolean;
  grounded: boolean;
  titleSent: boolean;
  recon: number;
  age: number | null; // days from purchase to sale (or today)
  buyerReal: string;
  sellerReal: string;
  buyerComm: number;
  sellerComm: number;
  open: boolean;
  owed: boolean;
  kickCountable: boolean;
  bbCountable: boolean;
  reconOpen: boolean;
}

export async function loadCars(): Promise<Car[]> {
  await Promise.all([ensureRepColumns(), ensureBookExtras()]);
  // titles-dealers-reps package (2026-12-04): Settings > Decisions "Which cars count as open"
  const openWhich = await openCarDefinition();
  const [rows, costs, comms, fc, cfg] = await Promise.all([
    db("vehicle").select(
      "id", "vin", "stock_number", "location", "channel", "from_raw", "purchase_price", "purchase_date", "pack_amount",
      "sale_price", "sale_date", "sold_to", "buy_fee", "delivered_at", "dealer_paid_at", "title_shipped_at", "title_status",
      "buyer_rep", "seller_rep", "grounded_at", "kicked_at", "title_sent_at", "delivered_no_date",
    ),
    db("vehicle_cost_line").whereIn("cost_type", COST_TYPES).select("vehicle_id", "cost_type").sum("amount as total").groupBy("vehicle_id", "cost_type"),
    db("vehicle_commission").whereIn("commission_type", ["wholesale_buyer", "wholesale_seller"]).select("vehicle_id", "commission_type", "staff_id", "amount"),
    db("fleet_command_vehicle").select("base_vin", "kicks", "on_ground", "grounded_date").catch(() => [] as any[]),
    loadBookConfig(),
  ]);
  const costBy = new Map<string, number>();
  const reconBy = new Map<string, number>();
  for (const c of costs) {
    costBy.set(c.vehicle_id, (costBy.get(c.vehicle_id) || 0) + Number(c.total || 0));
    if (RECON_TYPES.includes(c.cost_type)) reconBy.set(c.vehicle_id, (reconBy.get(c.vehicle_id) || 0) + Number(c.total || 0));
  }
  const commBy = new Map<string, { buyer?: { who: string; amt: number }; seller?: { who: string; amt: number } }>();
  for (const c of comms) {
    const e = commBy.get(c.vehicle_id) || {};
    const side = c.commission_type === "wholesale_buyer" ? "buyer" : "seller";
    e[side] = { who: foldName(c.staff_id), amt: Number(c.amount) || 0 };
    commBy.set(c.vehicle_id, e);
  }
  // Fleet Command's copy: a kick on the VIN, and whether the car is on the ground
  const fcBy = new Map<string, { kicked: boolean; grounded: boolean }>();
  for (const f of fc) {
    if (!f.base_vin) continue;
    const kicks = Array.isArray(f.kicks) ? f.kicks : [];
    const e = fcBy.get(f.base_vin) || { kicked: false, grounded: false };
    // a buyback Fleet Command recorded (VB-859) is not a kick: it shows as the BB row instead
    e.kicked = e.kicked || kicks.some((k: any) => k && k.kickedDate && k.type !== "buyback");
    e.grounded = e.grounded || !!f.on_ground || !!f.grounded_date;
    fcBy.set(f.base_vin, e);
  }
  const today = Date.now();

  return rows.map((v) => {
    const vin = String(v.vin || "").trim().toUpperCase();
    const bb = /BB$/.test(vin);
    const baseVin = vin.replace(/BB+$/, "");
    const from = String(v.from_raw || "").trim().toUpperCase();
    const pack = Number(v.pack_amount || 0);
    const costNoPack = Number(v.purchase_price || 0) + (costBy.get(v.id) || 0);
    const cost = costNoPack + pack;
    const sale = v.sale_price === null || v.sale_price === undefined ? null : Number(v.sale_price);
    const saleDate = iso(v.sale_date);
    const purchaseDate = iso(v.purchase_date);
    const sold = !!saleDate && sale !== null;
    // a delivered date, or the DELIVERED sheet's "delivered, no date" (Darren's v.delivered)
    const delivered = !!v.delivered_at || !!v.delivered_no_date;
    const dealerPaid = !!v.dealer_paid_at;
    const comm = commBy.get(v.id) || {};
    const buyer = v.buyer_rep ? foldName(v.buyer_rep) : comm.buyer?.who || "";
    const seller = v.seller_rep ? foldName(v.seller_rep) : comm.seller?.who || "";
    const isTrade = from === TRADE || isTradeChannel(cfg, v.channel);
    const ownerRealBuy = buyer === OWNER_NAME && OWNER_REAL_BUYS.includes(from);
    const buyerReal = isTrade ? TRADE : buyer === OWNER_NAME && !ownerRealBuy ? HOUSE_BUYER : buyer;
    const sellerReal = seller === OWNER_NAME ? HOUSE_SELLER : seller;
    const fcCar = bb ? undefined : fcBy.get(baseVin);
    const toOverstock = String(v.sold_to || "").toUpperCase().includes("OVERSTOCK");
    const recon = reconBy.get(v.id) || 0;
    const ageFrom = purchaseDate ? new Date(purchaseDate).getTime() : null;
    const ageTo = sold ? new Date(saleDate as string).getTime() : today;
    return {
      id: v.id,
      vin: v.vin,
      stock_number: v.stock_number,
      location: foldLocation(cfg, v.location) || "", // a market's other spellings read as the market
      channel: v.channel || "",
      purchase_date: purchaseDate,
      sale_date: saleDate,
      sale_price: sale,
      sold_to: v.sold_to,
      buy_fee: Number(v.buy_fee || 0),
      pack,
      costNoPack,
      cost,
      gross: sold ? (sale as number) - cost - Number(v.buy_fee || 0) : null,
      sold,
      delivered,
      dealerPaid,
      grounded: !!v.grounded_at || !!fcCar?.grounded,
      titleSent: !!v.title_sent_at,
      recon,
      age: ageFrom === null ? null : Math.max(0, Math.floor((ageTo - ageFrom) / DAY)),
      buyerReal,
      sellerReal,
      // a commission counts for the person named on the car (a line left over from an older upload
      // under another name does not)
      buyerComm: comm.buyer && comm.buyer.who === buyer ? comm.buyer.amt : 0,
      sellerComm: comm.seller && comm.seller.who === seller ? comm.seller.amt : 0,
      open: isOpenCar(openWhich, { sold, delivered, dealerPaid }),
      owed: sold && !dealerPaid,
      kickCountable: (!!v.kicked_at || !!fcCar?.kicked) && !toOverstock,
      bbCountable: bb && !toOverstock,
      reconOpen: recon > 0,
    };
  });
}

export const soldIn = (c: Car, year: number) => c.sold && !!c.sale_date && c.sale_date.startsWith(String(year));

export interface Agg {
  units: number;
  gross: number;
  pack: number;
  grossPack: number;
  gpu: number;
  gpuPack: number;
}
export function agg(list: Car[]): Agg {
  let gross = 0;
  let pack = 0;
  for (const c of list) {
    gross += c.gross || 0;
    pack += c.pack;
  }
  const units = list.length;
  return { units, gross, pack, grossPack: gross + pack, gpu: units ? gross / units : 0, gpuPack: units ? (gross + pack) / units : 0 };
}

export async function salesYears(): Promise<number[]> {
  const rows = await db("vehicle").whereNotNull("sale_date").whereNotNull("sale_price").distinct(db.raw("EXTRACT(YEAR FROM sale_date)::int as year")).orderBy("year", "desc");
  return rows.map((r: any) => Number(r.year));
}

export function pickYear(years: number[], requested: unknown): number {
  const y = Number(requested);
  return y && years.includes(y) ? y : years[0] || new Date().getFullYear();
}

// ---------- the board ----------

interface NameCount {
  name: string;
  b: number;
  s: number;
  paid: number;
}
function repNames(cars: Car[], year: number) {
  const s = new Map<string, { b: number; s: number; bp: number; sp: number }>();
  for (const v of cars) {
    if (!soldIn(v, year)) continue;
    if (v.buyerReal) {
      const a = s.get(v.buyerReal) || { b: 0, s: 0, bp: 0, sp: 0 };
      a.b++;
      if (v.buyerComm !== 0) a.bp++;
      s.set(v.buyerReal, a);
    }
    if (v.sellerReal) {
      const a = s.get(v.sellerReal) || { b: 0, s: 0, bp: 0, sp: 0 };
      a.s++;
      if (v.sellerComm !== 0) a.sp++;
      s.set(v.sellerReal, a);
    }
  }
  const all: NameCount[] = Array.from(s.entries()).map(([name, a]) => ({ name, b: a.b, s: a.s, paid: a.bp + a.sp }));
  return {
    reps: all.filter((r) => r.paid >= MIN_GPU_CARS).sort((x, y) => y.b + y.s - (x.b + x.s)),
    unpaid: all.filter((r) => r.paid === 0 && r.b + r.s >= MIN_GPU_CARS).sort((x, y) => y.b + y.s - (x.b + x.s)),
  };
}

function marketBox(cars: Car[]) {
  const a = agg(cars);
  const win = cars.filter((v) => (v.gross || 0) > 0);
  const los = cars.filter((v) => (v.gross || 0) < 0);
  const lossTot = los.reduce((s, v) => s + (v.gross || 0), 0);
  const n = cars.length;
  return {
    n,
    gpu: a.gpu,
    gpuPack: a.gpuPack,
    packPer: n ? a.pack / n : 0,
    win: win.length,
    winPct: n ? (100 * win.length) / n : 0,
    winGpuPack: win.length ? agg(win).gpuPack : 0,
    los: los.length,
    losPct: n ? (100 * los.length) / n : 0,
    lossTot,
    lossPerCar: n ? lossTot / n : 0,
  };
}

// Darren's head-to-head is between two markets: the first market in Settings > Book setup (Phoenix, "phoenix" in
// the field names below) and the second (Dallas, "dallas"). The field names stay as they were so the page and
// anything reading this keep working; the client labels them from the setup. A third market is listed in
// "markets" once it has wholesale sales, but is not in the head-to-head.
function marketSplit(cars: Car[], year: number, names: Set<string>, cfg: BookConfig) {
  const all = activeMarkets(cfg).map((m) => m.name);
  if (all.length < 2) return null;
  const [A, B] = all;
  const ws = cars.filter((v) => soldIn(v, year) && isWholesale(cfg, v.channel) && v.location);
  if (![A, B].every((mk) => ws.some((v) => v.location === mk))) return null;
  const MARKETS = all.filter((mk) => mk === A || mk === B || ws.some((v) => v.location === mk));
  const buy: Record<string, ReturnType<typeof marketBox>> = {};
  const sell: Record<string, ReturnType<typeof marketBox>> = {};
  for (const mk of MARKETS) {
    buy[mk] = marketBox(ws.filter((v) => v.location === mk && names.has(v.buyerReal)));
    sell[mk] = marketBox(ws.filter((v) => v.location === mk && names.has(v.sellerReal)));
  }
  // Dallas's own deals re-weighted to Phoenix's hit rate (Darren's dallasAtPhxLossRate)
  const d = buy[B];
  const w = buy[A].winPct / 100;
  const dallasAtPhxLossRate = !d.los || !d.win ? d.gpuPack : w * d.winGpuPack + (1 - w) * (d.lossTot / d.los + d.packPer);
  const both = Array.from(names)
    .map((name) => {
      const px = ws.filter((v) => v.buyerReal === name && v.location === A);
      const dl = ws.filter((v) => v.buyerReal === name && v.location === B);
      if (px.length < MKT_MIN || dl.length < MKT_MIN) return null;
      const a = agg(px);
      const c = agg(dl);
      return { name, phoenix: px.length, phoenixGpuPack: a.gpuPack, dallas: dl.length, dallasGpuPack: c.gpuPack, difference: c.gpuPack - a.gpuPack };
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => a.difference - b.difference);
  return {
    markets: MARKETS.map((mk) => ({ market: mk, bought: buy[mk], sold: sell[mk] })),
    gap: buy[A].gpuPack - buy[B].gpuPack,
    dallasAtPhxLossRate,
    sameBuyer: both,
    minEachMarket: MKT_MIN,
  };
}

function packSpread(cars: Car[]): string {
  const c = new Map<number, number>();
  for (const v of cars) if (v.pack) c.set(v.pack, (c.get(v.pack) || 0) + 1);
  const ks = Array.from(c.keys()).sort((a, b) => a - b);
  const $ = (n: number) => `$${Math.round(n).toLocaleString()}`;
  if (!ks.length) return "no pack on these cars";
  if (ks.length === 1) return `every one packs ${$(ks[0])}`;
  return "pack runs " + ks.map((k) => `${$(k)} on ${c.get(k)!.toLocaleString()}`).join(" and ");
}

export async function repBoard(year: number) {
  const cars = await loadCars();
  const { reps, unpaid } = repNames(cars, year);
  const names = new Set(reps.map((r) => r.name));
  const rows = reps.map((r) => {
    const bought = cars.filter((v) => soldIn(v, year) && v.buyerReal === r.name);
    const sold = cars.filter((v) => soldIn(v, year) && v.sellerReal === r.name);
    const open = cars.filter((v) => v.open && (v.buyerReal === r.name || v.sellerReal === r.name));
    const ab = agg(bought);
    const as = agg(sold);
    return { name: r.name, bought: bought.length, sold: sold.length, gpuBuys: ab.gpu, gpuBuysPack: ab.gpuPack, gpuSales: as.gpu, gpuSalesPack: as.gpuPack, packOnBuys: ab.pack, open: open.length, commissionSides: r.paid };
  });
  const allBought = cars.filter((v) => soldIn(v, year) && names.has(v.buyerReal));
  const allSold = cars.filter((v) => soldIn(v, year) && names.has(v.sellerReal));
  const totOpen = cars.filter((v) => v.open && (names.has(v.buyerReal) || names.has(v.sellerReal)));
  const tb = agg(allBought);
  const ts = agg(allSold);
  const total = { name: `All ${reps.length} on the board`, bought: allBought.length, sold: allSold.length, gpuBuys: tb.gpu, gpuBuysPack: tb.gpuPack, gpuSales: ts.gpu, gpuSalesPack: ts.gpuPack, packOnBuys: tb.pack, open: totOpen.length };

  // Not on the board: the attribution buckets first, then Darren himself, then anyone with no commission
  const buckets = unpaid.filter((r) => r.name === HOUSE_BUYER || r.name === HOUSE_SELLER || r.name === TRADE);
  const owner = unpaid.filter((r) => r.name === OWNER_NAME);
  const others = unpaid.filter((r) => !buckets.includes(r) && !owner.includes(r));
  const notOnBoard = [...buckets, ...owner, ...others].map((r) => {
    const l = cars.filter((v) => soldIn(v, year) && (r.b ? v.buyerReal === r.name : v.sellerReal === r.name));
    const why =
      r.name === HOUSE_BUYER ? "owner named as a placeholder: a Buy Center car"
      : r.name === HOUSE_SELLER ? "owner named as seller: no rep wholesaled it"
      : r.name === TRADE ? "nobody bought it, it came in on a trade"
      : r.name === OWNER_NAME ? "his own buys, commission zero by choice"
      : "commission zero on every one";
    return { name: r.name, side: r.b ? "bought" : "sold", cars: l.length, gpu: l.length ? agg(l).gpu : null, why };
  });

  return {
    year,
    minGpuCars: MIN_GPU_CARS,
    rows,
    total,
    packNote: packSpread(allBought),
    notOnBoard,
    market: marketSplit(cars, year, names, await loadBookConfig()),
    buyerSellerFromSheet: cars.some((c) => c.buyerReal === HOUSE_BUYER || c.sellerReal === HOUSE_SELLER),
  };
}

// ---------- one rep's page ----------

export async function repPage(name: string, year: number, forRep: boolean) {
  const cars = await loadCars();
  const mine = cars.filter((v) => v.buyerReal === name || v.sellerReal === name);
  const bought = mine.filter((v) => soldIn(v, year) && v.buyerReal === name);
  const sold = mine.filter((v) => soldIn(v, year) && v.sellerReal === name);
  const open = mine.filter((v) => v.open);
  const ab = agg(bought);
  const as = agg(sold);
  // A rep's own "at cost" is without pack (Darren, 7 Sep: pack never appears on a rep's numbers); Settings > Decisions
  // "A rep's own at cost includes pack" switches it to with pack, as on Darren's 17 Sept face (which was the admin's view).
  const repWithPack = forRep && (await repAtCostWithPack());
  const atCost = (l: Car[]) => l.reduce((s, v) => s + (forRep && !repWithPack ? v.costNoPack : v.cost), 0);

  const boxes = repBoxes(open).map((b, i) => ({
    key: String(i),
    level: b.level,
    label: b.label,
    estimate: b.estimate,
    cars: b.list.length,
    atCost: atCost(b.list),
    over60: b.list.filter((v) => v.age !== null && v.age > AGE_AMBER).length,
  }));

  // his commission, from the commission lines (all years, as Darren's face)
  const lines = await db("vehicle_commission")
    .join("vehicle", "vehicle.id", "vehicle_commission.vehicle_id")
    .whereIn("vehicle_commission.commission_type", ["wholesale_buyer", "wholesale_seller"])
    .select("vehicle_commission.staff_id", "vehicle_commission.amount", "vehicle_commission.paid_at", "vehicle.delivered_at", "vehicle.dealer_paid_at", "vehicle.delivered_no_date");
  // the pay-run gate: a delivered date (or a dateless delivery when Settings > Decisions allows it) and the dealer paid
  const noDateOk = await datelessDeliveryPays();
  let paid = 0, paidSides = 0, due = 0, dueSides = 0, waiting = 0, waitingSides = 0;
  for (const l of lines) {
    if (foldName(l.staff_id) !== name) continue;
    const amt = Number(l.amount) || 0;
    if (!amt) continue;
    if (l.paid_at) { paid += amt; paidSides++; }
    else if ((l.delivered_at || (noDateOk && l.delivered_no_date)) && l.dealer_paid_at) { due += amt; dueSides++; }
    else { waiting += amt; waitingSides++; }
  }

  const owed = mine.filter((v) => v.owed);
  const undelivered = mine.filter((v) => v.sold && !v.delivered);
  const noTitle = owed.filter((v) => !v.titleSent);
  const saleSum = (l: Car[]) => l.reduce((s, v) => s + (v.sale_price || 0), 0);

  const byMarket = Array.from(new Set(bought.map((v) => v.location || "Unknown"))).sort().map((loc) => {
    const a = agg(bought.filter((v) => (v.location || "Unknown") === loc));
    return { market: loc, bought: a.units, gross: a.gross, gpu: a.gpu };
  });
  const months = Array.from(new Set(bought.map((v) => Number(v.sale_date!.slice(5, 7))))).sort((a, b) => a - b);
  const byMonth = months.map((m) => {
    const a = agg(bought.filter((v) => Number(v.sale_date!.slice(5, 7)) === m));
    return { month: m, bought: a.units, sold: sold.filter((v) => Number(v.sale_date!.slice(5, 7)) === m).length, gross: a.gross, gpu: a.gpu };
  });

  const page = {
    name,
    year,
    minGpuCars: MIN_GPU_CARS,
    tiles: {
      bought: { cars: ab.units, gpu: ab.gpu, gpuPack: ab.gpuPack },
      sold: { cars: as.units, gpu: as.gpu, gpuPack: as.gpuPack },
      grossBuys: { gross: ab.gross, grossPack: ab.grossPack, pack: ab.pack },
      grossSales: { gross: as.gross, grossPack: as.grossPack, pack: as.pack },
      open: { cars: open.length, atCost: atCost(open) },
    },
    boxes,
    commission: { paid, paidSides, due, dueSides, waiting, waitingSides },
    stillComingIn: {
      owed: { cars: owed.length, amount: saleSum(owed) },
      undelivered: { cars: undelivered.length, amount: saleSum(undelivered) },
      noTitle: { cars: noTitle.length, amount: saleSum(noTitle) },
    },
    byMarket,
    byMonth,
    kicks: mine.filter((v) => v.kickCountable).length,
    buybacks: mine.filter((v) => v.bbCountable).length,
  };
  return forRep ? stripPack(page) : page;
}

// A rep never sees pack (Darren, 7 Sep: "their GPUs don't indicate pack, it's not supposed to").
function stripPack<T extends { tiles: any }>(page: T): T {
  const t = page.tiles;
  return {
    ...page,
    tiles: {
      ...t,
      bought: { cars: t.bought.cars, gpu: t.bought.gpu },
      sold: { cars: t.sold.cars, gpu: t.sold.gpu },
      grossBuys: { gross: t.grossBuys.gross },
      grossSales: { gross: t.grossSales.gross },
    },
  };
}

function repBoxes(open: Car[]) {
  const inbound = open.filter((v) => !v.grounded);
  const onGround = open.filter((v) => v.grounded);
  const ogSold = onGround.filter((v) => v.sold);
  const ogUnsold = onGround.filter((v) => !v.sold);
  return [
    { level: 0, label: "On inventory", list: open, estimate: false },
    { level: 1, label: "Not on ground: inbound", list: inbound, estimate: false },
    { level: 1, label: "On ground", list: onGround, estimate: false },
    { level: 2, label: "On ground: sold", list: ogSold, estimate: false },
    { level: 3, label: "recon open", list: ogSold.filter((v) => v.reconOpen), estimate: true },
    { level: 3, label: "ready to ship", list: ogSold.filter((v) => !v.reconOpen), estimate: true },
    { level: 2, label: "On ground: unsold", list: ogUnsold, estimate: false },
    { level: 3, label: "recon open", list: ogUnsold.filter((v) => v.reconOpen), estimate: true },
    { level: 3, label: "ready when it sells", list: ogUnsold.filter((v) => !v.reconOpen), estimate: true },
  ];
}

// ---------- the cars behind a number ----------
// who = a rep's name (his page and his board row) or "" for board-wide sets (admins only, checked by the route).
// set: bought | sold | open | box:<n> | paid | owed | undelivered | notitle | market:<loc> | month:<n> | kicks | buybacks
//      board-wide: boardopen | att:<name> | mkt:<PHOENIX|DALLAS>:<bought|sold|losers> | mktb:<name>
export async function repCars(who: string, set: string, year: number): Promise<Car[]> {
  const [cars, cfg] = await Promise.all([loadCars(), loadBookConfig()]);
  const [kind, a, b] = set.split(":");
  const mine = who ? cars.filter((v) => v.buyerReal === who || v.sellerReal === who) : [];
  const bought = mine.filter((v) => soldIn(v, year) && v.buyerReal === who);
  let out: Car[] = [];
  switch (kind) {
    case "bought": out = bought; break;
    case "sold": out = mine.filter((v) => soldIn(v, year) && v.sellerReal === who); break;
    case "open": out = mine.filter((v) => v.open); break;
    case "box": out = repBoxes(mine.filter((v) => v.open))[Number(a)]?.list || []; break;
    case "paid": {
      const lines = await db("vehicle_commission")
        .whereIn("commission_type", ["wholesale_buyer", "wholesale_seller"])
        .whereNotNull("paid_at")
        .whereNot("amount", 0)
        .select("vehicle_id", "staff_id");
      const ids = new Set(lines.filter((l) => foldName(l.staff_id) === who).map((l) => l.vehicle_id));
      out = cars.filter((v) => ids.has(v.id));
      break;
    }
    case "owed": out = mine.filter((v) => v.owed); break;
    case "undelivered": out = mine.filter((v) => v.sold && !v.delivered); break;
    case "notitle": out = mine.filter((v) => v.owed && !v.titleSent); break;
    case "market": out = bought.filter((v) => (v.location || "Unknown") === a); break;
    case "month": out = bought.filter((v) => Number(v.sale_date!.slice(5, 7)) === Number(a)); break;
    case "kicks": out = mine.filter((v) => v.kickCountable); break;
    case "buybacks": out = mine.filter((v) => v.bbCountable); break;
    default: {
      // board-wide sets
      const { reps } = repNames(cars, year);
      const names = new Set(reps.map((r) => r.name));
      if (kind === "boardopen") out = cars.filter((v) => v.open && (names.has(v.buyerReal) || names.has(v.sellerReal)));
      else if (kind === "att") {
        const boughtAny = cars.some((v) => soldIn(v, year) && v.buyerReal === a);
        out = cars.filter((v) => soldIn(v, year) && (boughtAny ? v.buyerReal === a : v.sellerReal === a));
      } else if (kind === "mkt") {
        const ws = cars.filter((v) => soldIn(v, year) && isWholesale(cfg, v.channel) && v.location === a);
        if (b === "sold") out = ws.filter((v) => names.has(v.sellerReal));
        else out = ws.filter((v) => names.has(v.buyerReal) && (b !== "losers" || (v.gross || 0) < 0));
      } else if (kind === "mktb") {
        // his cars in the second market (Dallas) - the head-to-head's "dallas" column
        const second = activeMarkets(cfg)[1]?.name;
        out = cars.filter((v) => soldIn(v, year) && isWholesale(cfg, v.channel) && v.location === second && v.buyerReal === a);
      }
    }
  }
  return out.sort((x, y) => String(y.sale_date || "").localeCompare(String(x.sale_date || "")) || (y.age ?? 0) - (x.age ?? 0));
}

// What a list row shows. A rep gets no pack: cost is what we are in the car without pack (as the single-car
// lookup), and on a sold car the cost is left out so the pack can't be worked out from sale - cost - gross.
// repWithPack (Settings > Decisions "A rep's own at cost includes pack"): an unsold car's cost is with pack, the same
// as the open-cars tile, so the rep's page adds up; a sold car still shows no cost.
export function carRow(c: Car, forRep: boolean, repWithPack = false) {
  const base = {
    id: c.id,
    vin: c.vin,
    stock_number: c.stock_number,
    location: c.location,
    channel: c.channel,
    purchase_date: c.purchase_date,
    sale_date: c.sale_date,
    sold_to: c.sold_to,
    sale_price: c.sale_price,
    gross: c.gross,
    days: c.age,
  };
  if (forRep) return { ...base, cost: c.sold ? null : repWithPack ? c.cost : c.costNoPack };
  return { ...base, cost: c.cost, pack: c.pack };
}
