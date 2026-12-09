import { api } from "@/lib/api";

// The dashboard-d2d package (2026-12-04): the retail back-end on the Dashboard, the standing adjustments
// (ADJ_RULES), the goodwill and assistance register (GOODWILL_TP_ASSISTANCE), the D2D deals' own transport and
// PDI (the four AUCTION_ tabs), and the settings for Darren's open questions.

interface Resp<T> {
  success: boolean;
  data: T;
  message?: string;
}

async function get<T>(url: string, params?: Record<string, unknown>, what = "Failed to load"): Promise<T> {
  const r = await api.get<Resp<T>>(url, { params });
  if (!r.data.success) throw new Error(r.data.message ?? what);
  return r.data.data;
}

async function upload<T>(url: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("file", file);
  try {
    const r = await api.post<Resp<T>>(url, form, { headers: { "Content-Type": "multipart/form-data" } });
    if (!r.data.success) throw new Error(r.data.message ?? "Upload failed");
    return r.data.data;
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    throw new Error(message || (error instanceof Error ? error.message : "Upload failed"));
  }
}

// ---------------------------------------------------------------- Dashboard: the retail back-end
export interface RetailLeg {
  cars: number;
  gross: number;
  retailTotal: number;
  retailPdi: number;
  retailGross: number;
  doc: number;
  reconFee: number;
  totalGross: number;
  workedTotalGross: number;
  retailGrossOff: number;
}
export interface DashboardRetail {
  year: number;
  units: number;
  gross: number;
  pack: number;
  backEnd: number;
  backEndParts: { retailGross: number; doc: number; reconFee: number };
  backEndCars: number;
  gpu: number;
  gpuBackEnd: number;
  gpuBoth: number;
  backEndPerCar: number;
  packPerCar: number;
  leg: RetailLeg | null;
  bookGross: number; // the Gross tile's figure
  bookGpu: number;
  retailPdiInBookGross: number; // retail PDI lines the book's gross already takes off the retail cars (put back in their wholesale leg)
  anyRetailInBook: boolean;
}
export const retailApi = {
  get: (year: number) => get<DashboardRetail>("/api/dashboard/retail", { year }, "Failed to load the retail figures"),
};

// ---------------------------------------------------------------- standing adjustments (ADJ_RULES) and the per-car band
export type AdjHits = "gross" | "fees";
export interface AdjRuleView {
  id: string;
  dealer: string;
  type: string;
  amount: number;
  against: string | null;
  hits: AdjHits;
  whenBuyFee: number | null;
  from: string | null;
  to: string | null;
  note: string | null;
  cars: number;
  total: number;
  list: { id: string; stock: string; vin: string; saleDate: string | null; buyFee: number }[];
}
export interface AdjRulesView {
  rules: AdjRuleView[];
  cars: number;
  total: number;
  uploadedAt: string | null;
  uploadedBy: string | null;
  fees: { cars: number; given: number; collected: number; kept: number };
  outside: { cars: number; amount: number };
}
export interface AdjRulesUpload {
  rows: number;
  loaded: number;
  skipped: string[];
  carsHit: number;
  total: number;
}
export interface CarAdjustmentLine {
  what: string;
  who: string | null;
  company: string | null;
  amount: number;
  hits: AdjHits;
  source: string;
  note: string | null;
}
export interface CarAdjustments {
  id: string;
  lines: CarAdjustmentLine[];
  after: {
    gross: number | null;
    outComm: number;
    grossAdj: number | null;
    sellerFlat: number;
    splitBase: number | null;
    buyerRule: number | null;
    buyerKeyed: number | null;
    gap: number | null;
    buyFee: number;
    feeGive: number;
    feeKept: number;
  } | null;
  register?: { unmatched: number };
}
// ---------------------------------------------------------------- the goodwill and assistance list (GOODWILL_TP_ASSISTANCE)
export interface GoodwillRow {
  id: string;
  vin: string | null;
  stock: string | null;
  vehicle: string | null;
  type: string;
  amount: number;
  against: string | null;
  who: string | null;
  company: string | null;
  date: string | null;
  paid: string | null;
  note: string | null;
  deal: string | null;
  car: string | null;
  landsOn: string | null;
  why: string | null;
}
export interface GoodwillView {
  rows: GoodwillRow[];
  onDeals: { rows: number; total: number };
  onCars: { rows: number; total: number };
  unmatched: { rows: number; total: number };
  uploadedAt: string | null;
  uploadedBy: string | null;
}
export interface GoodwillUpload {
  rows: number;
  loaded: number;
  skipped: string[];
  onDeals: number;
  onCars: number;
  unmatched: number;
}
export const goodwillApi = {
  get: () => get<GoodwillView>("/api/adjustments/goodwill", undefined, "Failed to load the goodwill and assistance list"),
  upload: (file: File) => upload<GoodwillUpload>("/api/adjustments/goodwill/import", file),
};

// ---------------------------------------------------------------- the D2D deals' own transport and PDI (AUCTION_ tabs)
export type D2dCostKind = "in_trans" | "out_trans" | "kick_trans" | "pdi";
export interface D2dCostsView {
  counted: boolean;
  sheets: { kind: D2dCostKind; tab: string; lines: number; total: number; unmatched: number; uploadedAt: string | null }[];
  lines: {
    id: string;
    kind: D2dCostKind;
    stock: string | null;
    vin: string | null;
    description: string | null;
    amount: number;
    vendor: string | null;
    check: string | null;
    date: string | null;
    invoice: string | null;
    deal: string | null;
    landsOn: string | null;
    why: string | null;
  }[];
}
export interface D2dCostsUpload {
  tab: string;
  rows: number;
  loaded: number;
  skipped: string[];
  matched: number;
  unmatched: string[];
  total: number;
}
export const d2dCostsApi = {
  get: () => get<D2dCostsView>("/api/adjustments/d2d-costs", undefined, "Failed to load the D2D transport and PDI"),
  upload: (kind: D2dCostKind) => (file: File) => upload<D2dCostsUpload>(`/api/adjustments/d2d-costs/${kind}/import`, file),
};

// ---------------------------------------------------------------- Settings > How the book decides
export interface DecisionSetting {
  name: string;
  key: string;
  label: string;
  explain: string;
  value: boolean | number;
  default: boolean | number;
}
export const decisionsApi = {
  list: () => get<DecisionSetting[]>("/api/settings/decisions", undefined, "Failed to load the settings"),
  async save(setting: string, enabled: boolean) {
    const r = await api.put<Resp<null>>("/api/settings/decisions", { setting, enabled });
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to save");
  },
};

export const adjustmentsApi = {
  rules: () => get<AdjRulesView>("/api/adjustments/rules", undefined, "Failed to load the standing adjustments"),
  uploadRules: (file: File) => upload<AdjRulesUpload>("/api/adjustments/rules/import", file),
  vehicle: (id: string) => get<CarAdjustments>(`/api/adjustments/vehicle/${id}`, undefined, "Failed to load the car's adjustments"),
};
