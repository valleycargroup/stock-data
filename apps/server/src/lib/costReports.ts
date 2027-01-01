import type { Knex } from "knex";
import db from "./db";
import { loadBookCars } from "./dashboardPanels";
import { findCars } from "./findCars";
import { bookConfigNow, loadBookConfig, marketFilterLabel, marketLabelSql, marketLabels } from "./bookConfig";
import { getSetting } from "./appSettings";
import { ensureBookExtras } from "./bookExtras";
import { ensureCostPaymentTable } from "./costPayments";

// The Recon and Transport tabs as Darren's face had them (part4d_recon.js / part4e_trans.js, 4 and
// 17 Sept), rebuilt on the book's cost lines (VB-811, 2026-11-10):
//   Recon:     spent / wholesale / retail / cars touched ($ a car), when the vendors were paid (payment
//              runs + lines with no payment date), by month (lines, spent, average line, not paid yet),
//              kinds of work (top 30), vendors (top 30), heaviest cars (top 40, recon + total cost +
//              gross), the line table (date, stock, vehicle, what, vendor, amount, check, invoice, paid).
//   Transport: inbound / outbound / kicked / all (dollars, loads, $ a load), when the haulers were paid,
//              each leg month by month, haulers and lanes (top 30, average load), kicked transport, the
//              line table (leg, date, stock, vehicle, lane, hauler, amount, check, paid).
// A "load" is one transport line, as in Darren's face. Lines come from the sheet uploads and from Fleet
// Command (source_event_id 'fc:...'); the sheet wins per car and kind (lib/fleetCommandCosts.ts).
// The vendor payment run is the sheet's headerless 14th column (kept by lib/ingestCostLines.ts) or
// Fleet Command's paid date. Market is the book's location: Phoenix, Dallas, everything else Other.

export type CostArea = "recon" | "transport";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export interface LineFilters {
  market?: string; // a market (its name or label, any case) | other
  leg?: string; // in | out | kick (transport)
  book?: string; // ws | retail (recon)
  month?: string; // YYYY-MM of the line date
  vendor?: string;
  what?: string; // recon: kind of work; transport: lane
  paid?: string; // yes | no | nodate | blank (no paid date, whatever the sheet)
  paidRun?: string; // YYYY-MM-DD
  source?: string; // sheet | fc | hand
  vehicleId?: string;
  q?: string;
  sort?: string; // a key of SORTS; left out = newest first
  dir?: string; // asc | desc
  // titles-dealers-reps package (2026-12-04): Settings > Book Rules "RETAIL PDI lines with no paid date" (filled in by
  // the exported functions below from the setting; not a query parameter)
  retailNoDateUnpaid?: boolean;
}

// Darren's RETAIL PDI sheet often carries no paid date. Such a line (from the sheet, not Fleet Command, which has its
// own paid flag) shows "paid date not on the sheet" and is not counted as unpaid, unless Settings > Book Rules says so.
const RETAIL_NO_DATE_SQL = `(l.paid_date is null and l.cost_type = 'retail_pdi' and l.source_event_id is null)`;
const unpaidSql = (retailNoDateUnpaid: boolean) => (retailNoDateUnpaid ? "l.paid_date is null" : `(l.paid_date is null and not ${RETAIL_NO_DATE_SQL})`);
async function withDecisions(f: LineFilters): Promise<LineFilters> {
  return { ...f, retailNoDateUnpaid: !!(await getSetting("retailPdiNoPaidDateUnpaid")) };
}

const WORK_SQL = `case when l.source_event_id like 'fc:%' then split_part(l.description, ' · ', 1) else coalesce(nullif(upper(trim(l.description)), ''), '(blank)') end`;
const LANE_SQL = `case when l.source_event_id like 'fc:%' then '(Fleet Command, no lane)' else coalesce(nullif(upper(trim(regexp_replace(coalesce(l.description, ''), '^\\[KICKED\\]\\s*', ''))), ''), '(blank)') end`;
const VENDOR_SQL = `coalesce(nullif(upper(trim(l.vendor)), ''), '(blank)')`;
const LEG_SQL = `case when l.cost_type = 'transport_in' then 'in' when l.cost_type = 'transport_out' then 'out' else 'kick' end`;
// the market a line belongs to: the car's location contains a market's name (Settings > Book setup), else Other.
// Every exported report awaits loadBookConfig() first, so bookConfigNow() is current here.
const marketSql = () => marketLabelSql(bookConfigNow());
const MONTH_SQL = `to_char(l.line_date, 'YYYY-MM')`;

