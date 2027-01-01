import db from "./db";
import { loadBook } from "./rulesBook";
import { ensureVehicleSheetColumns } from "./schema";
import { ensureRepColumns } from "./reps";
import { retailOf } from "./carCost";
import { ensureVehicleRetailColumns } from "./retailLeg";
import { ensureVehicleAuditColumns, ensureVehiclePayrollColumns, ensureVehicleSoldToColumn } from "./schema";
import { ensureRetailColumns } from "./payroll/sheetTables";
import { foldName } from "./nameFold";

// THE STOCK DATA VIEW (Michael, 2026-12-22): accounting (Pam, Jen, Michelle) work in the shared STOCK DATA sheet today.
// This is every car in that sheet's own 54 columns, in its order and with its headings, so they can do in Stock Data
// what they do in the sheet. The values are Stock Data's own:
//   - the columns the sheet works out by formula (STOCK #, RECON, IN / OUT / KICKED TRANS, TOTAL COST, GROSS, NET,
//     the commissions, RETAIL GROSS, TOTAL GROSS) come from the book: cost lines (Fleet Command's and the recon /
//     transport uploads), commission lines and the money rules (lib/rulesBook.ts loadBook), not the sheet's formulas;
//   - the rest are the car's own fields, from the apps, the sheet upload or a person (who wins: lib/vehicleChanges.ts).
// The sheet's own TOTAL COST, GROSS and NET from the last upload ride along (sheetTotalCost ...) so a difference shows.

export type ViewColumnType = "text" | "date" | "money" | "number" | "flag";
export interface ViewColumn {
  key: string;
  heading: string; // the sheet's heading
  type: ViewColumnType;
  worked?: boolean; // worked out by Stock Data (the sheet has a formula here)
  note?: string; // what it is, in plain words (the heading's tooltip)
  field?: string; // the car's own field it shows, when it can be typed over in the view (PUT /api/vehicles/:id)
}

const c = (key: string, heading: string, type: ViewColumnType = "text", note?: string, worked?: boolean): ViewColumn => ({ key, heading, type, note, worked });

// Jen's sheet of 22 Dec 2026, column A to BB
export const VIEW_COLUMNS: ViewColumn[] = [
  c("origin", "ORIGIN"),
  c("location", "LOCATION"),
  c("enter_date", "ENTER DATE", "date", "The purchase date."),
  c("from", "FROM", "text", "Who it was bought from."),
  c("fleet_bc", "FLEET BC"),
  c("weblead", "WEBLEAD"),
  c("cfas", "CFAS", "flag", "YES when CFAS funded the car."),
  c("cfas_pmt", "CFAS PMT", "date", "The day CFAS paid."),
  c("check_wire", "CHECK/WIRE", "text", "How CFAS paid."),
  c("vin", "VIN"),
  c("stock", "STOCK #"),
  c("buyer", "BUYER"),
  c("year", "YEAR"),
  c("make", "MAKE"),
  c("model", "MODEL"),
  c("trim", "TRIM"),
  c("color", "COLOR"),
  c("miles", "MILES", "number"),
  c("purchase_price", "PURCHASE PRICE", "money"),
  c("paid_for_date", "PAID FOR DATE", "date", "The day the seller was paid."),
  c("check_wire2", "CHECK/WIRE2", "text", "How the seller was paid."),
  c("pack", "PACK", "money"),
  c("recon", "RECON", "money", "Recon (PDI) lines on the car: Fleet Command's and the PDI upload's.", true),
  c("in_trans", "IN TRANS", "money", "Inbound transport lines on the car.", true),
  c("dog", "D.O.G.", "date", "The day the car was on the ground."),
  c("out_trans", "OUT TRANS", "money", "Outbound transport lines on the car.", true),
  c("delivered", "D-DELV", "date", "The day the car was delivered to the dealer."),
  c("total_cost", "TOTAL COST", "money", "Purchase price + pack + recon + inbound, outbound and kicked transport (+ the auction fee paid, when Book Rules counts it). Retail PDI is not in it: it comes off retail gross.", true),
  c("seller", "SELLER"),
  c("sold_to", "SOLD TO"),
  c("sold_through", "SOLD THROUGH"),
  c("kicked", "KICKED", "date"),
  c("back_og", "BACK O.G.", "date", "Back on the ground after a kick."),
  c("kicked_trans", "KICKED TRANS", "money", "Transport lines for the kick.", true),
  c("sale_date", "SALE DATE", "date"),
  c("sale_price", "SALE PRICE", "money"),
  c("buy_fee", "BUY FEE", "money"),
  c("sale_paid_date", "SALE PAID DATE", "date", "The day the dealer paid us."),
  c("buyer_comm", "BUYER COMM", "money", "The buyer's wholesale commission line.", true),
  c("buyer_comm_pd", "BUYER COMM PD", "date", "The day it was paid.", true),
  c("seller_comm", "SELLER COMM", "money", "The seller's wholesale commission line.", true),
  c("seller_comm_pd", "SELLER COMM PD", "date", "The day it was paid.", true),
  c("gross", "GROSS", "money", "Sale price − buy fee − total cost.", true),
  c("net", "NET", "money", "Gross − buyer and seller commission. Buy Center commission is not taken off, the same as the sheet.", true),
  c("retail_total", "RETAIL TOTAL", "money"),
  c("retail_pdi", "RETAIL PDI", "money", "Retail PDI lines on the car (or the sheet's figure when there are none).", true),
  c("retail_gross", "RETAIL GROSS", "money", "Retail total − retail PDI. This is where retail PDI is taken off, once.", true),
  c("doc", "DOC", "money"),
  c("recon_fee", "RECON FEE", "money"),
  c("total_gross", "TOTAL GROSS", "money", "Gross + retail gross + doc + recon fee.", true),
  c("title_in_house", "TITLE IN HOUSE"),
  c("title_clear", "TITLE CLEAR"),
  c("title_sent", "DATE TITLE SENT", "date"),
  c("notes", "NOTES"),
];

