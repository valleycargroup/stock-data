import db from "./db";
import { loadBookCars } from "./dashboardPanels";

// The retail back-end and the retail "second leg" on the Dashboard, as Darren's Main had them (17 Sept source
// part3b_main.js, part2_engine.js agg()). Built 2026-12-04 (dashboard-d2d package).
//
// Darren, 9 Sep 2026, on the headline GPU: "looks light." The GROSS column is the WHOLESALE gross; on a car we
// retailed there is a second leg on top, which his sheet keeps in five columns of STOCK_DATA:
//   RETAIL TOTAL (the front end), RETAIL PDI (what the retail recon cost), RETAIL GROSS (= RETAIL TOTAL - RETAIL PDI),
//   DOC (doc fee), RECON FEE (recon fee charged), and TOTAL GROSS = GROSS + RETAIL GROSS + DOC + RECON FEE.
//
//   back-end         = retail gross + doc + recon fee, over the year's sold cars
//   GPU + back-end   = (gross + back-end) / units      -- the whole book, the back-end spread over every car
//                      (gross = the wholesale gross without the retail PDI lines, see dashboardRetail)
//   GPU with both    = (gross + pack + back-end) / units
//   a retail car     = any of the five retail columns carries something
//   the second leg   = per car and in total over the retail cars: wholesale leg (the car's own gross), retail total,
//                      retail PDI, retail gross, doc, recon fee, total gross (both legs)
//
// The book holds those columns from the STOCK_DATA upload (blank in a file that does not have the column: the
// upload leaves the book's value alone then). Until a file with them is uploaded, or retail sales arrive another
// way, there is no retail data and the Dashboard says so.

// (exported for the test scenario, which runs it in its own transaction)
export const RETAIL_COLUMNS_SQL = `
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS retail_total numeric(12,2);
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS retail_pdi_total numeric(12,2);
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS retail_gross numeric(12,2);
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS retail_doc numeric(12,2);
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS retail_recon_fee numeric(12,2);
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS retail_total_gross numeric(12,2);
  `;
let ensured = false;
export async function ensureVehicleRetailColumns() {
  if (ensured) return;
  await db.raw(RETAIL_COLUMNS_SQL);
  ensured = true;
}

// STOCK_DATA heading -> vehicle column. Read by the upload (lib/ingestStockData.ts) and written by the export.
export const RETAIL_SHEET_COLUMNS: { heading: string; column: string }[] = [
  { heading: "RETAIL TOTAL", column: "retail_total" },
  { heading: "RETAIL PDI", column: "retail_pdi_total" },
  { heading: "RETAIL GROSS", column: "retail_gross" },
  { heading: "DOC", column: "retail_doc" },
  { heading: "RECON FEE", column: "retail_recon_fee" },
  { heading: "TOTAL GROSS", column: "retail_total_gross" },
];

export interface RetailCarFigures {
  gross: number; // the wholesale leg: the car's own gross in the book
  pack: number;
  retailTotal: number;
  retailPdi: number;
  retailGross: number;
  doc: number;
  reconFee: number;
  totalGross: number; // the sheet's TOTAL GROSS
}

const n = (v: unknown) => {
  const x = Number(v);
  return v === null || v === undefined || v === "" || !Number.isFinite(x) ? 0 : x;
};
const r2 = (x: number) => Math.round(x * 100) / 100;

export const isRetailCar = (c: Pick<RetailCarFigures, "retailTotal" | "retailPdi" | "retailGross" | "doc" | "reconFee">) =>
  !!(c.retailTotal || c.retailGross || c.retailPdi || c.doc || c.reconFee);

