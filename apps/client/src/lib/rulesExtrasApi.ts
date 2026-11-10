import { api } from "@/lib/api";

// Rules & Data Check (Darren's Rules, Data check and Fleet audit tabs, rebuilt). Server: routes/rules.route.ts,
// lib/rulesBook.ts.

interface Envelope<T> {
  success: boolean;
  data: T;
  message?: string;
}

export interface MoneyRule {
  key: string;
  label: string;
  formula: string;
  ok: number;
  n: number;
  note?: string;
  kind: "rate" | "breaks";
  misses: number;
}

export interface CommissionRules {
  rules: MoneyRule[];
  applies: string[];
  open: string[];
  sellerFlat: number;
}

export interface CheckLine {
  key: string;
  group: string;
  level: "ok" | "warn" | "bad";
  badge: string;
  label: string;
  detail: string;
  cars: number | null;
}

export interface GroupRow {
  key: string;
  label: string;
  kind?: string;
  cars: number;
  sold: number;
  gross: number;
  gpu: number | null;
  spend?: number;
  commission?: number;
  share?: string;
}

export interface FleetCredit {
  years: number[];
  year: number;
  rows: GroupRow[];
  fleetSold: number;
  nobody: number;
}

export interface LeadSources {
  bcCars: number;
  rows: GroupRow[];
  minGpuCars: number;
  fromSheet: number;
  fromCrm: number;
  upload: { rows: number; uploadedAt: string | null; uploadedBy: string | null };
}

export interface RulesCar {
  id: string;
  vin: string;
  stock_number: string | null;
  location: string;
  channel: string;
  purchase_date: string | null;
  sale_date: string | null;
  sold_to: string | null;
  cost: number;
  sale_price: number | null;
  gross: number | null;
  days: number | null;
}

async function get<T>(url: string, params?: Record<string, unknown>): Promise<T> {
  const r = await api.get<Envelope<T>>(url, { params });
  if (!r.data.success) throw new Error(r.data.message ?? "Failed to load");
  return r.data.data;
}

export const rulesExtrasApi = {
  commission: () => get<CommissionRules>("/api/rules/commission"),
  checks: () => get<{ lines: CheckLine[]; asOf: string }>("/api/rules/checks"),
  fleetCredit: (year?: number) => get<FleetCredit>("/api/rules/fleet-credit", year ? { year } : undefined),
  leadSources: () => get<LeadSources>("/api/rules/lead-sources"),
  cars: (set: string, q = "") => get<{ total: number; cars: RulesCar[] }>("/api/rules/cars", { set, q: q || undefined }),
  async importLeadSource(file: File): Promise<{ rows: number; loaded: number; matchedCars: number }> {
    const form = new FormData();
    form.append("file", file);
    try {
      const r = await api.post<Envelope<{ rows: number; loaded: number; matchedCars: number }>>("/api/rules/lead-source/import", form);
      if (!r.data.success) throw new Error(r.data.message ?? "Upload failed");
      return r.data.data;
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      throw new Error(msg || (e instanceof Error ? e.message : "Upload failed"));
    }
  },
};
