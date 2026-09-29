import { z } from "zod";

// D2D is its own deal book, not an extension of `vehicle` (see VB-820 /
// lib/schema.ts's ensureD2dDealTable). gross/net are entered as-is, same as
// the import script does - the handoff doc gives no formula for D2D the way
// it does for wholesale gross/net, so this doesn't invent one.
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
});

export type D2dDealCreateInput = z.infer<typeof d2dDealCreateSchema>;

export const d2dDealUpdateSchema = d2dDealCreateSchema.partial();

export type D2dDealUpdateInput = z.infer<typeof d2dDealUpdateSchema>;
