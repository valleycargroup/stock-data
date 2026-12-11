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
});

export type VehicleFormSchema = z.infer<typeof vehicleFormSchema>;
