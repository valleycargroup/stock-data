import { api } from "@/lib/api";

// Buyers & Sellers: Darren's board and rep page (server lib/reps.ts). Pack fields only ever come back
// for admins; a rep's responses leave them out.

interface Resp<T> {
  success: boolean;
  data: T;
  message?: string;
}

async function get<T>(path: string, params?: Record<string, unknown>): Promise<T> {
  const r = await api.get<Resp<T>>(path, { params });
  if (!r.data.success) throw new Error(r.data.message ?? "Request failed");
  return r.data.data;
}

export interface RepBoardRow {
  name: string;
  bought: number;
  sold: number;
  gpuBuys: number;
  gpuBuysPack: number;
  gpuSales: number;
  gpuSalesPack: number;
  packOnBuys: number;
  open: number;
}

export interface MarketBox {
  n: number;
  gpu: number;
  gpuPack: number;
  packPer: number;
  win: number;
  winPct: number;
  winGpuPack: number;
  los: number;
  losPct: number;
  lossTot: number;
  lossPerCar: number;
}

export interface RepBoard {
  years: number[];
  year: number;
  minGpuCars: number;
  rows: RepBoardRow[];
  total: RepBoardRow;
  packNote: string;
  notOnBoard: { name: string; side: "bought" | "sold"; cars: number; gpu: number | null; why: string }[];
  market: {
    markets: { market: string; bought: MarketBox; sold: MarketBox }[];
    gap: number;
    dallasAtPhxLossRate: number;
    sameBuyer: { name: string; phoenix: number; phoenixGpuPack: number; dallas: number; dallasGpuPack: number; difference: number }[];
    minEachMarket: number;
  } | null;
}

export interface RepPage {
  years: number[];
  name: string;
  year: number;
  minGpuCars: number;
  tiles: {
    bought: { cars: number; gpu: number; gpuPack?: number };
    sold: { cars: number; gpu: number; gpuPack?: number };
    grossBuys: { gross: number; grossPack?: number; pack?: number };
    grossSales: { gross: number; grossPack?: number; pack?: number };
    open: { cars: number; atCost: number };
  };
  boxes: { key: string; level: number; label: string; estimate: boolean; cars: number; atCost: number; over60: number }[];
  commission: { paid: number; paidSides: number; due: number; dueSides: number; waiting: number; waitingSides: number };
  stillComingIn: Record<"owed" | "undelivered" | "noTitle", { cars: number; amount: number }>;
  byMarket: { market: string; bought: number; gross: number; gpu: number }[];
  byMonth: { month: number; bought: number; sold: number; gross: number; gpu: number }[];
  kicks: number;
  buybacks: number;
}

export interface ListCar {
  id: string;
  vin: string;
  stock_number: string | null;
  location: string;
  channel: string;
  purchase_date: string | null;
  sale_date: string | null;
  sold_to: string | null;
  sale_price: number | null;
  gross: number | null;
  days: number | null;
  cost: number | null;
  pack?: number;
}

export interface CarList {
  total: number;
  cars: ListCar[];
}

export interface CommImportResult {
  rowsWithVin: number;
  unmatchedVehicle: number;
  inserted: number;
  updated: number;
  removed?: number;
}

export const repsBoardApi = {
  board: (year?: number) => get<RepBoard>("/api/reps/board", { year }),
  page: (who: string, year?: number) => get<RepPage>(`/api/reps/${encodeURIComponent(who)}/page`, { year }),
  cars: (who: string, set: string, year: number, q = "") => get<CarList>("/api/reps/cars", { who, set, year, q: q || undefined }),
};