function base(area: CostArea, f: LineFilters): Knex.QueryBuilder {
  const q = db("vehicle_cost_line as l").join("vehicle as v", "v.id", "l.vehicle_id");
  if (area === "recon") q.whereIn("l.cost_type", ["pdi", "retail_pdi"]);
  else q.where((w) => w.whereIn("l.cost_type", ["transport_in", "transport_out"]).orWhere((k) => k.where("l.cost_type", "other").where("l.description", "like", "[KICKED]%")));

  const market = (f.market || "").toLowerCase();
  const marketLabel = marketFilterLabel(bookConfigNow(), market);
  if (marketLabel) q.whereRaw(`${marketSql()} = ?`, [marketLabel]);
  if (area === "transport" && ["in", "out", "kick"].includes(f.leg || "")) q.whereRaw(`${LEG_SQL} = ?`, [f.leg as string]);
  if (area === "recon" && f.book === "ws") q.where("l.cost_type", "pdi");
  if (area === "recon" && f.book === "retail") q.where("l.cost_type", "retail_pdi");
  if (f.month && /^\d{4}-\d{2}$/.test(f.month)) q.whereRaw(`${MONTH_SQL} = ?`, [f.month]);
  if (f.vendor) q.whereRaw(`${VENDOR_SQL} = ?`, [f.vendor]);
  if (f.what) q.whereRaw(`${area === "recon" ? WORK_SQL : LANE_SQL} = ?`, [f.what]);
  if (f.paid === "yes") q.whereNotNull("l.paid_date");
  if (f.paid === "no") q.whereRaw(unpaidSql(!!f.retailNoDateUnpaid));
  if (f.paid === "blank") q.whereNull("l.paid_date");
  if (f.paid === "nodate") q.whereRaw(RETAIL_NO_DATE_SQL);
  if (f.paidRun && /^\d{4}-\d{2}-\d{2}$/.test(f.paidRun)) q.where("l.paid_date", f.paidRun);
  if (f.source === "fc") q.where("l.source_event_id", "like", "fc:%");
  if (f.source === "sheet") q.whereNull("l.source_event_id");
  if (f.source === "hand") q.where("l.source_event_id", "like", "hand:%");
  if (f.vehicleId) q.where("l.vehicle_id", f.vehicleId);
  if (f.q) {
    const like = `%${f.q.trim()}%`;
    q.where((w) =>
      w.whereILike("v.stock_number", like).orWhereILike("v.vin", like).orWhereILike("l.vendor", like).orWhereILike("l.description", like).orWhereILike("l.check_number", like).orWhereILike("l.invoice_number", like),
    );
  }
  return q;
}

