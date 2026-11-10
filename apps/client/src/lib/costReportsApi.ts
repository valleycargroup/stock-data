import { api } from "@/lib/api";

// The Recon and Transport tabs as Darren's face had them (server: lib/costReports.ts).

interface Resp<T> {
  success: boolean;
  data: T;
  message?: string;
}

// "" = all, a market's name in lower case (Settings > Book setup), or "other"
export type Market = string;

export interface LineFilters {
  market?: Market;
  leg?: string;
  book?: string;
  month?: string;
  vendor?: string;
  what?: string;
  paid?: string;
  paidRun?: string;
  source?: string;
  vehicleId?: string;
  q?: string;
}

export interface Money {
  lines: number;
  amount: number;
}

export interface PayRuns {
  runs: { date: string; lines: number; amount: number }[];
  unpaid: Money;
  paidLines: number;
}

export interface Group {
  key: string;
  lines: number;
  amount: number;
  average: number;
}

export interface Groups {
  count: number;
  rows: Group[];
}

export interface ReconReport {
  spent: Money;
  wholesale: Money;
  retail: Money;
  carsTouched: { cars: number; perCar: number };
  sources: { sheet: number; fleetCommand: number };
  pay: PayRuns;
  monthly: { month: string; lines: number; amount: number; average: number; unpaid: number }[];
  work: Groups;
  vendors: Groups;
  heaviest: {
    vehicle_id: string;
    vin: string;
    stock_number: string | null;
    vehicle: string | null;
    market: string;
    lines: number;
    recon: number;
    total_cost: number | null;
    gross: number | null;
    sold: boolean;
  }[];
}

export interface Leg {
  loads: number;
  amount: number;
  perLoad: number;
  byMarket: { market: string; loads: number; amount: number }[];
}

export interface TransportReport {
  legs: { in: Leg; out: Leg; kick: Leg; all: Leg };
  sources: { sheet: number; fleetCommand: number };
  pay: PayRuns;
  monthly: { month: string; in: number; out: number; kick: number; all: number; loads: number }[];
  haulers: Groups;
  lanes: Groups;
}

export interface CostLine {
  id: string;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  vehicle: string | null;
  market: string;
  leg: "in" | "out" | "kick" | null;
  book: "ws" | "retail" | null;
  date: string | null;
  what: string;
  vendor: string;
  amount: number;
  check_number: string | null;
  invoice_number: string | null;
  paid_date: string | null;
  approved: boolean | null;
  source: "sheet" | "fc";
}

export interface CostLinePage {
  total: { lines: number; amount: number; cars: number };
  lines: CostLine[];
}

export interface ReconCar {
  id: string;
  vin: string;
  stock_number: string | null;
  location: string;
  channel: string;
  purchase_date: string | null;
  sale_date: string | null;
  sale_price: number | null;
  sold_to: string | null;
  cost: number;
  gross: number | null;
  recon: number;
}

const params = (f: LineFilters, extra: Record<string, number> = {}) => {
  const p: Record<string, string | number> = { ...extra };
  for (const [k, v] of Object.entries(f)) if (v) p[k] = v;
  return p;
};

async function get<T>(path: string, p: Record<string, string | number>, what: string): Promise<T> {
  const response = await api.get<Resp<T>>(path, { params: p });
  if (!response.data.success) throw new Error(response.data.message ?? `Failed to load ${what}`);
  return response.data.data;
}

export const reconReportApi = {
  report: (market: Market) => get<ReconReport>("/api/recon/report", params({ market }), "the recon report"),
  lines: (f: LineFilters, limit: number, offset: number) => get<CostLinePage>("/api/recon/lines", params(f, { limit, offset }), "recon lines"),
  cars: (market: Market, q = "") => get<{ total: number; cars: ReconCar[] }>("/api/recon/cars", { ...params({ market }), ...(q ? { q } : {}) }, "the cars"),
};

export const transportReportApi = {
  report: (market: Market) => get<TransportReport>("/api/transport/report", params({ market }), "the transport report"),
  lines: (f: LineFilters, limit: number, offset: number) => get<CostLinePage>("/api/transport/lines", params(f, { limit, offset }), "transport lines"),
};
