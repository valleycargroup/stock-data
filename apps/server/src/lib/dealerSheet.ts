import db from "./db";
import { loadDealerCars, type DealerCar } from "./dealerStatements";
import { sortRows, type SheetFilters } from "./payroll/commissionSheet";

// Dealers > Sheet view: every car sold, with the day the dealer paid us. The date is set through lib/carDates.ts.

export interface DealerSheetRow {
  id: string;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  vehicle: string | null;
  dealer: string | null;
  sale_date: string | null;
  amount: number; // the sale price
  delivered_at: string | null;
  days: number | null; // days owed
  title_gone: boolean;
  paid_date: string | null;
  typed_by: string | null;
}

async function rows(): Promise<DealerSheetRow[]> {
  const { cars } = await loadDealerCars();
  const sold = cars.filter((c: DealerCar) => c.sale_date);
  const extra: { id: string; year: string | null; make: string | null; model: string | null; paid: string | null; set_by: string | null; source: string | null }[] = await db("vehicle as v")
    .leftJoin("vehicle_field_source as s", (j) => j.on("s.vehicle_id", "v.id").andOnVal("s.field", "dealer_paid_at"))
    .whereNotNull("v.sale_date")
    .select("v.id", "v.year", "v.make", "v.model", "s.set_by", "s.source", db.raw("to_char(v.dealer_paid_at, 'YYYY-MM-DD') as paid"));
  const by = new Map(extra.map((e) => [e.id, e]));
  return sold.map((c) => {
    const e = by.get(c.id);
    return {
      id: c.id, vehicle_id: c.id, vin: c.vin, stock_number: c.stock_number, vehicle: [e?.year, e?.make, e?.model].filter(Boolean).join(" ") || null,
      dealer: c.sold_to, sale_date: c.sale_date, amount: c.sale_price ?? 0, delivered_at: c.delivered_at, days: c.days, title_gone: c.title_gone,
      paid_date: e?.paid ?? null, typed_by: e?.paid && (e.source === "hand" || e.source === "override") ? e.set_by : null,
    };
  });
}

const SORTS: Record<string, (r: DealerSheetRow) => string | number | null> = {
  stock: (r) => r.stock_number || r.vin,
  dealer: (r) => r.dealer,
  sold: (r) => r.sale_date,
  amount: (r) => r.amount,
  delivered: (r) => r.delivered_at,
  days: (r) => r.days,
  title: (r) => (r.title_gone ? "gone" : null),
  paid: (r) => r.paid_date,
};

export async function dealerSheet(f: SheetFilters & { dealer?: string }, limit: number, offset: number) {
  const all = await rows();
  const dealers = new Map<string, number>();
  for (const r of all) if (r.dealer) dealers.set(r.dealer, (dealers.get(r.dealer) ?? 0) + 1);
  const q = (f.q ?? "").trim().toUpperCase();
  const list = all.filter(
    (r) =>
      (!f.dealer || r.dealer === f.dealer) &&
      (!f.month || (r.sale_date ?? "").startsWith(f.month)) &&
      (!f.paid || (f.paid === "yes" ? !!r.paid_date : !r.paid_date && (f.paid !== "over30" || (r.days ?? 0) > 30))) &&
      (!q || [r.stock_number, r.vin, r.dealer, r.vehicle].some((v) => (v ?? "").toUpperCase().includes(q))),
  );
  const chosen = f.sort && Object.keys(SORTS).includes(f.sort) ? f.sort : null;
  const sorted = sortRows(list, SORTS[chosen ?? "sold"], chosen ? (f.dir === "desc" ? -1 : 1) : -1);
  return {
    total: { lines: list.length, amount: list.reduce((a, r) => a + Math.round(r.amount * 100), 0) / 100 },
    lines: sorted.slice(offset, offset + limit),
    choices: [...dealers].map(([value, lines]) => ({ value, lines })).sort((a, b) => a.value.localeCompare(b.value)),
  };
}

export async function dealerSheetRows(ids: string[]): Promise<DealerSheetRow[]> {
  const wanted = new Set(ids);
  return (await rows()).filter((r) => wanted.has(r.id));
}
