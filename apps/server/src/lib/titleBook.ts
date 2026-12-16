import db from "./db";
import { ensureDrivewayRegisterTable, ensureVehiclePayrollColumns, ensureVehicleTitleColumns } from "./schema";
import { loadBookCars, type BookCar } from "./dashboardPanels";
import { isDriveway, loadBookConfig } from "./bookConfig";
import { getSetting } from "./appSettings";
import { bookAsOf } from "./dealerStatements";

// Darren's 17 Sept Titles tab and his Driveway tab, worked out from the book (source/part4i_titles.js,
// part4f_driveway.js and the TSHIP / TPRES / TCERT / DWY readers in part2_engine.js). Rebuilt 2026-11-10 (VB-811).
//
//   Paid for       = PAID FOR DATE, or CFAS PMT (CFAS funded it, so the seller was paid that day). Darren,
//                    11 Sep 2026: "the Mercedes is paid for. We bought it from a consumer, so we paid for it."
//   Title held     = a person has marked it (status In House or Clear) or we hold the certificate (a title
//                    number from TITLES_IN_HOUSE or typed in). Only a person declares "in house".
//   In the post    = the auction's shipped notice, not held yet. At the auction = a "title present" notice, not
//                    shipped, not held. Inbound = either. A car sits at the furthest stage it has reached.
//   Owed           = sold and the dealer has not paid. Money waiting = the sale price on owed cars.
//   Stale          = more than 7 days at its stage (TITLE_STALE).
//   Driveway       = the register raises a chase, the book closes it: a car is still standing when the
//                    register is not ticked and the book has no delivery date (Darren's 17 Sept code).

export const TITLE_STALE = 7;
const DAY = 86400000;

let titleColsEnsured = false;
export async function ensureTitleFeedColumns() {
  if (titleColsEnsured) return;
  await ensureVehicleTitleColumns();
  await db.raw(`
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS title_ship_source text;
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS title_ship_tracking text;
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS title_ship_to text;
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS title_present_source text;
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS title_present_held_at text;
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS title_present_vehicle_at text;
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS title_cert_owner text;
  `);
  titleColsEnsured = true;
}

let drivewayColsEnsured = false;
export async function ensureDrivewayRegisterColumns() {
  if (drivewayColsEnsured) return;
  await ensureDrivewayRegisterTable();
  await db.raw(`
    ALTER TABLE driveway_register ADD COLUMN IF NOT EXISTS note text;
    ALTER TABLE driveway_register ADD COLUMN IF NOT EXISTS pickup_text text;
  `);
  drivewayColsEnsured = true;
}

