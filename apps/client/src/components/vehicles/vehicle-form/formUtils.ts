import type { Vehicle } from "@/lib/api";
import type { VehicleFormSchema } from "./formConfig";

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
  };
}