// the columns that are one field on the car, so they can be changed in the view itself (step 3, 2026-12-22); the
// worked-out ones, the VIN and the commission columns are changed where they come from
const EDIT_FIELD: Record<string, string> = {
  origin: "origin", location: "location", enter_date: "purchase_date", from: "from_raw", fleet_bc: "fleet_bc_raw", weblead: "weblead",
  cfas: "cfas_flag", cfas_pmt: "cfas_funded_at", check_wire: "cfas_how", stock: "stock_number", buyer: "buyer_rep", year: "year", make: "make",
  model: "model", trim: "trim", color: "color", miles: "miles", purchase_price: "purchase_price", paid_for_date: "paid_for_at",
  check_wire2: "paid_for_how", pack: "pack_amount", dog: "grounded_at", delivered: "delivered_at", seller: "seller_rep", sold_to: "sold_to",
  sold_through: "sold_through", kicked: "kicked_at", back_og: "back_on_ground_at", sale_date: "sale_date", sale_price: "sale_price",
  buy_fee: "buy_fee", sale_paid_date: "dealer_paid_at", retail_total: "retail_total", doc: "retail_doc", recon_fee: "retail_recon_fee",
  title_in_house: "title_in_house", title_clear: "title_clear", title_sent: "title_sent_at", notes: "notes",
};
for (const col of VIEW_COLUMNS) if (EDIT_FIELD[col.key]) col.field = EDIT_FIELD[col.key];

export interface ViewRow {
  id: string;
  v: Record<string, string | number | null>;
  // the sheet's own figures from the last upload, beside the book's
  sheet: { total_cost: number | null; gross: number | null; net: number | null };
}

const day = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) {
    const p = (n: number) => String(n).padStart(2, "0");
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  return String(v).slice(0, 10);
};
// commission paid dates are timestamptz filled with a bare date (UTC midnight): read in UTC
const utcDay = (v: unknown): string | null => (v instanceof Date ? v.toISOString().slice(0, 10) : day(v));
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : null);
const txt = (v: unknown): string | null => (v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim());