const iso = (d: unknown): string | null => {
  if (!d) return null;
  if (d instanceof Date) {
    if (Number.isNaN(d.getTime())) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  return String(d).slice(0, 10);
};
const daysBetween = (from: string | null, to: string): number | null => (from ? Math.round((Date.parse(to) - Date.parse(from)) / DAY) : null);
const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface TitleCar {
  id: string;
  vin: string;
  stock_number: string | null;
  bought_from: string | null;
  channel: string;
  paid_on: string | null;
  paid_by_cfas: boolean;
  sale_date: string | null;
  sold_to: string | null;
  status: "owed" | "settled" | "unsold";
  at_stake: number; // owed or settled: the sale price; unsold: the cost
  cost: number;
  title_status: string | null;
  title_number: string | null;
  title_state: string | null;
  held: boolean;
  stage: "in house" | "in the post" | "at the auction" | "";
  stage_since: string | null;
  stage_days: number | null;
  shipped_at: string | null;
  ship_source: string | null;
  ship_tracking: string | null;
  ship_to: string | null;
  present_at: string | null;
  present_source: string | null;
  present_held_at: string | null;
  days_since_paid: number | null;
  cert_owner: string | null;
}

async function loadTitleCars(today: string): Promise<TitleCar[]> {
  await ensureTitleFeedColumns();
  await ensureVehiclePayrollColumns();
  const [book, rows] = await Promise.all([
    loadBookCars(),
    db("vehicle").select(
      "id", "from_raw", "paid_for_at", "cfas_funded_at", "title_status", "title_number", "title_state",
      "title_shipped_at", "title_present_at", "title_ship_source", "title_ship_tracking", "title_ship_to",
      "title_present_source", "title_present_held_at", "title_cert_owner",
    ),
  ]);
  const byId = new Map<string, BookCar>(book.map((c) => [c.id, c]));
  return rows.map((v) => {
    const c = byId.get(v.id) as BookCar;
    const sold = c.sale_date !== null && c.sale_price !== null;
    const status: TitleCar["status"] = !sold ? "unsold" : c.owed ? "owed" : "settled";
    const held = v.title_status === "In House" || v.title_status === "Clear" || !!(v.title_number && String(v.title_number).trim());
    const shipped = iso(v.title_shipped_at);
    const present = iso(v.title_present_at);
    const stage: TitleCar["stage"] = held ? "in house" : shipped ? "in the post" : present ? "at the auction" : "";
    const stageSince = stage === "in the post" ? shipped : stage === "at the auction" ? present : null;
    const paidOn = iso(v.paid_for_at) || iso(v.cfas_funded_at);
    return {
      id: v.id,
      vin: c.vin,
      stock_number: c.stock_number,
      bought_from: v.from_raw || null,
      channel: c.channel,
      paid_on: paidOn,
      paid_by_cfas: !v.paid_for_at && !!v.cfas_funded_at,
      sale_date: c.sale_date,
      sold_to: c.sold_to,
      status,
      at_stake: r2(status === "unsold" ? c.cost : c.sale_price || 0),
      cost: r2(c.cost),
      title_status: v.title_status || null,
      title_number: v.title_number ? String(v.title_number).trim() : null,
      title_state: v.title_state || null,
      held,
      stage,
      stage_since: stageSince,
      stage_days: daysBetween(stageSince, today),
      shipped_at: shipped,
      ship_source: v.title_ship_source || null,
      ship_tracking: v.title_ship_tracking || null,
      ship_to: v.title_ship_to || null,
      present_at: present,
      present_source: v.title_present_source || null,
      present_held_at: v.title_present_held_at || null,
      days_since_paid: daysBetween(paidOn, today),
      cert_owner: v.title_cert_owner || null,
    };
  });
}

// Days (in the post, at the auction, since paid) count to the book's as-of date (bookAsOf: the newest date in the
// book, never after today in Phoenix), the same date the Dashboard, D2D and Dealers use.
export async function buildTitleBook(asOf?: string) {
  const today = asOf || (await bookAsOf());
  const cars = await loadTitleCars(today);
  const ids = (xs: TitleCar[]) => xs.map((c) => c.id);
  const paidFor = cars.filter((c) => c.paid_on);
  const noTitle = paidFor.filter((c) => !c.held);
  const owed = noTitle.filter((c) => c.status === "owed");
  const unsold = noTitle.filter((c) => c.status === "unsold");
  const settled = noTitle.filter((c) => c.status === "settled");
  const inPost = cars.filter((c) => c.stage === "in the post");
  const atAuction = cars.filter((c) => c.stage === "at the auction");
  const inbound = [...atAuction, ...inPost];

  const stageRow = (key: string, why: string, l: TitleCar[]) => {
    const onOwed = l.filter((c) => c.status === "owed");
    return {
      key,
      why,
      titles: l.length,
      onOwed: onOwed.length,
      moneyWaiting: r2(sum(onOwed, (c) => c.at_stake)),
      stale: l.filter((c) => (c.stage_days || 0) > TITLE_STALE).length,
      oldest: l.length ? Math.max(...l.map((c) => c.stage_days || 0)) : 0,
      ids: ids(l),
    };
  };
  // inbound by holder: who has the paper (the auction named on the notice)
  const holders = new Map<string, TitleCar[]>();
  inbound.forEach((c) => {
    const k = ((c.stage === "in the post" ? c.ship_source : c.present_source) || "(not named)").trim().toUpperCase();
    holders.set(k, [...(holders.get(k) || []), c]);
  });

  const exposureRow = (key: string, why: string, l: TitleCar[]) => ({
    key,
    why,
    cars: l.length,
    money: r2(sum(l, (c) => c.at_stake)),
    over30: l.filter((c) => (c.days_since_paid || 0) > 30).length,
    oldest: l.length ? Math.max(...l.map((c) => c.days_since_paid || 0)) : 0,
    ids: ids(l),
  });

  // certificates of title held
  const certs = cars.filter((c) => c.title_number);
  const confirm = certs.filter((c) => c.title_status === "In House" || c.title_status === "Clear");
  const sheetSaysNo = certs.filter((c) => !(c.title_status === "In House" || c.title_status === "Clear"));
  const byNumber = new Map<string, TitleCar[]>();
  certs.forEach((c) => {
    const k = (c.title_number as string).replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (k) byNumber.set(k, [...(byNumber.get(k) || []), c]);
  });
  const toQuery: { id: string; vin: string; stock_number: string | null; title_number: string; title_state: string | null; problem: string }[] = [];
  certs.forEach((c) => {
    const k = (c.title_number as string).replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    const dup = (byNumber.get(k) || []).length > 1;
    // Arizona writes a title number as A + nine digits; other states differ, so only AZ (or no state) is tested
    const az = !c.title_state || c.title_state.toUpperCase() === "AZ";
    const odd = az && !/^A\d{9}$/.test(c.title_number as string);
    if (dup || odd) toQuery.push({ id: c.id, vin: c.vin, stock_number: c.stock_number, title_number: c.title_number as string, title_state: c.title_state, problem: dup ? "on two cars" : "not A + 9 digits" });
  });
  const owners = new Map<string, TitleCar[]>();
  certs.forEach((c) => {
    if (!c.cert_owner) return;
    const k = c.cert_owner.trim().toUpperCase();
    owners.set(k, [...(owners.get(k) || []), c]);
  });

  const byDaysDesc = (a: TitleCar, b: TitleCar) => (b.stage_days || 0) - (a.stage_days || 0);
  return {
    today,
    staleDays: TITLE_STALE,
    tiles: {
      paidNoTitle: { cars: noTitle.length, atCost: r2(sum(noTitle, (c) => c.cost)), ids: ids(noTitle) },
      soldOwed: { cars: owed.length, owed: r2(sum(owed, (c) => c.at_stake)), ids: ids(owed) },
      unsold: { cars: unsold.length, atCost: r2(sum(unsold, (c) => c.at_stake)), ids: ids(unsold) },
      inbound: { cars: inbound.length, atAuction: atAuction.length, inPost: inPost.length, ids: ids(inbound) },
    },
    feedsLoaded: { shipped: cars.filter((c) => c.shipped_at).length, present: cars.filter((c) => c.present_at).length, shipDetails: cars.filter((c) => c.ship_source || c.ship_tracking).length },
    inboundStages: [stageRow("At the auction", "they hold it and have not posted it: ring the auction", atAuction), stageRow("In the post", "moving, with a tracking number: ring the carrier", inPost)].filter((r) => r.titles),
    inboundHolders: Array.from(holders.entries())
      .map(([k, l]) => stageRow(k, `${l.filter((c) => c.stage === "at the auction").length} at the auction, ${l.filter((c) => c.stage === "in the post").length} in the post`, l))
      .sort((a, b) => b.titles - a.titles),
    atAuction: atAuction.slice().sort(byDaysDesc),
    inPost: inPost.slice().sort(byDaysDesc),
    exposure: [
      exposureRow("Sold and still owed", "a dealer owes us and is waiting on the title", owed),
      exposureRow("Unsold", "cannot be sold until the title is here", unsold),
      exposureRow("Sold and settled", "they paid anyway; the title still owes them", settled),
    ].filter((r) => r.cars),
    longestSincePaid: noTitle.slice().sort((a, b) => (b.days_since_paid || 0) - (a.days_since_paid || 0)).slice(0, 25),
    certificates: {
      onFile: certs.length,
      confirm: confirm.length,
      sheetSaysNo: sheetSaysNo.length,
      toQuery: toQuery.length,
      ids: { onFile: ids(certs), confirm: ids(confirm), sheetSaysNo: ids(sheetSaysNo) },
      sheetSaysNoList: sheetSaysNo,
      toQueryList: toQuery,
      owners: Array.from(owners.values())
        .map((l) => ({ owner: l[0].cert_owner as string, titles: l.length, unsold: l.filter((c) => c.status === "unsold").length, owed: l.filter((c) => c.status === "owed").length, value: r2(sum(l, (c) => c.at_stake)), ids: ids(l) }))
        .sort((a, b) => b.titles - a.titles),
    },
  };
}

// The cars behind a title number, with the columns a title question needs
export async function titleCarsByIds(idList: string[], asOf?: string) {
  const want = new Set(idList);
  return (await loadTitleCars(asOf || (await bookAsOf()))).filter((c) => want.has(c.id));
}

// ---------------------------------------------------------------- the driveway register against the book
export async function buildDrivewayRegister(showGross: boolean, asOf?: string) {
  const today = asOf || (await bookAsOf()); // Standing counts to the book's as-of date, as on Titles
  const cfg = await loadBookConfig(); // which channels are the driveway column (Settings > Book setup)
  await ensureDrivewayRegisterColumns();
  await ensureVehiclePayrollColumns();
  const [register, book, delivered] = await Promise.all([
    db("driveway_register").select("*"),
    loadBookCars(),
    db("vehicle").select("id", "delivered_at", "dealer_paid_at"),
  ]);
  const extra = new Map(delivered.map((v) => [v.id, v]));
  const byVin = new Map<string, BookCar>();
  book.forEach((c) => {
    const k = String(c.vin || "").trim().toUpperCase();
    if (k && !byVin.has(k)) byVin.set(k, c);
  });
  const lines = register.map((r) => {
    const car = byVin.get(String(r.vin || "").trim().toUpperCase()) || null;
    const x = car ? extra.get(car.id) : null;
    const bookDelivered = x ? iso(x.delivered_at) : null;
    const dealerPaid = x ? iso(x.dealer_paid_at) : null;
    const sold = iso(r.sold_date);
    const pickup = iso(r.pickup_date);
    const marked = !!r.marked_delivered;
    // days standing runs to the book's as-of date for anything not ticked; a typed date on an unticked row is a booking
    const end = marked ? pickup || bookDelivered || today : today;
    return {
      id: r.id as string,
      vin: r.vin as string,
      vehicle: [r.year, r.make, r.model].filter(Boolean).join(" ") || null,
      sold_date: sold,
      state: r.state || null,
      seller: r.seller || null,
      marked_delivered: marked,
      pickup_date: pickup,
      pickup_text: r.pickup_text || null,
      note: r.note || null,
      before_this_book: /OLD SD/i.test(String(r.note || "")),
      car_id: car?.id || null,
      stock_number: car?.stock_number || null,
      sold_to: car?.sold_to || null,
      sale_price: car?.sale_price ?? null,
      channel: car?.channel || null,
      gross: showGross ? car?.gross ?? null : null,
      book_delivered_at: bookDelivered,
      dealer_paid_at: dealerPaid,
      days_standing: sold ? daysBetween(sold, end) : null,
      still_standing: !marked && !bookDelivered,
      closed_by_book: !!bookDelivered && !marked,
      ticked_no_delivery: marked && !!car && !bookDelivered,
    };
  });
  type Line = (typeof lines)[number];
  const carIds = (xs: Line[]) => xs.map((l) => l.car_id).filter((x): x is string => !!x);
  const matched = lines.filter((l) => l.car_id);
  const open = lines.filter((l) => l.still_standing);
  const paidOpen = open.filter((l) => l.car_id && l.dealer_paid_at);
  const closedByBook = lines.filter((l) => l.closed_by_book);
  const tickNoDelv = lines.filter((l) => l.ticked_no_delivery);
  const onRegister = new Set(matched.map((l) => l.car_id));
  const tagged = book.filter((c) => isDriveway(cfg, c.channel));
  const taggedNotOnList = tagged.filter((c) => !onRegister.has(c.id));
  const orphans = lines.filter((l) => !l.car_id && !l.before_this_book);
  const beforeBook = lines.filter((l) => !l.car_id && l.before_this_book);
  const notTagged = matched.filter((l) => !isDriveway(cfg, l.channel));
  const dateGap = matched.filter((l) => l.pickup_date && l.book_delivered_at && l.pickup_date !== l.book_delivered_at);

  // who sells driveway, and how fast they move (median days from sale to pickup or the book's delivery)
  const bySeller = new Map<string, Line[]>();
  lines.forEach((l) => {
    const k = l.seller || "(blank)";
    bySeller.set(k, [...(bySeller.get(k) || []), l]);
  });
  const sellers = Array.from(bySeller.entries())
    .map(([name, l]) => {
      const days = l
        .map((x) => {
          const end = x.pickup_date || x.book_delivered_at;
          const d = x.sold_date && end ? daysBetween(x.sold_date, end) : null;
          return d !== null && d >= 0 ? d : null;
        })
        .filter((d): d is number => d !== null)
        .sort((a, b) => a - b);
      const median = days.length ? (days.length % 2 ? days[(days.length - 1) / 2] : Math.round((days[days.length / 2 - 1] + days[days.length / 2]) / 2)) : null;
      return { name, deals: l.length, stillStanding: l.filter((x) => x.still_standing).length, medianDaysToPickup: median, gross: showGross ? r2(sum(l, (x) => x.gross || 0)) : null, ids: carIds(l) };
    })
    .sort((a, b) => b.deals - a.deals || a.name.localeCompare(b.name));

  return {
    today,
    showGross,
    tiles: {
      onRegister: { lines: lines.length, matched: matched.length, ids: carIds(matched) },
      stillStanding: { lines: open.length, ids: carIds(open) },
      goneNotTicked: { lines: closedByBook.length, ids: carIds(closedByBook) },
      paidStillHere: { lines: paidOpen.length, collected: r2(sum(paidOpen, (l) => l.sale_price || 0)), ids: carIds(paidOpen) },
      taggedInBook: { cars: tagged.length, ids: tagged.map((c) => c.id) },
      tickedNoDelivery: { lines: tickNoDelv.length, amount: r2(sum(tickNoDelv, (l) => l.sale_price || 0)), ids: carIds(tickNoDelv) },
    },
    checks: {
      taggedNotOnRegister: { count: taggedNotOnList.length, ids: taggedNotOnList.map((c) => c.id) },
      notInBook: orphans.map((l) => ({ vin: l.vin, vehicle: l.vehicle })),
      beforeThisBook: beforeBook.length,
      notTagged: { count: notTagged.length, ids: carIds(notTagged) },
      dateGap: { count: dateGap.length, ids: carIds(dateGap) },
    },
    notPickedUp: open,
    goneNotTicked: closedByBook,
    tickedNoDelivery: tickNoDelv,
    sellers,
    register: lines,
  };
}

// ---------------------------------------------------------------- money on Titles (titles-dealers-reps package, 2026-12-04)
// Someone who can open Titles but cannot see a car's money ("See a car's money", vehicles.money) gets the cars, stages,
// dates and counts with every money figure blanked (null), unless Settings > Book Rules "Title staff see money on
// Titles" is on. Blanked here on the server, so the figures never reach the browser.
export async function titleMoneyShown(hasCarMoney: boolean): Promise<boolean> {
  return hasCarMoney || !!(await getSetting("titleRoleSeesMoney"));
}

type Nullable<T, K extends keyof T> = Omit<T, K> & { [P in K]: T[P] | null };

export function titleCarNoMoney<C extends { at_stake: number; cost: number }>(c: C): Nullable<C, "at_stake" | "cost"> {
  return { ...c, at_stake: null, cost: null };
}

export function titleBookNoMoney(b: Awaited<ReturnType<typeof buildTitleBook>>) {
  const stage = <R extends { moneyWaiting: number }>(r: R) => ({ ...r, moneyWaiting: null });
  return {
    ...b,
    showMoney: false,
    tiles: {
      ...b.tiles,
      paidNoTitle: { ...b.tiles.paidNoTitle, atCost: null },
      soldOwed: { ...b.tiles.soldOwed, owed: null },
      unsold: { ...b.tiles.unsold, atCost: null },
    },
    inboundStages: b.inboundStages.map(stage),
    inboundHolders: b.inboundHolders.map(stage),
    atAuction: b.atAuction.map(titleCarNoMoney),
    inPost: b.inPost.map(titleCarNoMoney),
    exposure: b.exposure.map((r) => ({ ...r, money: null })),
    longestSincePaid: b.longestSincePaid.map(titleCarNoMoney),
    certificates: {
      ...b.certificates,
      sheetSaysNoList: b.certificates.sheetSaysNoList.map(titleCarNoMoney),
      owners: b.certificates.owners.map((o) => ({ ...o, value: null })),
    },
  };
}

export function drivewayNoMoney(d: Awaited<ReturnType<typeof buildDrivewayRegister>>) {
  const blank = <L extends { sale_price: number | null; gross: number | null }>(l: L) => ({ ...l, sale_price: null, gross: null });
  return {
    ...d,
    showMoney: false,
    showGross: false,
    tiles: {
      ...d.tiles,
      paidStillHere: { ...d.tiles.paidStillHere, collected: null },
      tickedNoDelivery: { ...d.tiles.tickedNoDelivery, amount: null },
    },
    notPickedUp: d.notPickedUp.map(blank),
    goneNotTicked: d.goneNotTicked.map(blank),
    tickedNoDelivery: d.tickedNoDelivery.map(blank),
    sellers: d.sellers.map((x) => ({ ...x, gross: null })),
    register: d.register.map(blank),
  };
}
