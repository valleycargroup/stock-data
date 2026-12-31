import { z } from "zod";

// An emptied box is sent as null, so the server removes what was saved (an empty box used to be left out of
// the save, and the old value stayed). Every box starts filled from the car, so null only goes out for a box
// that is empty on screen.
const optionalTrimmedString = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}, z.string().nullable().optional());

const optionalNumber = z.preprocess((value) => {
  if (value === "" || value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isNaN(num) ? value : num;
}, z.number().nullable().optional());

export const vehicleFormSchema = z.object({
  vin: z.string({ required_error: "VIN is required" }).trim().min(1, "VIN is required"),
  stock_number: optionalTrimmedString,
  location: optionalTrimmedString,
  channel: optionalTrimmedString,
  origin: optionalTrimmedString,
  from_raw: optionalTrimmedString,
  purchase_price: optionalNumber,
  purchase_date: optionalTrimmedString,
  pack_amount: optionalNumber,
  pack_override: z.boolean().default(false),
  sale_price: optionalNumber,
  sale_date: optionalTrimmedString,
  title_status: optionalTrimmedString,
  // payroll package (2026-12-04): the retail gate, editable on an existing car only (left out when a car is created)
  funded_at: optionalTrimmedString,
  // titles-dealers-reps package (2026-12-04): edit only, with "Edit the auction fee paid"
  auction_fee: optionalNumber,
  // the day the seller was paid (Buy Center pay gate): edit only, with "Set the date we paid for a car"
  paid_for_at: optionalTrimmedString,
  // the rest of the STOCK DATA sheet's columns (2026-12-22, step 3), edit only (see SHEET_SECTIONS)
  year: optionalTrimmedString,
  make: optionalTrimmedString,
  model: optionalTrimmedString,
  trim: optionalTrimmedString,
  color: optionalTrimmedString,
  miles: optionalNumber,
  weblead: optionalTrimmedString,
  buyer_rep: optionalTrimmedString,
  paid_for_how: optionalTrimmedString,
  fleet_bc_raw: optionalTrimmedString,
  cfas_flag: z.boolean().optional(),
  cfas_funded_at: optionalTrimmedString,
  cfas_how: optionalTrimmedString,
  grounded_at: optionalTrimmedString,
  delivered_at: optionalTrimmedString,
  kicked_at: optionalTrimmedString,
  back_on_ground_at: optionalTrimmedString,
  seller_rep: optionalTrimmedString,
  sold_to: optionalTrimmedString,
  sold_through: optionalTrimmedString,
  buy_fee: optionalNumber,
  dealer_paid_at: optionalTrimmedString,
  retail_total: optionalNumber,
  retail_doc: optionalNumber,
  retail_recon_fee: optionalNumber,
  title_in_house: optionalTrimmedString,
  title_clear: optionalTrimmedString,
  title_sent_at: optionalTrimmedString,
  notes: optionalTrimmedString,
});

// The sheet's other columns on the Edit page, grouped as the sheet reads left to right. heading = the sheet's own.
export type SheetFieldType = "text" | "number" | "date" | "flag" | "long";
export const SHEET_SECTIONS: { title: string; fields: { name: keyof VehicleFormSchema; label: string; heading: string; type: SheetFieldType }[] }[] = [
  {
    title: "The car",
    fields: [
      { name: "year", label: "Year", heading: "YEAR", type: "text" },
      { name: "make", label: "Make", heading: "MAKE", type: "text" },
      { name: "model", label: "Model", heading: "MODEL", type: "text" },
      { name: "trim", label: "Trim", heading: "TRIM", type: "text" },
      { name: "color", label: "Color", heading: "COLOR", type: "text" },
      { name: "miles", label: "Miles", heading: "MILES", type: "number" },
    ],
  },
  {
    title: "Buying",
    fields: [
      { name: "buyer_rep", label: "Buyer", heading: "BUYER", type: "text" },
      { name: "weblead", label: "Web lead", heading: "WEBLEAD", type: "text" },
      { name: "fleet_bc_raw", label: "Fleet / buy center", heading: "FLEET BC", type: "text" },
      { name: "paid_for_how", label: "How the seller was paid", heading: "CHECK/WIRE2", type: "text" },
      { name: "cfas_flag", label: "CFAS funded the car", heading: "CFAS", type: "flag" },
      { name: "cfas_funded_at", label: "Day CFAS paid", heading: "CFAS PMT", type: "date" },
      { name: "cfas_how", label: "How CFAS paid", heading: "CHECK/WIRE", type: "text" },
    ],
  },
  {
    title: "On the ground, delivery and kicks",
    fields: [
      { name: "grounded_at", label: "On the ground", heading: "D.O.G.", type: "date" },
      { name: "delivered_at", label: "Delivered to the dealer", heading: "D-DELV", type: "date" },
      { name: "kicked_at", label: "Kicked", heading: "KICKED", type: "date" },
      { name: "back_on_ground_at", label: "Back on the ground", heading: "BACK O.G.", type: "date" },
    ],
  },
  {
    title: "Selling",
    fields: [
      { name: "seller_rep", label: "Seller", heading: "SELLER", type: "text" },
      { name: "sold_to", label: "Sold to", heading: "SOLD TO", type: "text" },
      { name: "sold_through", label: "Sold through", heading: "SOLD THROUGH", type: "text" },
      { name: "buy_fee", label: "Buy fee", heading: "BUY FEE", type: "number" },
      { name: "dealer_paid_at", label: "Day the dealer paid us", heading: "SALE PAID DATE", type: "date" },
    ],
  },
  {
    title: "Retail",
    fields: [
      { name: "retail_total", label: "Retail total", heading: "RETAIL TOTAL", type: "number" },
      { name: "retail_doc", label: "Doc fee", heading: "DOC", type: "number" },
      { name: "retail_recon_fee", label: "Recon fee", heading: "RECON FEE", type: "number" },
    ],
  },
  {
    title: "Title and notes",
    fields: [
      { name: "title_in_house", label: "Title in house", heading: "TITLE IN HOUSE", type: "text" },
      { name: "title_clear", label: "Title clear", heading: "TITLE CLEAR", type: "text" },
      { name: "title_sent_at", label: "Date title sent", heading: "DATE TITLE SENT", type: "date" },
      { name: "notes", label: "Notes", heading: "NOTES", type: "long" },
    ],
  },
];

export type VehicleFormSchema = z.infer<typeof vehicleFormSchema>;
