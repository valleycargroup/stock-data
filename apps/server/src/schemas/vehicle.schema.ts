import { z } from "zod";

export const vehicleListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().min(1).optional(),
  location: z.string().trim().min(1).optional(),
  channel: z.string().trim().min(1).optional(),
  title_status: z.string().trim().min(1).optional(),
});

export type VehicleListQuery = z.infer<typeof vehicleListQuerySchema>;

export const vehicleCreateSchema = z.object({
  vin: z.string().trim().min(1, "VIN is required"),
  stock_number: z.string().trim().min(1).nullish(),
  location: z.string().trim().min(1).nullish(),
  channel: z.string().trim().min(1).nullish(),
  origin: z.string().trim().min(1).nullish(),
  // who it was bought from (the sheet's FROM: MANHEIM, ACV AUCTIONS, a buy center…)
  from_raw: z.string().trim().min(1).nullish(),
  purchase_price: z.coerce.number().nullish(),
  purchase_date: z.string().trim().min(1).nullish(),
  pack_amount: z.coerce.number().nullish(),
  pack_override: z.boolean().default(false),
  sale_price: z.coerce.number().nullish(),
  sale_date: z.string().trim().min(1).nullish(),
  title_status: z.string().trim().min(1).nullish(),
});

export type VehicleCreateInput = z.infer<typeof vehicleCreateSchema>;

// titles-dealers-reps package (2026-12-04): the auction fee paid, edited on an existing car only, by people with
// "Edit the auction fee paid" (checked in routes/vehicle.route.ts)
export const vehicleUpdateSchema = vehicleCreateSchema.partial().extend({
  // payroll package (2026-12-04): the retail gate (funded by the bank, or cash in the bank), typed by a full admin
  funded_at: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Funded date must be a date").nullish(),
  auction_fee: z.coerce.number().min(0).nullish(),
  // the day the seller was paid (the Buy Center pay gate), by people with "Set the date we paid for a car"
  paid_for_at: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "The date we paid for the car must be a date").nullish(),
  // the rest of the STOCK DATA sheet's columns (2026-12-22)
  year: z.string().trim().max(10).nullish(),
  make: z.string().trim().max(60).nullish(),
  model: z.string().trim().max(80).nullish(),
  trim: z.string().trim().max(80).nullish(),
  color: z.string().trim().max(40).nullish(),
  miles: z.coerce.number().int().min(0).max(9_999_999).nullish(),
  weblead: z.string().trim().max(80).nullish(),
  paid_for_how: z.string().trim().max(80).nullish(),
  sold_through: z.string().trim().max(120).nullish(),
  back_on_ground_at: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Back on the ground must be a date").nullish(),
  title_in_house: z.string().trim().max(20).nullish(),
  title_clear: z.string().trim().max(20).nullish(),
  notes: z.string().trim().max(5000).nullish(),
  // and the sheet columns other parts of the book also fill (2026-12-22, step 3: every sheet column editable)
  buyer_rep: z.string().trim().max(80).nullish(),
  seller_rep: z.string().trim().max(80).nullish(),
  grounded_at: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "D.O.G. must be a date").nullish(),
  delivered_at: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "D-DELV must be a date").nullish(),
  sold_to: z.string().trim().max(160).nullish(),
  kicked_at: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "KICKED must be a date").nullish(),
  buy_fee: z.coerce.number().min(0).max(100000).nullish(),
  dealer_paid_at: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "SALE PAID DATE must be a date").nullish(),
  title_sent_at: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "DATE TITLE SENT must be a date").nullish(),
  retail_total: z.coerce.number().nullish(),
  retail_doc: z.coerce.number().nullish(),
  retail_recon_fee: z.coerce.number().nullish(),
  cfas_flag: z.boolean().nullish(),
  cfas_funded_at: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "CFAS PMT must be a date").nullish(),
  cfas_how: z.string().trim().max(80).nullish(),
  fleet_bc_raw: z.string().trim().max(120).nullish(),
});

// A cost line typed in on the car's page (2026-12-22, step 4): what the PDI / TRANS tabs of the sheet hold
export const costLineSchema = z.object({
  kind: z.enum(["pdi", "retail_pdi", "transport_in", "transport_out", "kicked"]),
  amount: z.coerce.number().refine((n) => Number.isFinite(n) && n !== 0 && Math.abs(n) < 1_000_000, "Enter an amount other than zero"),
  line_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "The date must be a date").nullish(),
  vendor: z.string().trim().max(160).nullish(),
  invoice_number: z.string().trim().max(80).nullish(),
  description: z.string().trim().max(500).nullish(),
  check_number: z.string().trim().max(40).nullish(),
  paid_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "The paid date must be a date").nullish(),
});
export type CostLineInput = z.infer<typeof costLineSchema>;

export type VehicleUpdateInput = z.infer<typeof vehicleUpdateSchema>;
