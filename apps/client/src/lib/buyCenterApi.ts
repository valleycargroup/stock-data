import { api } from "@/lib/api";
import type { CarList } from "@/lib/repsApi";

// Buy Center: Darren's board, person page and hand entry of a single commission (server lib/buyCenter.ts).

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

export interface ChannelCell {
  cars: number;
  gpu: number | null;
}

export interface BcBoardRow {
  name: string;
  cars: number;
  gross: number;
  gpu: number;
  gpuPack: number;
  pack: number;
  regular: ChannelCell;
  fleet: ChannelCell;
  driveway: ChannelCell;
  commission: number;
}

export interface BcBoard {
  years: number[];
  year: number;
  minCars: number;
  rows: BcBoardRow[];
  total: BcBoardRow;
  personCarLines: number;
  provenance: { linesInBook: number; excluded: number; excludedNames: string[]; otherYear: number; counted: number; heldOff: number; heldOffCars: number };
  coverage: { named: number; bcCars: number };
}

export interface BcLine {
  id: string;
  amount: number;
  paid_at: string | null;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  purchase_date: string | null;
  sale_date: string | null;
  paid_for: boolean;
  added_by: string | null;
  added_at: string | null;
  note: string | null;
}

export interface BcPerson {
  years: number[];
  name: string;
  year: number;
  onBoard: boolean;
  tiles: {
    cars: number;
    gross: number;
    gpu: number;
    gpuPack: number;
    pack: number;
    commission: number;
    monthToDate: { month: number; cars: number; gpu: number | null; lastSale: string | null };
  };
  byMonth: { month: number; cars: number; gross: number; gpu: number }[];
  ladder: { month: number; cars: number; pays: number }[];
  lines: BcLine[];
}

export interface EntryCar {
  id: string;
  vin: string;
  stock_number: string | null;
  channel: string | null;
  purchase_date: string | null;
  sale_date: string | null;
  crm_buyer?: string | null; // the buyer the CRM names on the car
  // what Settings > Book setup > Buy Center commission pays on the car (empty: not Buy Center, or not in the CRM)
  rate_kind?: string | null;
  existing_lines?: { person: string; amount: number; paid: boolean; typed: boolean }[]; // Buy Center lines already on the car
  crm_people?: { role: "buyer" | "booker" | "searcher" | "agent"; name: string }[]; // who the CRM names on the car
  rate_lines?: { person: string; parts: string[]; amount: number }[];
}

export interface UnsoldBcLine {
  id: string;
  person: string;
  amount: number;
  paid_at: string | null;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  channel: string | null;
  purchase_date: string | null;
  paid_for: boolean;
  added_by: string | null;
  note: string | null;
  added_at: string | null;
}

export const bcBoardApi = {
  unsoldLines: () => get<UnsoldBcLine[]>("/api/buy-center/unsold-lines"),
  board: (year?: number) => get<BcBoard>("/api/buy-center/board", { year }),
  person: (name: string, year?: number) => get<BcPerson>(`/api/buy-center/${encodeURIComponent(name)}/page`, { year }),
  cars: (who: string, set: string, year: number, q = "") => get<CarList>("/api/buy-center/cars", { who, set, year, q: q || undefined }),
  findCar: (q: string) => get<EntryCar[]>("/api/buy-center/entry/car", { q }),
  names: () => get<string[]>("/api/buy-center/entry/names"),
  async addEntry(body: { vehicleId: string; person: string; amount: number; paidAt: string | null; note: string | null; addAnother?: boolean }) {
    try {
      const r = await api.post<Resp<{ id: string; person: string; updated: { from: number } | null }>>("/api/buy-center/entry", body);
      if (!r.data.success) throw new Error(r.data.message ?? "Failed to save");
      return r.data.data;
    } catch (e: any) {
      throw new Error(e?.response?.data?.message || e?.message || "Failed to save");
    }
  },
  async removeEntry(id: string) {
    try {
      await api.delete(`/api/buy-center/entry/${id}`);
    } catch (e: any) {
      throw new Error(e?.response?.data?.message || e?.message || "Failed to remove");
    }
  },
};
