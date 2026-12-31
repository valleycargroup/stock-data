import { nameMerger } from "./dealerNameMerge";
import { parseSheet } from "./csvSheet";
import type { ReportLine } from "./importReport";
import db from "./db";
import { businessToday } from "./businessDay";
import { loadBookCars } from "./dashboardPanels";
import {
  dealerGroupKey,
  dealerIdFromKey,
  dealerLinks,
  foldDealerName,
  type DealerInfo,
  type DealerSource,
} from "./dealerBook";

// The Dealers tab, rebuilt from Darren's 17 Sept face (source/part4b_dealer.js; unchanged in his 30 Sept
// face). Rules, as he wrote them:
//   owed          = sold and the dealer has not paid (no sale paid date). Same set as the Dashboard.
//   days owed     = days from the sale date to the book's as-of date (see bookAsOf).
//   over 30 days  = owed more than 30 days.
//   fully exposed = owed, the car delivered and the title gone. Darren tested the sheet's DATE TITLE SENT;
//                   the book doesn't hold that date, so "title gone" is the book's own test, the same one
//                   the Dashboard uses: a title shipped date, or title status Clear.
//   bought        = every car the dealer was sold, all time; a dealer is "in the book" if it was ever sold one.
// Dealer names are grouped trimmed and upper-cased, as Darren's sheet reader did.
//
// Michelle's chase notes come from the CHECK_STATUS sheet. Only the CHECK STATUS column is taken (Darren,
// 9 Sept: every other column on that sheet copies the main sheet), joined to the car by VIN. Each upload
// replaces the previous one.

export const dealerKey = (name: unknown): string => String(name ?? "").trim().toUpperCase();

const iso = (d: unknown): string | null => {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(String(d));
  return Number.isNaN(x.getTime()) ? null : x.toISOString().slice(0, 10);
};