// Darren's agg() and the Retail section, over a list of the year's sold cars. Pure, so it can be checked against his
// code on his own export without a database.
export function retailFigures(cars: RetailCarFigures[]) {
  const units = cars.length;
  const sum = (f: (c: RetailCarFigures) => number, xs = cars) => r2(xs.reduce((s, c) => s + f(c), 0));
  const gross = sum((c) => c.gross);
  const pack = sum((c) => c.pack);
  const retailGross = sum((c) => c.retailGross);
  const doc = sum((c) => c.doc);
  const reconFee = sum((c) => c.reconFee);
  const backEnd = r2(retailGross + doc + reconFee);
  const backEndCars = cars.filter((c) => c.retailGross || c.doc || c.reconFee).length;
  const rc = cars.filter(isRetailCar);
  const leg = rc.length
    ? {
        cars: rc.length,
        gross: sum((c) => c.gross, rc),
        retailTotal: sum((c) => c.retailTotal, rc),
        retailPdi: sum((c) => c.retailPdi, rc),
        retailGross: sum((c) => c.retailGross, rc),
        doc: sum((c) => c.doc, rc),
        reconFee: sum((c) => c.reconFee, rc),
        totalGross: sum((c) => c.totalGross, rc),
        // TOTAL GROSS = GROSS + RETAIL GROSS + DOC + RECON FEE, worked from the parts (the sheet's own column beside it)
        workedTotalGross: sum((c) => c.gross + c.retailGross + c.doc + c.reconFee, rc),
        // RETAIL GROSS = RETAIL TOTAL less RETAIL PDI: the cars where it does not hold
        retailGrossOff: rc.filter((c) => Math.abs(c.retailTotal - c.retailPdi - c.retailGross) > 0.01).length,
      }
    : null;
  return {
    units,
    gross,
    pack,
    backEnd,
    backEndParts: { retailGross, doc, reconFee },
    backEndCars,
    gpu: units ? r2(gross / units) : 0,
    gpuBackEnd: units ? r2((gross + backEnd) / units) : 0,
    gpuBoth: units ? r2((gross + pack + backEnd) / units) : 0,
    backEndPerCar: units ? r2(backEnd / units) : 0,
    packPerCar: units ? r2(pack / units) : 0,
    leg,
  };
}

// The year's sold cars, as the Dashboard tiles count them (sale date in the year, a sale price), with their retail columns.
export async function dashboardRetail(year: number) {
  await ensureVehicleRetailColumns();
  const yearCars = () =>
    db("vehicle").whereNotNull("sale_date").whereNotNull("sale_price").whereRaw("EXTRACT(YEAR FROM sale_date) = ?", [year]);
  const [cars, rows, pdiLines] = await Promise.all([
    loadBookCars(),
    yearCars().select("id", "pack_amount", ...RETAIL_SHEET_COLUMNS.map((c) => c.column)),
    db("vehicle_cost_line").where("cost_type", "retail_pdi").whereIn("vehicle_id", yearCars().select("id")).select("vehicle_id").sum("amount as total").groupBy("vehicle_id"),
  ]);
  const gross = new Map(cars.map((c) => [c.id, c.gross ?? 0]));
  // The book's gross takes the retail PDI lines off the car (a cost of the car); Darren's GROSS column does not, his
  // RETAIL GROSS does (RETAIL TOTAL less RETAIL PDI). So the wholesale leg here is the book's gross with the retail PDI
  // put back, and retail recon is counted once, in the retail leg, as on his page. Only on a car that carries retail
  // figures: a car with retail PDI lines and no retail leg keeps them in its gross (there is nowhere else to count them).
  const retailPdiLines = new Map(pdiLines.map((l) => [l.vehicle_id, Number(l.total) || 0]));
  const bookGross = r2(rows.reduce((s, v) => s + (gross.get(v.id) ?? 0), 0));
  const list: (RetailCarFigures & { id: string; putBack: number })[] = rows.map((v) => {
    const c = {
      id: v.id,
      gross: gross.get(v.id) ?? 0,
      putBack: 0,
      pack: n(v.pack_amount),
      retailTotal: n(v.retail_total),
      retailPdi: n(v.retail_pdi_total),
      retailGross: n(v.retail_gross),
      doc: n(v.retail_doc),
      reconFee: n(v.retail_recon_fee),
      totalGross: n(v.retail_total_gross),
    };
    if (isRetailCar(c)) {
      c.putBack = retailPdiLines.get(v.id) ?? 0;
      c.gross += c.putBack;
    }
    return c;
  });
  const retailPdiInBookGross = r2(list.reduce((s, c) => s + c.putBack, 0));
  const f = retailFigures(list);
  // the whole book: has any car ever carried a retail figure? (so the page can say "none loaded yet" rather than "none this year")
  const anyEver = await db("vehicle")
    .where((q) => RETAIL_SHEET_COLUMNS.slice(0, 5).forEach((c) => q.orWhere(c.column, "<>", 0)))
    .first(db.raw("count(*)::int as n"));
  return {
    year,
    ...f,
    bookGross,
    bookGpu: f.units ? r2(bookGross / f.units) : 0,
    retailPdiInBookGross,
    anyRetailInBook: Number(anyEver?.n || 0) > 0,
  };
}

// The ids of the cars with any retail figure (the Dashboard's "See the cars" on the retail tiles).
export async function retailCarIds(): Promise<Set<string>> {
  await ensureVehicleRetailColumns();
  const rows = await db("vehicle")
    .where((q) => RETAIL_SHEET_COLUMNS.slice(0, 5).forEach((c) => q.orWhere(c.column, "<>", 0)))
    .select("id");
  return new Set(rows.map((r) => r.id));
}
