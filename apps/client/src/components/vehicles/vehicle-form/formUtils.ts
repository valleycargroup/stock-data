import type { Vehicle } from "@/lib/api";
import { SHEET_SECTIONS, type VehicleFormSchema } from "./formConfig";

// the rest of the sheet's columns, as the boxes show them (dates as YYYY-MM-DD, amounts as numbers)
function sheetValues(v: Record<string, unknown>): Partial<VehicleFormSchema> {
  const out: Record<string, unknown> = {};
  for (const section of SHEET_SECTIONS) {
    for (const f of section.fields) {
      const value = v[f.name];
      if (f.type === "flag") out[f.name] = !!value;
      else if (value === null || value === undefined || value === "") out[f.name] = undefined;
      else if (f.type === "date") out[f.name] = String(value).slice(0, 10);
      else if (f.type === "number") out[f.name] = Number(value);
      else out[f.name] = String(value);
    }
  }
  return out as Partial<VehicleFormSchema>;
}

export function mapVehicleToFormValues(vehicle: Vehicle): VehicleFormSchema {
  return {
    vin: vehicle.vin,
    stock_number: vehicle.stock_number ?? undefined,
    location: vehicle.location ?? undefined,
    channel: vehicle.channel ?? undefined,
    origin: vehicle.origin ?? undefined,
    from_raw: (vehicle as { from_raw?: string | null }).from_raw ?? undefined,
    purchase_price: vehicle.purchase_price !== null ? Number(vehicle.purchase_price) : undefined,
    // the server sends a full timestamp; a date box only shows YYYY-MM-DD (it showed blank before)
    purchase_date: vehicle.purchase_date?.slice(0, 10) ?? undefined,
    pack_amount: vehicle.pack_amount !== null ? Number(vehicle.pack_amount) : undefined,
    pack_override: vehicle.pack_override,
    sale_price: vehicle.sale_price !== null ? Number(vehicle.sale_price) : undefined,
    sale_date: vehicle.sale_date?.slice(0, 10) ?? undefined,
    title_status: vehicle.title_status ?? undefined,
    funded_at: (vehicle as { funded_at?: string | null }).funded_at?.slice(0, 10) ?? undefined,
    paid_for_at: (vehicle as { paid_for_at?: string | null }).paid_for_at?.slice(0, 10) ?? undefined,
    auction_fee: vehicle.auction_fee !== null && vehicle.auction_fee !== undefined ? Number(vehicle.auction_fee) : undefined,
    ...sheetValues(vehicle as unknown as Record<string, unknown>),
  };
}