const num = (v: unknown) => Number(v) || 0;
const iso = (d: unknown): string | null => {
  if (!d) return null;
  if (typeof d === "string") return d.slice(0, 10);
  const x = d as Date;
  // date columns come back as local-midnight Dates; read them back the same way
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

// year / make / model where the book can tell (Fleet Command's or the CRM's copy of the car); the
// book itself holds no description of the car
async function vehicleNames(vins: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const list = Array.from(new Set(vins.filter(Boolean)));
  if (!list.length) return out;
  const safe = async (p: Promise<{ vin: string; year: unknown; make: string | null; model: string | null }[]>) => {
    try {
      return await p;
    } catch {
      return [];
    }
  };
  for (let i = 0; i < list.length; i += 1000) {
    const chunk = list.slice(i, i + 1000);
    const [fc, crm] = await Promise.all([
      safe(db("fleet_command_vehicle").whereIn("vin", chunk).select("vin", "year", "make", "model")),
      safe(db("crm_vehicle").whereIn("vin", chunk).select("vin", "year", "make", "model")),
    ]);
    for (const r of [...crm, ...fc]) {
      const name = [r.year, r.make, r.model].filter(Boolean).join(" ").trim();
      if (name) out.set(r.vin, name);
    }
  }
  return out;
}

export interface CostLineRow {
  id: string;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  vehicle: string | null;
  market: string;
  leg: string | null;
  book: string | null;
  date: string | null;
  what: string;
  vendor: string;
  amount: number;
  check_number: string | null;
  invoice_number: string | null;
  paid_date: string | null;
  approved: boolean | null;
  source: "sheet" | "fc" | "hand";
  typed_by: string | null; // who typed its check number / paid date here (lib/costPayments.ts)
  paid_note: "not_on_sheet" | null;
}

// what the Sheet view can sort by; blanks always last
const SORTS: Record<string, (area: CostArea) => string> = {
  date: () => "l.line_date",
  stock: () => "v.stock_number",
  vendor: () => "nullif(upper(trim(l.vendor)), '')",
  what: (area) => (area === "recon" ? WORK_SQL : LANE_SQL),
  amount: () => "l.amount",
  check: () => "nullif(trim(l.check_number), '')",
  invoice: () => "nullif(trim(l.invoice_number), '')",
  paid: () => "l.paid_date",
};
const orderSql = (area: CostArea, f: LineFilters) => {
  const s = f.sort && Object.prototype.hasOwnProperty.call(SORTS, f.sort) ? SORTS[f.sort](area) : null;
  return `${s ? `${s} ${f.dir === "desc" ? "desc" : "asc"} nulls last, ` : ""}l.line_date desc nulls last, v.stock_number, l.id`;
};

// every vendor / hauler on the filtered lines, A to Z (the Sheet view's vendor filter)
export async function costVendors(area: CostArea, f0: LineFilters): Promise<{ vendor: string; lines: number }[]> {
  await loadBookConfig();
  const f = await withDecisions({ ...f0, vendor: undefined });
  return base(area, f).select(db.raw(`${VENDOR_SQL} as vendor`), db.raw("count(*)::int as lines")).groupByRaw(VENDOR_SQL).orderByRaw(VENDOR_SQL);
}

export async function costLines(area: CostArea, f0: LineFilters, limit: number, offset: number) {
  await loadBookConfig();
  await ensureCostPaymentTable();
  const f = await withDecisions(f0);
  const [agg] = await base(area, f).select(db.raw("count(*)::int as lines"), db.raw("coalesce(sum(l.amount), 0)::float as amount"), db.raw("count(distinct l.vehicle_id)::int as cars"));
  const rows: Row[] = await base(area, f)
    .select(
      "l.id",
      "l.vehicle_id",
      "v.vin",
      "v.stock_number",
      "l.cost_type",
      "l.line_date",
      "l.amount",
      "l.check_number",
      "l.invoice_number",
      "l.paid_date",
      "l.approved",
      "l.source_event_id",
      "l.payment_typed_by",
      db.raw(`${marketSql()} as market`),
      db.raw(`${VENDOR_SQL} as vendor_key`),
      db.raw(`${area === "recon" ? WORK_SQL : LANE_SQL} as what`),
      db.raw(`${LEG_SQL} as leg`),
    )
    .orderByRaw(orderSql(area, f))
    .limit(limit)
    .offset(offset);
  const names = await vehicleNames(rows.map((r) => r.vin));
  const lines: CostLineRow[] = rows.map((r) => ({
    id: r.id,
    vehicle_id: r.vehicle_id,
    vin: r.vin,
    stock_number: r.stock_number,
    vehicle: names.get(r.vin) || null,
    market: r.market,
    leg: area === "transport" ? r.leg : null,
    book: area === "recon" ? (r.cost_type === "retail_pdi" ? "retail" : "ws") : null,
    date: iso(r.line_date),
    what: r.what,
    vendor: r.vendor_key,
    amount: num(r.amount),
    check_number: r.check_number,
    invoice_number: r.invoice_number,
    paid_date: iso(r.paid_date),
    approved: r.approved,
    source: String(r.source_event_id || "").startsWith("fc:") ? "fc" : r.source_event_id ? "hand" : "sheet",
    typed_by: r.payment_typed_by ?? null,
    // a RETAIL PDI sheet line with no paid date: "paid date not on the sheet", not "not paid" (Settings > Book Rules)
    paid_note: !r.paid_date && r.cost_type === "retail_pdi" && !r.source_event_id && !f.retailNoDateUnpaid ? "not_on_sheet" : null,
  }));
  return { total: { lines: agg.lines, amount: agg.amount, cars: agg.cars }, lines };
}

// Darren's payRunTable: the latest 16 vendor payment runs, plus the lines with no payment date
async function payRuns(area: CostArea, f: LineFilters) {
  const runs: Row[] = await base(area, f)
    .whereNotNull("l.paid_date")
    .select("l.paid_date")
    .select(db.raw("count(*)::int as lines"), db.raw("sum(l.amount)::float as amount"))
    .groupBy("l.paid_date")
    .orderBy("l.paid_date", "desc")
    .limit(16);
  const [open] = await base(area, f).whereRaw(unpaidSql(!!f.retailNoDateUnpaid)).select(db.raw("count(*)::int as lines"), db.raw("coalesce(sum(l.amount), 0)::float as amount"));
  const [paid] = await base(area, f).whereNotNull("l.paid_date").select(db.raw("count(*)::int as lines"));
  // RETAIL PDI lines whose paid date is not on the sheet (not counted as unpaid while the decision says so)
  const [noDate] = f.retailNoDateUnpaid
    ? [{ lines: 0, amount: 0 }]
    : await base(area, f).whereRaw(RETAIL_NO_DATE_SQL).select(db.raw("count(*)::int as lines"), db.raw("coalesce(sum(l.amount), 0)::float as amount"));
  return {
    runs: runs.map((r) => ({ date: iso(r.paid_date) as string, lines: r.lines, amount: r.amount })),
    unpaid: { lines: open.lines, amount: open.amount },
    paidLines: paid.lines,
    noPaidDateOnSheet: { lines: noDate.lines, amount: noDate.amount },
  };
}

// top N groups by spend, with the count of all groups (Darren's reconGroup / grp)
async function groups(area: CostArea, f: LineFilters, keySql: string, cap: number) {
  const rows: Row[] = await base(area, f)
    .select(
      db.raw(`${keySql} as key`),
      db.raw("count(*)::int as lines"),
      db.raw("sum(l.amount)::float as amount"),
      // paid = has a paid date; not paid = counted as unpaid (a RETAIL PDI sheet line with no date is neither)
      db.raw("coalesce(sum(l.amount) filter (where l.paid_date is not null), 0)::float as paid"),
      db.raw(`coalesce(sum(l.amount) filter (where ${unpaidSql(!!f.retailNoDateUnpaid)}), 0)::float as unpaid`),
    )
    .groupByRaw(keySql)
    .orderByRaw("sum(l.amount) desc");
  return {
    count: rows.length,
    rows: rows
      .slice(0, cap)
      .map((r) => ({ key: String(r.key), lines: r.lines, amount: r.amount, average: r.lines ? r.amount / r.lines : 0, paid: r.paid, unpaid: r.unpaid })),
  };
}

// the last 14 months that have lines (Darren's slice(-14))
async function lastMonths(area: CostArea, f: LineFilters): Promise<string[]> {
  const rows: Row[] = await base(area, f).whereNotNull("l.line_date").distinct(db.raw(`${MONTH_SQL} as month`)).orderBy("month", "desc").limit(14);
  return rows.map((r) => r.month as string).reverse();
}

export async function reconReport(f0: LineFilters) {
  await loadBookConfig();
  const f = await withDecisions(f0);
  const books: Row[] = await base("recon", f).select("l.cost_type").select(db.raw("count(*)::int as lines"), db.raw("sum(l.amount)::float as amount")).groupBy("l.cost_type");
  const book = (t: string) => {
    const b = books.find((x) => x.cost_type === t);
    return { lines: b?.lines || 0, amount: b?.amount || 0 };
  };
  const [all] = await base("recon", f).select(db.raw("count(*)::int as lines"), db.raw("coalesce(sum(l.amount), 0)::float as amount"), db.raw("count(distinct l.vehicle_id)::int as cars"));
  const [sources] = await base("recon", f).select(db.raw("count(*) filter (where l.source_event_id like 'fc:%')::int as fc"), db.raw("count(*) filter (where l.source_event_id is null)::int as sheet"));

  const months = await lastMonths("recon", f);
  const monthRows: Row[] = months.length
    ? await base("recon", f)
        .whereRaw(`${MONTH_SQL} = any(?)`, [months])
        .select(
          db.raw(`${MONTH_SQL} as month`),
          db.raw("count(*)::int as lines"),
          db.raw("sum(l.amount)::float as amount"),
          db.raw(`coalesce(sum(l.amount) filter (where ${unpaidSql(!!f.retailNoDateUnpaid)}), 0)::float as unpaid`),
        )
        .groupByRaw(MONTH_SQL)
    : [];
  const monthly = months.map((m) => {
    const r = monthRows.find((x) => x.month === m) || { lines: 0, amount: 0, unpaid: 0 };
    return { month: m, lines: r.lines, amount: r.amount, average: r.lines ? r.amount / r.lines : 0, unpaid: r.unpaid };
  });

  // heaviest cars: top 40 by recon, with the car's total cost and gross (dashboardPanels' rules)
  const heavyRows = await base("recon", f)
    .select("l.vehicle_id", "v.vin", "v.stock_number", db.raw(`${marketSql()} as market`), db.raw("count(*)::int as lines"), db.raw("sum(l.amount)::float as amount"))
    .groupBy("l.vehicle_id", "v.vin", "v.stock_number", "v.location")
    .orderByRaw("sum(l.amount) desc")
    .limit(40);
  const bookCars = new Map((await loadBookCars()).map((c) => [c.id, c]));
  const names = await vehicleNames(heavyRows.map((r) => r.vin));
  const heaviest = heavyRows.map((r) => {
    const c = bookCars.get(r.vehicle_id);
    return {
      vehicle_id: r.vehicle_id,
      vin: r.vin,
      stock_number: r.stock_number,
      vehicle: names.get(r.vin) || null,
      market: r.market,
      lines: r.lines,
      recon: r.amount,
      total_cost: c ? c.cost : null,
      gross: c ? c.gross : null,
      sold: !!c && c.gross !== null,
    };
  });

  return {
    spent: { lines: all.lines, amount: all.amount },
    wholesale: book("pdi"),
    retail: book("retail_pdi"),
    carsTouched: { cars: all.cars, perCar: all.cars ? all.amount / all.cars : 0 },
    sources: { sheet: sources.sheet, fleetCommand: sources.fc },
    pay: await payRuns("recon", f),
    monthly,
    work: await groups("recon", f, WORK_SQL, 30),
    vendors: await groups("recon", f, VENDOR_SQL, 30),
    heaviest,
  };
}

export async function transportReport(f0: LineFilters) {
  await loadBookConfig();
  const f = await withDecisions(f0);
  const legRows: Row[] = await base("transport", f)
    .select(db.raw(`${LEG_SQL} as leg`), db.raw(`${marketSql()} as market`), db.raw("count(*)::int as loads"), db.raw("sum(l.amount)::float as amount"))
    .groupByRaw(`${LEG_SQL}, ${marketSql()}`);
  const leg = (key: string | null) => {
    const rows = legRows.filter((r) => key === null || r.leg === key);
    const loads = rows.reduce((s, r) => s + r.loads, 0);
    const amount = rows.reduce((s, r) => s + r.amount, 0);
    const byMarket = marketLabels(bookConfigNow())
      .map((m) => {
        const mr = rows.filter((r) => r.market === m);
        return { market: m, loads: mr.reduce((s, r) => s + r.loads, 0), amount: mr.reduce((s, r) => s + r.amount, 0) };
      })
      .filter((m) => m.loads);
    return { loads, amount, perLoad: loads ? amount / loads : 0, byMarket };
  };
  const [sources] = await base("transport", f).select(db.raw("count(*) filter (where l.source_event_id like 'fc:%')::int as fc"), db.raw("count(*) filter (where l.source_event_id is null)::int as sheet"));

  const months = await lastMonths("transport", f);
  const monthRows: Row[] = months.length
    ? await base("transport", f)
        .whereRaw(`${MONTH_SQL} = any(?)`, [months])
        .select(db.raw(`${MONTH_SQL} as month`), db.raw(`${LEG_SQL} as leg`), db.raw("count(*)::int as loads"), db.raw("sum(l.amount)::float as amount"))
        .groupByRaw(`${MONTH_SQL}, ${LEG_SQL}`)
    : [];
  const monthly = months.map((m) => {
    const rs = monthRows.filter((r) => r.month === m);
    const by = (k: string) => rs.filter((r) => r.leg === k).reduce((s, r) => s + r.amount, 0);
    return { month: m, in: by("in"), out: by("out"), kick: by("kick"), all: rs.reduce((s, r) => s + r.amount, 0), loads: rs.reduce((s, r) => s + r.loads, 0) };
  });

  return {
    legs: { in: leg("in"), out: leg("out"), kick: leg("kick"), all: leg(null) },
    sources: { sheet: sources.sheet, fleetCommand: sources.fc },
    pay: await payRuns("transport", f),
    monthly,
    haulers: await groups("transport", f, VENDOR_SQL, 30),
    lanes: await groups("transport", f, LANE_SQL, 30),
  };
}

// the cars behind "Cars touched": every car with a recon line, heaviest first
export async function reconCars(f0: LineFilters, q = "") {
  await loadBookConfig();
  const f = await withDecisions(f0);
  const rows: Row[] = await base("recon", f).select("l.vehicle_id").select(db.raw("sum(l.amount)::float as recon")).groupBy("l.vehicle_id").orderByRaw("sum(l.amount) desc");
  const bookCars = new Map((await loadBookCars()).map((c) => [c.id, c]));
  const all = rows.map((r) => ({ ...bookCars.get(r.vehicle_id)!, recon: r.recon })).filter((c) => c.id);
  const cars = findCars(all, q, (c) => [c.vin, c.stock_number, c.sold_to]);
  return { total: cars.length, cars: cars.slice(0, 1000) };
}

export function filtersFrom(query: Record<string, unknown>): LineFilters {
  const s = (k: string) => (typeof query[k] === "string" && (query[k] as string).trim() ? (query[k] as string).trim() : undefined);
  return {
    market: s("market"),
    leg: s("leg"),
    book: s("book"),
    month: s("month"),
    vendor: s("vendor"),
    what: s("what"),
    paid: s("paid"),
    paidRun: s("paidRun"),
    source: s("source"),
    vehicleId: /^[0-9a-f-]{36}$/i.test(s("vehicleId") || "") ? s("vehicleId") : undefined,
    q: s("q"),
    sort: s("sort"),
    dir: s("dir"),
  };
}

// titles-dealers-reps package (2026-12-04): the lines of the last upload of each sheet whose stock number or VIN
// matches no car in the book (kept by lib/ingestCostLines.ts). They are in no total until the car is in the book and
// the sheet is uploaded again. q finds a stock #, VIN, vendor or invoice.
export const UNMATCHED_FEEDS: Record<CostArea, string[]> = { recon: ["pdi", "retail_pdi"], transport: ["transport_in", "transport_out", "kicked_trans"] };

export async function unmatchedLines(area: CostArea, feed: string | undefined, q: string) {
  await ensureBookExtras();
  const feeds = feed && UNMATCHED_FEEDS[area].includes(feed) ? [feed] : UNMATCHED_FEEDS[area];
  const query = db("cost_line_unmatched").whereIn("feed", feeds);
  if (q) query.where((w) => w.whereILike("stock_number", `%${q}%`).orWhereILike("vin", `%${q}%`).orWhereILike("vendor", `%${q}%`).orWhereILike("invoice_number", `%${q}%`));
  const [total] = await query
    .clone()
    .select(db.raw("count(*)::int as lines"), db.raw("coalesce(sum(amount),0)::float as amount"), db.raw("count(distinct coalesce(stock_number, vin))::int as stocks"));
  const lines = await query
    .orderBy("stock_number")
    .orderByRaw("line_date desc nulls last")
    .limit(500)
    .select("id", "feed", "stock_number", "vin", db.raw("to_char(line_date, 'YYYY-MM-DD') as line_date"), "vendor", "invoice_number", "description", db.raw("amount::float as amount"), "check_number", "why", "uploaded_at");
  return { total, lines };
}