export async function stockDataView(): Promise<{ columns: ViewColumn[]; rows: ViewRow[] }> {
  await Promise.all([
    ensureVehicleSheetColumns(), ensureRepColumns(), ensureVehicleRetailColumns(), ensureVehicleAuditColumns(), ensureVehiclePayrollColumns(),
    ensureVehicleSoldToColumn(), ensureRetailColumns(),
  ]);
  const [book, cars, costs, comms, crm] = await Promise.all([
    loadBook(),
    db("vehicle").select("*"),
    db("vehicle_cost_line")
      .select(
        "vehicle_id",
        db.raw("sum(case when cost_type in ('recon','pdi') then amount else 0 end) as recon"),
        db.raw("sum(case when cost_type = 'transport_in' then amount else 0 end) as in_trans"),
        db.raw("sum(case when cost_type = 'transport_out' then amount else 0 end) as out_trans"),
        db.raw("sum(case when cost_type = 'other' and description like '[KICKED]%' then amount else 0 end) as kicked_trans"),
        db.raw("sum(case when cost_type = 'retail_pdi' then amount else 0 end) as retail_pdi"),
        db.raw("count(*) filter (where cost_type = 'retail_pdi') as retail_pdi_n"),
      )
      .groupBy("vehicle_id"),
    db("vehicle_commission").select("vehicle_id", "commission_type", "staff_id", "amount", "paid_at"),
    // year / make / model / trim / color / miles from the CRM's copy when the book has none
    db("crm_vehicle").select("base_vin", "year", "make", "model", "trim", "color", "mileage").catch(() => db("crm_vehicle").select("base_vin", "year", "make", "model").catch(() => [])),
  ]);
  const bookBy = new Map(book.map((b) => [b.id, b]));
  const costBy = new Map((costs as Record<string, unknown>[]).map((r) => [r.vehicle_id as string, r]));
  const commBy = new Map<string, Record<string, unknown>[]>();
  for (const x of comms as Record<string, unknown>[]) {
    const id = x.vehicle_id as string;
    if (!commBy.has(id)) commBy.set(id, []);
    commBy.get(id)!.push(x);
  }
  const crmBy = new Map((crm as Record<string, unknown>[]).map((r) => [String(r.base_vin || "").toUpperCase(), r]));

  const rows: ViewRow[] = (cars as Record<string, unknown>[]).map((v) => {
    const id = v.id as string;
    const b = bookBy.get(id);
    const k = costBy.get(id) || {};
    const list = commBy.get(id) || [];
    const line = (type: string) => list.find((x) => x.commission_type === type);
    const buyerLine = line("wholesale_buyer");
    const sellerLine = line("wholesale_seller");
    // the sheet's NET: buyer and seller commission come off, Buy Center commission does not
    const wsComm = list.filter((x) => x.commission_type === "wholesale_buyer" || x.commission_type === "wholesale_seller").reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const crmCar = b ? crmBy.get(b.base) : undefined;
    const fromCrm = (field: string) => txt(crmCar?.[field]);
    const { total: retailTotal, pdi: retailPdi, gross: retailGross } = retailOf(v, { total: k.retail_pdi, n: k.retail_pdi_n });
    const gross = b?.gross ?? null;
    const doc = num(v.retail_doc);
    const reconFee = num(v.retail_recon_fee);
    const anyRetail = retailTotal !== null || !!retailPdi || doc !== null || reconFee !== null;
    const totalGross = gross === null && !anyRetail ? null : (gross || 0) + (anyRetail ? (retailGross || 0) + (doc || 0) + (reconFee || 0) : 0);
    return {
      id,
      v: {
        origin: txt(v.origin),
        location: txt(v.location),
        enter_date: day(v.purchase_date),
        from: txt(v.from_raw),
        fleet_bc: txt(v.fleet_bc_raw),
        weblead: txt(v.weblead),
        cfas: v.cfas_flag ? "YES" : null,
        cfas_pmt: day(v.cfas_funded_at),
        check_wire: txt(v.cfas_how),
        vin: txt(v.vin),
        stock: txt(v.stock_number),
        buyer: txt(v.buyer_rep) ? foldName(String(v.buyer_rep)) : buyerLine ? foldName(String(buyerLine.staff_id)) : null,
        year: txt(v.year) ?? fromCrm("year"),
        make: txt(v.make) ?? fromCrm("make"),
        model: txt(v.model) ?? fromCrm("model"),
        trim: txt(v.trim) ?? fromCrm("trim"),
        color: txt(v.color) ?? fromCrm("color"),
        miles: num(v.miles) ?? num(crmCar?.mileage),
        purchase_price: num(v.purchase_price),
        paid_for_date: day(v.paid_for_at),
        check_wire2: txt(v.paid_for_how),
        pack: num(v.pack_amount),
        recon: num(k.recon) || null,
        in_trans: num(k.in_trans) || null,
        dog: day(v.grounded_at),
        out_trans: num(k.out_trans) || null,
        delivered: day(v.delivered_at),
        total_cost: b ? num(b.totalCost) : null,
        seller: txt(v.seller_rep) ? foldName(String(v.seller_rep)) : sellerLine ? foldName(String(sellerLine.staff_id)) : null,
        sold_to: txt(v.sold_to),
        sold_through: txt(v.sold_through),
        kicked: day(v.kicked_at),
        back_og: day(v.back_on_ground_at),
        kicked_trans: num(k.kicked_trans) || null,
        sale_date: day(v.sale_date),
        sale_price: num(v.sale_price),
        buy_fee: num(v.buy_fee),
        sale_paid_date: day(v.dealer_paid_at),
        buyer_comm: buyerLine ? num(buyerLine.amount) : null,
        buyer_comm_pd: buyerLine ? utcDay(buyerLine.paid_at) : null,
        seller_comm: sellerLine ? num(sellerLine.amount) : null,
        seller_comm_pd: sellerLine ? utcDay(sellerLine.paid_at) : null,
        gross: num(gross),
        net: gross === null ? null : num(gross - wsComm),
        retail_total: retailTotal,
        retail_pdi: retailPdi,
        retail_gross: num(retailGross),
        doc,
        recon_fee: reconFee,
        total_gross: num(totalGross),
        title_in_house: txt(v.title_in_house),
        title_clear: txt(v.title_clear),
        title_sent: day(v.title_sent_at),
        notes: txt(v.notes),
      },
      sheet: { total_cost: num(v.source_total_cost), gross: num(v.source_gross), net: num(v.source_net) },
    };
  });
  // newest first, as the sheet is read from the bottom
  rows.sort((a, b) => String(b.v.enter_date ?? "").localeCompare(String(a.v.enter_date ?? "")) || String(a.v.vin ?? "").localeCompare(String(b.v.vin ?? "")));
  return { columns: VIEW_COLUMNS, rows };
}