let chaseEnsured = false;
export async function ensureDealerChaseNotes() {
  if (chaseEnsured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS dealer_chase_note (
      vin text PRIMARY KEY,
      note text NOT NULL,
      sold_to text,
      uploaded_at timestamptz NOT NULL DEFAULT now(),
      uploaded_by text
    );
  `);
  chaseEnsured = true;
}

export interface CheckStatusImportResult {
  rawRows: number;
  notes: number;
  inBook: number;
  onOwedCars: number;
  replaced: number;
  // what the upload did not take, and why (lib/importReport.ts)
  report: ReportLine[];
}

export async function ingestCheckStatusCsv(csvText: string, uploadedBy: string): Promise<CheckStatusImportResult> {
  await ensureDealerChaseNotes();
  const rows: Record<string, string>[] = parseSheet(csvText, { columns: true, shortRows: "blank" });
  if (rows.length && !Object.keys(rows[0]).some((k) => k.trim().toUpperCase() === "CHECK STATUS")) {
    throw new Error("This file has no CHECK STATUS column. Is it the CHECK_STATUS sheet?");
  }
  const col = (r: Record<string, string>, name: string) => {
    const k = Object.keys(r).find((x) => x.trim().toUpperCase() === name);
    return k ? String(r[k] ?? "").trim() : "";
  };
  // Last line wins for a VIN keyed twice, as in Darren's reader.
  const report: ReportLine[] = [];
  const byVin = new Map<string, { vin: string; note: string; sold_to: string | null }>();
  const rowOf = new Map<string, number>();
  for (const [i, r] of rows.entries()) {
    const rowNumber = i + 2; // the header is row 1
    const note = col(r, "CHECK STATUS");
    const vin = col(r, "VIN").toUpperCase();
    if (!note || !vin) {
      if (Object.values(r).some((v) => String(v ?? "").trim())) {
        report.push({
          kind: "skipped",
          rowNumber,
          vin: vin || null,
          stock: null,
          column: vin ? "CHECK STATUS" : "VIN",
          sheetValue: null,
          bookValue: null,
          reason: vin ? "No CHECK STATUS note on the row, so there was nothing to keep." : "No VIN: a check status note is kept by VIN.",
        });
      }
      continue;
    }
    const earlier = rowOf.get(vin);
    if (earlier !== undefined) {
      report.push({ kind: "skipped", rowNumber: earlier, vin, stock: null, column: "CHECK STATUS", sheetValue: byVin.get(vin)?.note ?? null, bookValue: null, reason: `The VIN is on the sheet more than once; the last row (${rowNumber}) was used.` });
    }
    rowOf.set(vin, rowNumber);
    byVin.set(vin, { vin, note, sold_to: col(r, "SOLD TO") || null });
  }
  const notes = Array.from(byVin.values()).map((n) => ({ ...n, uploaded_by: uploadedBy }));

  let replaced = 0;
  await db.transaction(async (trx) => {
    replaced = Number((await trx("dealer_chase_note").del()) || 0);
    for (let i = 0; i < notes.length; i += 500) await trx("dealer_chase_note").insert(notes.slice(i, i + 500));
  });

  const vins = notes.map((n) => n.vin);
  const inBook = vins.length
    ? await db("vehicle")
        .whereRaw("upper(trim(vin)) = any(?)", [vins])
        .select("sale_date", "sale_price", "dealer_paid_at", db.raw("upper(trim(vin)) as uvin"))
    : [];
  const found = new Set(inBook.map((v: { uvin: string }) => v.uvin));
  for (const n of notes) {
    if (found.has(n.vin)) continue;
    report.push({ kind: "unmatched", rowNumber: rowOf.get(n.vin) ?? null, vin: n.vin, stock: null, column: "VIN", sheetValue: n.vin, bookValue: null, reason: "No car in the book with this VIN. The note is kept but shows on no dealer's cars; check the VIN." });
  }
  return {
    rawRows: rows.length,
    notes: notes.length,
    inBook: inBook.length,
    onOwedCars: inBook.filter((v) => v.sale_date && v.sale_price !== null && !v.dealer_paid_at).length,
    replaced,
    report,
  };
}

async function chaseNotes(): Promise<{ byVin: Map<string, string>; uploadedAt: string | null; uploadedBy: string | null; count: number }> {
  await ensureDealerChaseNotes();
  const rows = await db("dealer_chase_note").select("vin", "note", "uploaded_at", "uploaded_by");
  let latest: { at: Date; by: string | null } | null = null;
  for (const r of rows) {
    const at = new Date(r.uploaded_at);
    if (!latest || at > latest.at) latest = { at, by: r.uploaded_by };
  }
  return {
    byVin: new Map(rows.map((r) => [String(r.vin).toUpperCase(), String(r.note)])),
    uploadedAt: latest ? latest.at.toISOString() : null,
    uploadedBy: latest?.by ?? null,
    count: rows.length,
  };
}

export interface DealerCar {
  id: string;
  vin: string;
  stock_number: string | null;
  location: string;
  sale_date: string | null;
  sale_price: number | null;
  gross: number | null;
  owed: boolean;
  days: number | null;
  delivered_at: string | null;
  title_status: string | null;
  title_shipped_at: string | null;
  title_in_house: boolean;
  title_gone: boolean;
  exposed: boolean;
  chase_note: string | null;
  sold_to: string | null; // the spelling counted (lib/dealerNameMerge.ts)
  sold_to_written?: string | null; // as the sheet / app wrote it
}

// Darren's as-of date: the newest date in the book (sale, sale paid, purchase, delivered), never later than
// today, so a book that hasn't been updated for a while doesn't age every car by the days since
// ("ageing is stable however long after the export the page is opened"). With the live feeds running this
// is today or yesterday.
export async function bookAsOf(): Promise<string> {
  const r = await db("vehicle")
    .max({ sale: "sale_date", paid: "dealer_paid_at", bought: "purchase_date", delivered: "delivered_at" })
    .first();
  const today = businessToday();
  const newest = [r?.sale, r?.paid, r?.bought, r?.delivered]
    .map(iso)
    .filter((d): d is string => !!d && d <= today)
    .sort()
    .pop();
  return newest || today;
}

export async function loadDealerCars(): Promise<{ asOf: string; cars: DealerCar[] }> {
  const [book, extra, chase, asOf] = await Promise.all([
    loadBookCars(),
    db("vehicle").select("id", "delivered_at", "title_status", "title_shipped_at", "title_sent_at"),
    chaseNotes(),
    bookAsOf(),
  ]);
  const asOfMs = Date.parse(asOf);
  const extraBy = new Map(extra.map((e) => [e.id, e]));
  // titles-dealers-reps package (2026-12-04): spellings that differ only by spaces / punctuation / capitals are
  // counted under the most used one (Settings > Book Rules; lib/dealerNameMerge.ts). The stored SOLD TO is unchanged.
  const merger = await nameMerger(book.map((c) => c.sold_to));
  const cars = book.map((c) => {
    const e = extraBy.get(c.id) || {};
    // Darren: the title is gone when it was sent to the dealer (DATE TITLE SENT), not when it was shipped to us
    const titleGone = !!e.title_sent_at;
    return {
      id: c.id,
      vin: c.vin,
      stock_number: c.stock_number,
      location: c.location,
      sale_date: c.sale_date,
      sale_price: c.sale_price,
      gross: c.gross,
      owed: c.owed,
      days: c.owed && c.sale_date ? Math.max(0, Math.round((asOfMs - Date.parse(c.sale_date)) / 86400000)) : null,
      delivered_at: iso(e.delivered_at),
      title_status: e.title_status ?? null,
      title_shipped_at: iso(e.title_shipped_at),
      title_in_house: e.title_status === "In House",
      title_gone: titleGone,
      exposed: c.exposed,
      chase_note: chase.byVin.get(String(c.vin).trim().toUpperCase()) ?? null,
      sold_to: merger.on && c.sold_to ? merger.canonical(c.sold_to) || c.sold_to : c.sold_to,
      sold_to_written: c.sold_to,
    };
  });
  return { asOf, cars };
}

const sum = (cars: DealerCar[]) => cars.reduce((s, c) => s + (c.sale_price || 0), 0);
const over30 = (c: DealerCar) => c.owed && (c.days ?? 0) > 30;

interface DealerRow {
  dealer: string;
  bought: number;
  revenue: number;
  gross: number;
  owedN: number;
  owedAmt: number;
  o30N: number;
  o30Amt: number;
  expN: number;
  expAmt: number;
  oldest: number;
  notes: number;
  // Only on a dealer from the dealer table (lib/dealerBook.ts). A group by SOLD TO name has none of
  // these, so with no dealers pulled the answer is exactly what it was before the table existed.
  key?: string; // "dealer:<id>", what the dealer's page is opened by
  dealerId?: string;
  source?: DealerSource;
  aka?: string[]; // the sheet's SOLD TO names on this dealer's cars
}

type Links = Awaited<ReturnType<typeof dealerLinks>>;

// The sheet names under a dealer, other than its own name
function akaNames(info: DealerInfo, cars: DealerCar[]): string[] {
  const own = foldDealerName(info.name);
  const names = new Set<string>();
  for (const c of cars) {
    const k = dealerKey(c.sold_to);
    if (k && foldDealerName(k) !== own) names.add(k);
  }
  return Array.from(names).sort();
}

function linkedRow(info: DealerInfo, cars: DealerCar[]): DealerRow {
  return { ...dealerRow(info.name, cars), key: dealerGroupKey(info.id), dealerId: info.id, source: info.source, aka: akaNames(info, cars) };
}

function dealerRow(dealer: string, all: DealerCar[]): DealerRow {
  const sold = all.filter((c) => c.sale_date && c.sale_price !== null);
  const owed = all.filter((c) => c.owed);
  const o30 = owed.filter(over30);
  const exp = owed.filter((c) => c.exposed);
  return {
    dealer,
    bought: sold.length,
    revenue: sum(sold),
    gross: sold.reduce((s, c) => s + (c.gross || 0), 0),
    owedN: owed.length,
    owedAmt: sum(owed),
    o30N: o30.length,
    o30Amt: sum(o30),
    expN: exp.length,
    expAmt: sum(exp),
    oldest: owed.reduce((m, c) => Math.max(m, c.days ?? 0), 0),
    notes: owed.filter((c) => c.chase_note).length,
  };
}

// A car with a dealer groups under that dealer; any other car by its SOLD TO name, as Darren's sheet did.
function groupByDealer(cars: DealerCar[], links: Links = null) {
  const m = new Map<string, DealerCar[]>();
  for (const c of cars) {
    const dealerId = links?.byCar.get(c.id);
    const k = dealerId ? dealerGroupKey(dealerId) : dealerKey(c.sold_to);
    if (!k) continue;
    const list = m.get(k) || [];
    list.push(c);
    m.set(k, list);
  }
  return m;
}

export async function dealersSummary() {
  const links = await dealerLinks();
  const [{ asOf, cars }, chase] = await Promise.all([loadDealerCars(), chaseNotes()]);
  const rows = Array.from(groupByDealer(cars, links).entries())
    .map(([k, list]) => {
      const info = links?.dealers.get(dealerIdFromKey(k) || "");
      return info ? linkedRow(info, list) : dealerRow(k, list);
    })
    .sort((a, b) => b.owedAmt - a.owedAmt || b.bought - a.bought);
  const dealerName = (c: DealerCar): string | null => {
    const info = links?.dealers.get(links.byCar.get(c.id) || "");
    return info ? info.name : dealerKey(c.sold_to) || null;
  };
  const owing = rows.filter((r) => r.owedN > 0);

  // Darren's tiles count every owed car (his M.veh owed), dealer on file or not.
  const owed = cars.filter((c) => c.owed);
  const exposed = owed.filter((c) => c.exposed);
  const o30 = owed.filter(over30);
  const oldestCar = owed.reduce<DealerCar | null>((m, c) => (!m || (c.days ?? 0) > (m.days ?? 0) ? c : m), null);
  const owedWithNote = owed.filter((c) => c.chase_note).length;

  return {
    asOf,
    dealersInBook: rows.length,
    owing: { dealers: owing.length, units: owed.length, amount: sum(owed) },
    exposed: { units: exposed.length, amount: sum(exposed) },
    over30: { units: o30.length, amount: sum(o30) },
    oldest: oldestCar
      ? { days: oldestCar.days ?? 0, vin: oldestCar.vin, id: oldestCar.id, dealer: dealerName(oldestCar) }
      : null,
    dealers: rows,
    chase: {
      uploadedAt: chase.uploadedAt,
      uploadedBy: chase.uploadedBy,
      notes: chase.count,
      onOwedCars: owedWithNote,
      owedWithoutNote: owed.length - owedWithNote,
    },
    // kept for anything still reading the old shape
    totalReceivable: sum(owed),
    totalVehicles: owed.length,
    dealerCount: owing.length,
  };
}

// `name` is a SOLD TO name, or "dealer:<id>" for a dealer from the dealer table. A SOLD TO name whose
// cars now all sit under a dealer opens that dealer (an old link still lands somewhere sensible).
export async function dealerDetail(name: string) {
  const key = dealerKey(name);
  const links = await dealerLinks();
  const book = await loadDealerCars();
  const linkedTo = (c: DealerCar) => links?.byCar.get(c.id);
  let dealerId = dealerIdFromKey(name);
  let cars = dealerId ? [] : book.cars.filter((c) => dealerKey(c.sold_to) === key && !linkedTo(c));
  if (!dealerId && !cars.length && links) {
    const counts = new Map<string, number>();
    for (const c of book.cars) {
      const id = linkedTo(c);
      if (id && dealerKey(c.sold_to) === key) counts.set(id, (counts.get(id) || 0) + 1);
    }
    dealerId = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }
  const info = dealerId ? links?.dealers.get(dealerId) ?? null : null;
  if (dealerId) cars = info ? book.cars.filter((c) => linkedTo(c) === dealerId) : [];
  if (!cars.length) return null;
  const row = info ? linkedRow(info, cars) : dealerRow(key, cars);
  const owed = cars.filter((c) => c.owed).sort((a, b) => (b.days ?? 0) - (a.days ?? 0));
  const all = cars.filter((c) => c.sale_date).sort((a, b) => String(b.sale_date).localeCompare(String(a.sale_date)));
  return {
    asOf: book.asOf,
    ...row,
    gpu: row.bought ? row.gross / row.bought : 0,
    owed,
    all,
    // "In the book" counts every car linked to the dealer, as Match dealer names and the reports do (glossary "in
    // the book"); `all` (Every car) is the sold ones. The linked cars with no sale date yet are named so the page can
    // say why the two differ.
    linkedCars: cars.length,
    noSaleDate: cars.filter((c) => !c.sale_date).map((c) => c.stock_number || c.vin),
    // Legacy shape (the old page read `vehicles`)
    vehicles: owed,
    // the dealer's own record (Auction or local), only for a dealer from the dealer table
    ...(info ? { dealerInfo: info } : {}),
  };
}

// The cars behind a tile on the Dealers page: owed | exposed | over30.
export async function dealerCarsBehind(set: string) {
  const { asOf, cars } = await loadDealerCars();
  const owed = cars.filter((c) => c.owed);
  const out = set === "exposed" ? owed.filter((c) => c.exposed) : set === "over30" ? owed.filter(over30) : set === "owed" ? owed : [];
  return { asOf, cars: out.sort((a, b) => (b.days ?? 0) - (a.days ?? 0)) };
}
