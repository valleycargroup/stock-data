import { api } from "@/lib/api";

// The Dealer to Dealer book worked out by Darren's rules (server lib/d2dBook.ts, GET /api/d2d/book).

interface Resp<T> {
  success: boolean;
  data: T;
  message?: string;
}

export type D2dPeriod = "all" | "ytd" | "mtd";

export interface D2dBookDeal {
  id: string;
  vin: string;
  stock_number: string | null;
  vehicle: string | null;
  sale_date: string | null;
  from_dealer: string | null;
  sold_to: string | null;
  brought_in_by: string | null;
  sold_by: string | null;
  vehicle_price: number;
  sale_fee: number;
  buy_fee: number;
  we_hauled: boolean;
  trans_profit: number;
  goodwill: number;
  gross: number;
  typed_gross: number | null;
  buyer_comm: number;
  seller_comm: number;
  comm_by_rule: boolean;
  buyer_comm_paid_at: string | null;
  seller_comm_paid_at: string | null;
  net: number;
  typed_net: number | null;
  sale_paid_at: string | null;
  collected: boolean;
  unwind: boolean;
  unwind_of: string | null;
  unwound_by: string | null;
  from_auction: boolean;
  missing_sale_fee: boolean;
  // dashboard-d2d package (2026-12-04): goodwill = the deal's own + the goodwill and assistance list's
  goodwill_typed?: number;
  goodwill_register?: number;
  goodwill_lines?: { type: string; amount: number; who: string | null; company: string | null; date: string | null; paid: string | null; note: string | null }[];
  // the deal's own transport and PDI (the AUCTION_ tabs)
  charged_trans?: number | null;
  in_trans?: number | null;
  out_trans?: number | null;
  in_from_lines?: boolean;
  out_from_lines?: boolean;
  pdi_lines?: number;
  kick_lines?: number;
  own_costs?: number;
  cost_lines?: { kind: string; description: string | null; amount: number; vendor: string | null; date: string | null; check: string | null; invoice: string | null }[];
  line_in?: number | null;
  line_out?: number | null;
  // worked out because the field was blank (Settings > How the book decides)
  trans_profit_worked?: boolean;
  buyer_comm_worked?: boolean;
  seller_comm_worked?: boolean;
  held_out?: boolean; // left out of every figure (the BB leg; its original too with "both halves" on)
}

export interface D2dTotals {
  deals: number;
  saleFees: number;
  buyFees: number;
  transProfit: number;
  goodwill: number;
  ownCosts?: number; // dashboard-d2d package: the deals' own PDI and kicked transport
  gross: number;
  commission: number;
  net: number;
  valueMoved: number;
}

export interface D2dGroupRow {
  key: string;
  label: string;
  deals: number;
  price: number;
  fees: number;
  gross: number;
  net: number;
  notCollected: number;
  ids: string[];
}

export interface D2dDealerRow {
  name: string;
  boughtFrom: number;
  soldTo: number;
  deals: number;
  gross: number;
  goodwill: number;
  losing: number;
  lossRatio: number;
  ids: string[];
}

export interface D2dRepRow {
  name: string;
  broughtIn: number;
  sold: number;
  saleFees: number;
  buyFees: number;
  commission: number;
  paid: number;
  notRun: number;
  ids: string[];
}

export interface D2dBook {
  period: D2dPeriod;
  today: string;
  feeCommPct: number;
  totals: D2dTotals;
  mtd: D2dTotals;
  ytd: D2dTotals;
  unwindCount: number;
  unwoundHeldOut?: string[]; // dashboard-d2d package: originals held out with their unwind
  unwindBothHalves?: boolean;
  notCollected: { deals: number; gross: number };
  losing: { deals: number; gross: number };
  hauled: number;
  withSaleFee: number;
  withBuyFee: number;
  fromAuctionMissingFee: number;
  sets: { live: string[]; unwinds: string[]; notCollected: string[]; losing: string[]; hauled: string[] };
  groups: { month: D2dGroupRow[]; buying: D2dGroupRow[]; selling: D2dGroupRow[] };
  dealers: D2dDealerRow[];
  reps: D2dRepRow[];
  check: {
    grossOff: { id: string; stock: string; typed: number | null; worked: number }[];
    netOff: { id: string; stock: string; typed: number | null; worked: number }[];
    commOff: { id: string; stock: string; buyerComm: number; sellerComm: number; saleFee: number; buyFee: number }[];
    commByRule: number;
    missingSaleFee: number;
    noRep: number;
    noFromDealer: number;
    unlinkedUnwinds: string[];
    withTypedGross: number;
    withTypedNet: number;
    // dashboard-d2d package (2026-12-04)
    costLinesOff?: { id: string; stock: string; typedIn: number | null; lineIn: number | null; typedOut: number | null; lineOut: number | null }[];
    withCostLines?: number;
    marginWorked?: number;
    commWorked?: number;
  };
  deals: D2dBookDeal[];
}

// a deal as stored, with the worked-out values beside it (GET /api/d2d/:id)
export interface D2dDealRecord {
  id: string;
  vin: string;
  stock_number: string | null;
  enter_date: string | null;
  sale_date: string | null;
  seller: string | null;
  sold_to: string | null;
  vehicle_price: string | null;
  sale_fee: string | null;
  buy_fee: string | null;
  gross: string | null;
  net: string | null;
  goodwill: string | null;
  from_dealer: string | null;
  buyer_rep: string | null;
  seller_rep: string | null;
  year: string | null;
  make: string | null;
  model: string | null;
  charged_trans: string | null;
  trans_profit: string | null;
  buyer_comm: string | null;
  seller_comm: string | null;
  buyer_comm_paid_at: string | null;
  seller_comm_paid_at: string | null;
  sale_paid_at: string | null;
  auction_fields?: string[];
  worked?: D2dBookDeal;
}

export type D2dDealValues = Partial<{
  vin: string;
  stock_number: string;
  enter_date: string;
  sale_date: string;
  sold_to: string;
  vehicle_price: number;
  sale_fee: number;
  buy_fee: number;
  gross: number;
  net: number;
  goodwill: number;
  from_dealer: string;
  buyer_rep: string;
  seller_rep: string;
  year: string;
  make: string;
  model: string;
  charged_trans: number;
  trans_profit: number;
  buyer_comm: number;
  seller_comm: number;
  buyer_comm_paid_at: string;
  seller_comm_paid_at: string;
  sale_paid_at: string;
}>;

export const d2dBookApi = {
  async book(period: D2dPeriod): Promise<D2dBook> {
    const r = await api.get<Resp<D2dBook>>("/api/d2d/book", { params: { period } });
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load the D2D book");
    return r.data.data;
  },
  async get(id: string): Promise<D2dDealRecord> {
    const r = await api.get<Resp<D2dDealRecord>>(`/api/d2d/${id}`);
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load deal");
    return r.data.data;
  },
  async create(values: D2dDealValues): Promise<D2dDealRecord> {
    const r = await api.post<Resp<D2dDealRecord>>("/api/d2d", values);
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to create deal");
    return r.data.data;
  },
  async update(id: string, values: D2dDealValues): Promise<D2dDealRecord> {
    const r = await api.put<Resp<D2dDealRecord>>(`/api/d2d/${id}`, values);
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to update deal");
    return r.data.data;
  },
};

export const money = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? "—" : `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString()}`);
