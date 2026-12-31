import { z } from "zod";

// D2D is its own deal book, not an extension of `vehicle` (see VB-820 /
// lib/schema.ts's ensureD2dDealTable). gross/net can still be typed as-is;
// the D2D page works them out by Darren's rule (lib/d2dBook.ts) and shows the
// worked-out value beside any typed one.
export const d2dDealCreateSchema = z.object({
  vin: z.string().trim().min(1, "VIN is required"),
  stock_number: z.string().trim().min(1).nullish(),
  enter_date: z.string().trim().min(1).nullish(),
  sale_date: z.string().trim().min(1).nullish(),
  seller: z.string().trim().min(1).nullish(),
  sold_to: z.string().trim().min(1).nullish(),
  vehicle_price: z.coerce.number().nullish(),
  sale_fee: z.coerce.number().nullish(),
  buy_fee: z.coerce.number().nullish(),
  gross: z.coerce.number().nullish(),
  net: z.coerce.number().nullish(),
  goodwill: z.coerce.number().nullish(),
  // Darren's AUCTION columns the worked-out gross / net / commission need (lib/d2dBook.ts)
  from_dealer: z.string().trim().min(1).nullish(),
  buyer_rep: z.string().trim().min(1).nullish(),
  seller_rep: z.string().trim().min(1).nullish(),
  year: z.string().trim().min(1).nullish(),
  make: z.string().trim().min(1).nullish(),
  model: z.string().trim().min(1).nullish(),
  charged_trans: z.coerce.number().nullish(),
  trans_profit: z.coerce.number().nullish(),
  buyer_comm: z.coerce.number().nullish(),
  seller_comm: z.coerce.number().nullish(),
  buyer_comm_paid_at: z.string().trim().min(1).nullish(),
  seller_comm_paid_at: z.string().trim().min(1).nullish(),
  sale_paid_at: z.string().trim().min(1).nullish(),
});

export type D2dDealCreateInput = z.infer<typeof d2dDealCreateSchema>;

export const d2dDealUpdateSchema = d2dDealCreateSchema.partial();

export type D2dDealUpdateInput = z.infer<typeof d2dDealUpdateSchema>;
