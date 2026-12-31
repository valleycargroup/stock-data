import { api } from "@/lib/api";

// The car page's money (Darren's Vehicle card): GET /api/vehicles/:id/money, full admin only.

export interface CommLine {
  name: string;
  amount: number;
  paidAt: string | null;
}

export interface CarMoney {
  id: string;
  sold: boolean;
  waterfall: {
    sale: number | null;
    totalCost: number;
    auctionFee?: number; // part of totalCost while Settings > Book Rules counts it
    buyFee: number;
    gross: number;
    sheetGross: number | null;
    buyerRep: string | null;
    sellerRep: string | null;
    seller: CommLine | null;
    afterFlat: number;
    buyer: CommLine | null;
    buyerRule: number | null;
    flatRule: { amount: number; why: string } | null;
    bc: CommLine[];
    bcTotal: number;
    companyKeeps: number;
    losing: boolean;
  } | null;
  lead: {
    cameFrom: string | null;
    kind: "fleet" | "lead" | "none";
    from: "sheet" | "crm" | null;
    booker: string | null;
    crmBuyer: string | null;
    crmPurchaseDate: string | null;
  } | null;
  retail: { retailRecon: number; lines: { description: string | null; vendor: string | null; amount: number; line_date: string | null }[] } | null;
  buyback:
    | {
        role: "buyback";
        other: { id: string; stock: string; vin: string } | null;
        originalSoldTo: string | null;
        originalSeller: string | null;
        flatPaid: { amount: number; paidAt: string } | null;
        chargeBack: string;
        originalBuyerComm: number | null;
      }
    | { role: "original"; other: { id: string; stock: string; vin: string }; boughtBackSoldTo: string | null }
    | null;
  kicked: {
    kickedAt: string | null;
    kickedBy: string | null;
    onGround: string | null;
    returnTransport: number;
    lines: { description: string; vendor: string | null; amount: number; line_date: string | null }[];
    // type and backOnGroundDate from Fleet Command since VB-859 (an older kick reads as a kick, no date)
    fleetCommand: { type: "kick" | "buyback"; dealer: string | null; reason: string | null; kickedDate: string | null; soldDate: string | null; backOnGroundDate: string | null }[];
    overstock: boolean;
  } | null;
}

export const vehicleExtrasApi = {
  async money(id: string): Promise<CarMoney> {
    const r = await api.get<{ success: boolean; data: CarMoney; message?: string }>(`/api/vehicles/${id}/money`);
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load the car's money");
    return r.data.data;
  },
};
