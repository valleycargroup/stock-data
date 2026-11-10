import { z } from "zod";

const optionalTrimmedString = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}, z.string().optional());

const optionalNumber = z.preprocess((value) => {
  if (value === "" || value === null || value === undefined) return undefined;
  const num = Number(value);
  return Number.isNaN(num) ? value : num;
}, z.number().optional());

export const vehicleFormSchema = z.object({
  vin: z.string().trim().min(1, "VIN is required"),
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
});

export type VehicleFormSchema = z.infer<typeof vehicleFormSchema>;
