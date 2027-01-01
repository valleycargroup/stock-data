import axios from "axios";

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
});

const TOKEN_STORAGE_KEY = "stockdata_token";

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  // the page the person is on, for Activity ("last seen on Dashboard")
  config.headers["X-Stock-Data-Page"] = window.location.pathname;
  return config;
});

let leavingForSignIn = false;

// A refusal or a wrong password should read as the server's own words ("Not permitted", "Invalid email or
// password"), not "Request failed with status code 403". Every page shows error.message, so it is swapped here.
// Every upload's answer carries its import report ({ reportId, reportSheet, reportCounts }): announced to the
// banner at the top of the app (components/layout/ImportReportBanner.tsx), whichever page the upload was on.
export const IMPORT_REPORT_EVENT = "stockdata:import-report";
api.interceptors.response.use(
  (response) => {
    const body = response?.data;
    const d = body && typeof body === "object" ? (body.data && typeof body.data === "object" && "reportSheet" in body.data ? body.data : "reportSheet" in body ? body : null) : null;
    if (d && d.reportSheet) {
      window.dispatchEvent(new CustomEvent(IMPORT_REPORT_EVENT, { detail: { reportId: d.reportId, reportSheet: d.reportSheet, reportCounts: d.reportCounts } }));
    }
    return response;
  },
  (error) => {
    const message = error?.response?.data?.message;
    if (typeof message === "string" && message.trim() && error instanceof Error) error.message = message;
    // Settings > Users: a person turned off, or a session ended by a password reset / change, is answered 401
    // on every call. Drop the session and go to the sign-in page, which shows why (not on the sign-in or
    // change-password calls themselves, whose refusals are shown where they happen).
    const url = String(error?.config?.url ?? "");
    if (error?.response?.status === 401 && localStorage.getItem(TOKEN_STORAGE_KEY) && !/\/api\/auth\/(login|password|options|forgot|reset|dev\/)/.test(url)) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      try {
        sessionStorage.setItem(SIGNED_OUT_KEY, typeof message === "string" && message.trim() ? message : "Your session has ended. Sign in again.");
      } catch {
        /* private window: the sign-in page just shows no reason */
      }
      // once: several calls refused together must not each start a load of the sign-in page
      if (window.location.pathname !== "/login" && !leavingForSignIn) {
        leavingForSignIn = true;
        window.location.assign("/login");
      }
    }
    return Promise.reject(error);
  },
);

// why the last session ended (shown once on the sign-in page)
export const SIGNED_OUT_KEY = "stockdata_signed_out";

// The person's access group key (Settings > Access). The built-in ones are full_admin, tech_support, wholesale_rep,
// admin_title, transportation and d2d_admin; Tech Support can add more. Pages never decide anything on it: they ask
// can(user, "<permission>") (apps/server/src/lib/permissions.ts has the list).
export type Role = string;

export interface AuthUser {
  id: string;
  email: string;
  full_name: string | null;
  role: Role;
  staff_id?: string | null;
  group_label?: string;
  // what this person may do: their group's permissions + extra ones − ones taken away (Tech Support: all)
  permissions?: string[];
  permission_sources?: Record<string, "tech_support" | "group" | "grant">;
  // signed in with a temporary password (new person, reset): only the change-password screen until it is changed
  must_change_password?: boolean;
}

// Whether the signed-in person has a permission (the server checks it too; this only decides what is shown)
export const can = (user: AuthUser | null | undefined, key: string): boolean => !!user?.permissions?.includes(key);
// Question and troubleshooting boxes (names / logins to check, unmatched lines, cars to confirm) are for Tech Support
// only, whatever other permissions a person has (Michael 2026-12-15)
export const isTechSupport = (user: AuthUser | null | undefined): boolean => user?.role === "tech_support";

export const authApi = {
  tokenStorageKey: TOKEN_STORAGE_KEY,
  async login(email: string, password: string): Promise<{ token: string; user: AuthUser }> {
    const response = await api.post<{ success: boolean; data: { token: string; user: AuthUser }; message?: string }>(
      "/api/auth/login",
      { email, password },
    );
    if (!response.data.success) throw new Error(response.data.message ?? "Login failed");
    return response.data.data;
  },
  async me(): Promise<AuthUser> {
    const response = await api.get<{ success: boolean; data: AuthUser; message?: string }>("/api/auth/me");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load current user");
    return response.data.data;
  },
  // Forgot password (no session)
  async options(): Promise<{ forgotPassword: boolean }> {
    const response = await api.get<{ success: boolean; data: { forgotPassword: boolean } }>("/api/auth/options");
    return response.data.data;
  },
  async forgotPassword(email: string): Promise<void> {
    await api.post("/api/auth/forgot", { email });
  },
  async resetPassword(code: string, next: string): Promise<void> {
    await api.post("/api/auth/reset", { code, next });
  },
  // Change my password / the forced change: ends every other session and hands back a new one for this browser
  async changePassword(current: string, next: string): Promise<{ token: string; user: AuthUser }> {
    const response = await api.post<{ success: boolean; data: { token: string; user: AuthUser }; message?: string }>("/api/auth/password", { current, next });
    if (!response.data.success) throw new Error(response.data.message ?? "Could not change the password");
    return response.data.data;
  },
};

export interface Vehicle {
  id: string;
  vin: string;
  stock_number: string | null;
  location: string | null;
  channel: string | null;
  origin: string | null;
  purchase_price: string | null;
  purchase_date: string | null;
  pack_amount: string | null;
  pack_override: boolean;
  sale_price: string | null;
  sale_date: string | null;
  title_status: string | null;
  // the sheet's BUY FEE or the Auction's; taken off gross
  buy_fee?: string | null;
  // the fee paid to an auction when we bought the car; counted in total cost while Settings > Book Rules says so
  auction_fee?: string | null;
  created_at: string;
  updated_at: string;
}

export interface VehicleCostLine {
  id: string;
  vehicle_id: string;
  payment_id: string | null;
  cost_type:
    | "recon"
    | "transport_in"
    | "transport_out"
    | "buy_center_comm"
    | "wholesale_comm"
    | "pdi"
    | "retail_pdi"
    | "auction_pdi"
    | "other";
  description: string | null;
  amount: string;
  vendor: string | null;
  invoice_number: string | null;
  line_date: string | null;
  source_event_id: string | null; // "fc:..." Fleet Command, "hand:..." added on the car's page, none: a cost sheet upload
  created_at: string;
  check_number?: string | null;
  paid_date?: string | null;
  approved?: boolean | null;
}

// A cost line typed in on the car's page (what the sheet's PDI / RETAIL PDI / IN / OUT / KICKED TRANS tabs hold)
export type CostLineKind = "pdi" | "retail_pdi" | "transport_in" | "transport_out" | "kicked";
export interface CostLineEntry {
  kind: CostLineKind;
  amount: number;
  line_date?: string | null;
  vendor?: string | null;
  invoice_number?: string | null;
  description?: string | null;
  check_number?: string | null;
  paid_date?: string | null;
}
export const costLinesApi = {
  async add(vehicleId: string, entry: CostLineEntry): Promise<{ fleetCommandHas: boolean }> {
    const r = await api.post<ApiResponse<{ fleetCommandHas: boolean }>>(`/api/vehicles/${vehicleId}/cost-lines`, entry);
    return r.data.data;
  },
  async update(vehicleId: string, lineId: string, entry: CostLineEntry): Promise<void> {
    await api.put(`/api/vehicles/${vehicleId}/cost-lines/${lineId}`, entry);
  },
  async remove(vehicleId: string, lineId: string): Promise<void> {
    await api.delete(`/api/vehicles/${vehicleId}/cost-lines/${lineId}`);
  },
};

export interface VehicleCommission {
  id: string;
  vehicle_id: string;
  payment_id: string | null;
  commission_type: "booker" | "bc_buyer" | "wholesale_buyer" | "wholesale_seller" | "d2d_rep";
  staff_id: string;
  amount: string;
  eligible_at: string | null;
  paid_at: string | null;
  created_at: string;
  // where the line stands with Payroll, worked out by the pay run's own lanes and gates (car page)
  pay_status?: "paid" | "ready" | "waiting" | "no_lane" | null;
  pay_status_date?: string | null;
  pay_status_note?: string | null;
  how?: string | null; // how the line was worked out (Settings > Book Rules (Payroll): shown or hidden)
  typed_wholesale?: boolean; // a wholesale line typed in by hand on the car page (can be removed while unpaid)
}

export interface VehicleOverride {
  field: string;
  set_by: string | null;
  set_at: string;
  reason: string | null;
}
export interface VehicleDetail extends Vehicle {
  costLines: VehicleCostLine[];
  commissions: VehicleCommission[];
  commissionsHidden?: boolean; // this person may not see who is paid what on the car
  overrides?: VehicleOverride[]; // fields set as an override (nothing writes over them)
  // where each field's value came from: crm / auction / fleet_command / quickbooks / csv (the sheet) / hand / override
  owners?: Record<string, string>;
  typedBy?: Record<string, string>; // fields a person typed that need a reason to change: "typed by Pam Smith on 12/28/2026"
  addedBy?: { typed: string | null } | null; // a car added by hand: the same, for fields with no record of their own
}

export interface SheetViewSettings {
  hidden: string[];
  pin: boolean;
}
// The Sheet view (GET /api/vehicles/sheet-view): every car in the STOCK DATA sheet's own columns
export type ViewColumnType = "text" | "date" | "money" | "number" | "flag";
export interface ViewColumn {
  key: string;
  heading: string;
  type: ViewColumnType;
  worked?: boolean;
  note?: string;
  field?: string; // the car's own field, when the cell can be typed over in the view
}
export interface ViewRow {
  id: string;
  v: Record<string, string | number | null>;
  sheet: { total_cost: number | null; gross: number | null; net: number | null };
}

export interface VehicleListMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface VehicleListQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  location?: string;
  channel?: string;
  title_status?: string;
}

export interface VehicleFormValues {
  vin: string;
  stock_number?: string | null;
  location?: string | null;
  channel?: string | null;
  origin?: string | null;
  purchase_price?: number | null;
  purchase_date?: string | null;
  pack_amount?: number | null;
  pack_override?: boolean;
  sale_price?: number | null;
  sale_date?: string | null;
  title_status?: string | null;
  auction_fee?: number | null; // edit only, "Edit the auction fee paid"
}

interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
}

async function uploadCsv<T>(path: string, file: File): Promise<T> {
  const formData = new FormData();
  formData.append("file", file);
  const response = await api.post<ApiResponse<T>>(path, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  if (!response.data.success) throw new Error(response.data.message ?? "Import failed");
  return response.data.data;
}

interface VehicleListResponse {
  success: boolean;
  data: Vehicle[];
  meta: VehicleListMeta;
  message?: string;
}

export interface ChannelMixEntry {
  channel: string;
  units: number;
}

export interface MonthlyGpuEntry {
  month: string; // "YYYY-MM"
  units: number;
  gpu: number;
}

export interface DashboardSummary {
  years: number[];
  year: number | null;
  units: number;
  revenue: number;
  gross: number;
  grossPack: number;
  gpu: number;
  gpuPack: number;
  channelMix: ChannelMixEntry[];
  monthlyGpu: MonthlyGpuEntry[];
  unsoldCount: number;
  unsoldCost: number;
}

export const dashboardApi = {
  async summary(year?: number): Promise<DashboardSummary> {
    const response = await api.get<ApiResponse<DashboardSummary>>("/api/dashboard/summary", {
      params: year ? { year } : undefined,
    });
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load dashboard");
    return response.data.data;
  },
};

export interface RepLeaderboardEntry {
  staff_id: string;
  buyerCount: number;
  buyerTotal: number;
  sellerCount: number;
  sellerTotal: number;
  totalCommission: number;
  totalUnits: number;
}

export interface RepCommissionLine {
  id: string;
  commission_type: "wholesale_buyer" | "wholesale_seller";
  amount: string;
  paid_at: string | null;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  sale_price: string | null;
  sale_date: string | null;
}

export interface RepDetail {
  staff_id: string;
  lines: RepCommissionLine[];
}

export interface WholesaleCommResult {
  rowsWithVin: number;
  unmatchedVehicle: number;
  inserted: number;
  updated: number;
}

export const repsApi = {
  async list(): Promise<RepLeaderboardEntry[]> {
    const response = await api.get<ApiResponse<RepLeaderboardEntry[]>>("/api/reps");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load reps");
    return response.data.data;
  },
  async get(staffId: string): Promise<RepDetail> {
    const response = await api.get<ApiResponse<RepDetail>>(`/api/reps/${encodeURIComponent(staffId)}`);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load rep");
    return response.data.data;
  },
  async import(file: File): Promise<WholesaleCommResult> {
    return uploadCsv("/api/reps/import", file);
  },
};

export interface BuyCenterLeaderboardEntry {
  staff_id: string;
  count: number;
  total: number;
}

export interface BuyCenterCommissionLine {
  id: string;
  amount: string;
  paid_at: string | null;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  purchase_date: string | null;
}

export interface BuyCenterDetail {
  staff_id: string;
  lines: BuyCenterCommissionLine[];
}

export interface BuyCenterCommResult {
  rawRows: number;
  validRows: number;
  unmatchedVehicle: number;
  inserted: number;
  skippedDuplicate: number;
  replaced: number;
  // how rows found their car (VIN first, stock number as the backup) and the stock numbers that could be more than one car
  matchedBy?: { vin: number; stock: number; stockFromVin: number };
  ambiguousStock?: number;
  setAsideForFleetCommand?: number;
}

export const buyCenterApi = {
  async list(): Promise<BuyCenterLeaderboardEntry[]> {
    const response = await api.get<ApiResponse<BuyCenterLeaderboardEntry[]>>("/api/buy-center");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load buy center commissions");
    return response.data.data;
  },
  async get(staffId: string): Promise<BuyCenterDetail> {
    const response = await api.get<ApiResponse<BuyCenterDetail>>(`/api/buy-center/${encodeURIComponent(staffId)}`);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load buy center rep");
    return response.data.data;
  },
  async import(file: File): Promise<BuyCenterCommResult> {
    return uploadCsv("/api/buy-center/import", file);
  },
};

export interface PayrollSummaryEntry {
  staff_id: string;
  earned: number;
  paid: number;
  due: number;
  waiting: number;
}

export const payrollApi = {
  async summary(): Promise<PayrollSummaryEntry[]> {
    const response = await api.get<ApiResponse<PayrollSummaryEntry[]>>("/api/payroll/summary");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load payroll summary");
    return response.data.data;
  },
};

export interface ReconTotal {
  cost_type: string;
  total: number;
  count: number;
}

export interface ReconVendor {
  vendor: string;
  total: number;
  count: number;
}

export interface ReconMonthly {
  month: string;
  total: number;
}

export interface ReconHeaviest {
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  total: number;
  count: number;
}

export interface ReconSummary {
  totals: ReconTotal[];
  byVendor: ReconVendor[];
  monthly: ReconMonthly[];
  heaviest: ReconHeaviest[];
}

export interface CostLineResult {
  feed: string;
  rawRows: number;
  validRows: number;
  unmatchedVehicle: number;
  inserted: number;
  skippedDuplicate: number;
  replaced: number;
  // how rows found their car (VIN first, stock number as the backup) and the stock numbers that could be more than one car
  matchedBy?: { vin: number; stock: number; stockFromVin: number };
  ambiguousStock?: number;
  setAsideForFleetCommand?: number;
}

export const reconApi = {
  async summary(): Promise<ReconSummary> {
    const response = await api.get<ApiResponse<ReconSummary>>("/api/recon/summary");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load recon summary");
    return response.data.data;
  },
  async importPdi(file: File): Promise<CostLineResult> {
    return uploadCsv("/api/recon/import/pdi", file);
  },
  async importRetailPdi(file: File): Promise<CostLineResult> {
    return uploadCsv("/api/recon/import/retail_pdi", file);
  },
};

export interface TransportLocationBreakdown {
  location: string;
  total: number;
  count: number;
}

export interface TransportBookSummary {
  total: number;
  count: number;
  byLocation: TransportLocationBreakdown[];
}

export interface TransportSummary {
  in: TransportBookSummary;
  out: TransportBookSummary;
  kicked: TransportBookSummary;
}

export const transportApi = {
  async summary(): Promise<TransportSummary> {
    const response = await api.get<ApiResponse<TransportSummary>>("/api/transport/summary");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load transport summary");
    return response.data.data;
  },
  async importIn(file: File): Promise<CostLineResult> {
    return uploadCsv("/api/transport/import/transport_in", file);
  },
  async importOut(file: File): Promise<CostLineResult> {
    return uploadCsv("/api/transport/import/transport_out", file);
  },
  async importKicked(file: File): Promise<CostLineResult> {
    return uploadCsv("/api/transport/import/kicked_trans", file);
  },
};

export interface DealerSummaryEntry {
  dealer: string;
  count: number;
  total: number;
  fullyExposedCount: number;
}

export interface DealersSummary {
  dealers: DealerSummaryEntry[];
  totalReceivable: number;
  totalVehicles: number;
  dealerCount: number;
}

export interface DealerVehicle {
  id: string;
  vin: string;
  stock_number: string | null;
  sale_price: string;
  sale_date: string | null;
  delivered_at: string | null;
  title_status: string | null;
}

export interface DealerDetail {
  dealer: string;
  vehicles: DealerVehicle[];
}

export const dealersApi = {
  async summary(): Promise<DealersSummary> {
    const response = await api.get<ApiResponse<DealersSummary>>("/api/dealers/summary");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load dealers summary");
    return response.data.data;
  },
  async get(dealer: string): Promise<DealerDetail> {
    const response = await api.get<ApiResponse<DealerDetail>>(`/api/dealers/${encodeURIComponent(dealer)}`);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load dealer");
    return response.data.data;
  },
};

export interface D2dDeal {
  id: string;
  vin: string;
  stock_number: string | null;
  enter_date: string | null;
  seller: string | null;
  sold_to: string | null;
  sale_date: string | null;
  vehicle_price: string | null;
  sale_fee: string | null;
  buy_fee: string | null;
  gross: string | null;
  net: string | null;
  goodwill: string | null;
  // filled in from the Auction feed (the summary list only)
  from_auction?: boolean;
}

export interface D2dDealFormValues {
  vin: string;
  stock_number?: string | null;
  enter_date?: string | null;
  sale_date?: string | null;
  seller?: string | null;
  sold_to?: string | null;
  vehicle_price?: number | null;
  sale_fee?: number | null;
  buy_fee?: number | null;
  gross?: number | null;
  net?: number | null;
  goodwill?: number | null;
}

export interface D2dMonthly {
  month: string;
  count: number;
  saleFee: number;
  buyFee: number;
}

export interface D2dImportResult {
  rawRows: number;
  withVin: number;
  inserted: number;
  updated: number;
}

export interface D2dSummary {
  dealCount: number;
  totalSaleFee: number;
  totalBuyFee: number;
  totalGoodwill: number;
  monthly: D2dMonthly[];
  deals: D2dDeal[];
  fromAuctionMissingFee?: number;
}

export const d2dApi = {
  async summary(): Promise<D2dSummary> {
    const response = await api.get<ApiResponse<D2dSummary>>("/api/d2d/summary");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load D2D summary");
    return response.data.data;
  },
  async get(id: string): Promise<D2dDeal> {
    const response = await api.get<ApiResponse<D2dDeal>>(`/api/d2d/${id}`);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load deal");
    return response.data.data;
  },
  async create(payload: D2dDealFormValues): Promise<D2dDeal> {
    const response = await api.post<ApiResponse<D2dDeal>>("/api/d2d", payload);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to create deal");
    return response.data.data;
  },
  async update(id: string, payload: Partial<D2dDealFormValues>): Promise<D2dDeal> {
    const response = await api.put<ApiResponse<D2dDeal>>(`/api/d2d/${id}`, payload);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to update deal");
    return response.data.data;
  },
  async import(file: File): Promise<D2dImportResult> {
    return uploadCsv("/api/d2d/import", file);
  },
};

export interface TitleFeedResult {
  rawRows: number;
  withVin: number;
  matched: number;
  // In-house feed only: certificates that went to a buyback (VIN+"BB") row
  // rather than the original sold row.
  sentToBuybackRow?: number;
}

export interface TitlesCounts {
  shipped: number;
  present: number;
  inHouse: number;
  owed: number;
}

export interface TitleOwedEntry {
  id: string;
  vin: string;
  stock_number: string | null;
  sale_date: string | null;
  title_status: string | null;
}

export interface TitlesSummary {
  counts: TitlesCounts;
  totalSold: number;
  owed: TitleOwedEntry[];
}

export interface VehicleTitleInfo {
  id: string;
  vin: string;
  stock_number: string | null;
  sale_date: string | null;
  title_status: string | null;
  title_shipped_at: string | null;
  title_sent_at?: string | null;
  title_present_at: string | null;
  title_number: string | null;
  title_state: string | null;
  title_notes: string | null;
}

// Confirmed with Darren 2026-09-29 (Jira VB-831) - mirrors the server's
// title.schema.ts TITLE_STATUSES exactly.
export const TITLE_STATUSES = ["In Transit", "In House", "Clear"] as const;
export type TitleStatus = (typeof TITLE_STATUSES)[number];

export interface TitleUpdateValues {
  title_status?: TitleStatus | null;
  title_shipped_at?: string | null;
  title_sent_at?: string | null;
  title_present_at?: string | null;
  title_number?: string | null;
  title_state?: string | null;
  title_notes?: string | null;
}

export const titlesApi = {
  async summary(): Promise<TitlesSummary> {
    const response = await api.get<ApiResponse<TitlesSummary>>("/api/titles/summary");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load titles summary");
    return response.data.data;
  },
  async search(query: string): Promise<VehicleTitleInfo[]> {
    const response = await api.get<ApiResponse<VehicleTitleInfo[]>>(`/api/titles/search/${encodeURIComponent(query)}`);
    if (!response.data.success) throw new Error(response.data.message ?? "Search failed");
    return response.data.data;
  },
  async get(id: string): Promise<VehicleTitleInfo> {
    const response = await api.get<ApiResponse<VehicleTitleInfo>>(`/api/titles/${id}`);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load vehicle");
    return response.data.data;
  },
  async update(id: string, payload: TitleUpdateValues): Promise<VehicleTitleInfo> {
    const response = await api.put<ApiResponse<VehicleTitleInfo>>(`/api/titles/${id}`, payload);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to update title info");
    return response.data.data;
  },
  async importShipped(file: File): Promise<TitleFeedResult> {
    return uploadCsv("/api/titles/import/shipped", file);
  },
  async importPresent(file: File): Promise<TitleFeedResult> {
    return uploadCsv("/api/titles/import/present", file);
  },
  async importInHouse(file: File): Promise<TitleFeedResult> {
    return uploadCsv("/api/titles/import/in-house", file);
  },
};

export interface DrivewayChaseEntry {
  id: string;
  vin: string;
  sold_date: string | null;
  year: string | null;
  make: string | null;
  model: string | null;
  seller: string | null;
  marked_delivered: boolean;
  book_delivered_at: string | null;
}

export interface DrivewaySummary {
  totalRegisterRows: number;
  chaseListCount: number;
  chaseList: DrivewayChaseEntry[];
  falsePositiveCount: number;
}

export interface DrivewayImportResult {
  rawRows: number;
  withVin: number;
  inserted: number;
  updated: number;
}

export const drivewayApi = {
  async summary(): Promise<DrivewaySummary> {
    const response = await api.get<ApiResponse<DrivewaySummary>>("/api/driveway/summary");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load driveway summary");
    return response.data.data;
  },
  async import(file: File): Promise<DrivewayImportResult> {
    return uploadCsv("/api/driveway/import", file);
  },
};

export interface BankAccount {
  id: string;
  entity: string | null;
  bank: string | null;
  account_name: string | null;
  purpose: string | null;
  last_four: string | null;
  active: boolean;
}

export interface CfasBalanceEntry {
  account: string;
  balance: number;
  balance_date: string;
  source: string | null;
  purpose: string | null;
  isDeposit: boolean;
}

export interface AccountsSummary {
  accounts: BankAccount[];
  latestBalances: CfasBalanceEntry[];
  // Balances only - deposit lines are excluded (see depositTotal).
  totalCash: number;
  depositTotal: number;
  cfasCash: number;
  asOf: string | null;
}

export interface BankAccountsImportResult {
  accountsReplaced: number;
}

export interface CfasBalancesImportResult {
  rawRows: number;
  validRows: number;
  inserted: number;
  updated: number;
}

export interface CfasFeedImportResult {
  rawRows: number;
  loaded: number;
  replaced: number;
}

export interface CfasFill {
  stock: string;
  vin: string;
  date: string;
  amount: number;
  how: string | null;
  source: string | null;
}

export interface CfasDay {
  date: string;
  cash: number;
  // reported: a balance was sent that day. carried: taken from the next
  // file (or the last one at the live edge). unknown: before any file.
  state: "reported" | "carried" | "unknown";
  carriedFrom: string | null;
  inventory: number;
  base: number;
  interest: number;
}

export interface CfasMonth {
  month: string;
  days: number;
  daysInMonth: number;
  avgCash: number;
  avgInventory: number;
  avgBase: number;
  open: number;
  close: number;
  peak: number;
  interest: number;
  draws: number;
  drawAmount: number;
  daysWithoutBalance: number;
  unknownDays: number;
}

export interface CfasSwing {
  date: string;
  since: string;
  days: number;
  cashChange: number;
  repaid: number;
  drawn: number;
  capital: number;
  unexplained: number;
  repaidCars: string[];
  drawnCars: string[];
  capitalNote: string;
}

export interface CfasInterest {
  live: boolean;
  rate: number;
  start: string;
  through: string | null;
  totalInterest: number;
  openCars: number;
  openAmount: number;
  cash: number;
  base: number;
  carriedDays: number;
  unknownDays: number;
  months: CfasMonth[];
  daily: CfasDay[];
  swings: CfasSwing[];
  fundedFromRegister: CfasFill[];
  settledFromRegister: CfasFill[];
  capital: { date: string; amount: number; account: string | null; who: string | null; note: string | null }[];
}

export const accountsApi = {
  async cfasInterest(): Promise<CfasInterest> {
    const response = await api.get<ApiResponse<CfasInterest>>("/api/accounts/cfas-interest");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load CFAS interest");
    return response.data.data;
  },
  async importCfasFunded(file: File): Promise<CfasFeedImportResult> {
    return uploadCsv("/api/accounts/import/cfas-funded", file);
  },
  async importCfasSettled(file: File): Promise<CfasFeedImportResult> {
    return uploadCsv("/api/accounts/import/cfas-settled", file);
  },
  async importCfasCapital(file: File): Promise<CfasFeedImportResult> {
    return uploadCsv("/api/accounts/import/cfas-capital", file);
  },
  async summary(): Promise<AccountsSummary> {
    const response = await api.get<ApiResponse<AccountsSummary>>("/api/accounts/summary");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load accounts summary");
    return response.data.data;
  },
  async importBankAccounts(file: File): Promise<BankAccountsImportResult> {
    return uploadCsv("/api/accounts/import/bank-accounts", file);
  },
  async importCfasBalances(file: File): Promise<CfasBalancesImportResult> {
    return uploadCsv("/api/accounts/import/cfas-balances", file);
  },
};

export interface FeedDifference {
  vin: string;
  stock: string | null;
  book: string;
  fleetCommand: string;
  owner?: string;
}

// VB-811: a feed's pause switch (lib/feedPause.ts on the server)
export interface PauseState {
  paused: boolean;
  changedBy: string | null;
  changedAt: string | null;
}

async function setFeedPaused(path: string, paused: boolean): Promise<PauseState> {
  try {
    const response = await api.post<ApiResponse<PauseState>>(`${path}/pause`, { paused });
    return response.data.data;
  } catch (error) {
    throw reasonFrom(error, "Could not change the pause switch");
  }
}

// VB-811: the apps' "something changed" pings (lib/feedPings.ts on the server)
export interface PingStatus {
  keyConfigured: boolean;
  delaySeconds: number;
  waiting: boolean;
  lastPingAt: string | null;
  lastPingReason: string | null;
  lastPulledFromPingAt: string | null;
}

// VB-811: a value a feed wrote into the book (lib/vehicleChanges.ts on the server)
export interface FeedChangeRow {
  vin: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  changedAt: string;
}

export interface CameBack {
  baseVin: string;
  stock: string | null;
  dealer: string | null;
  soldDate: string | null;
  kickedDate: string | null;
  reason: string | null;
  // buyback: the dealer had paid us, so we paid them back. kick: they had not.
  kind: "buyback" | "kick";
  // fleet_command: entered with Fleet Command's Kicked / Buyback button. paid_date: worked out from the book.
  kindFrom: "fleet_command" | "paid_date";
  backOnGroundDate: string | null;
  delivered: boolean;
  dealerPaid: string | null;
  salePrice: number | null;
  backOnGround: boolean | null;
  buybackVin: string | null;
  next: "done" | "none" | "create" | "waiting" | "check";
}

export interface FleetCommandSummary {
  ping?: PingStatus;
  pause?: PauseState;
  status: {
    configured: boolean;
    autoBuyback: boolean;
    pullMinutes: number;
    lastRun: {
      startedAt: string;
      finishedAt: string | null;
      ok: boolean | null;
      vehicles: number | null;
      buybacksCreated: number;
      bookChanges: number | null;
      triggeredBy: string | null;
      error: string | null;
    } | null;
    lastGoodRun: string | null;
  };
  comparison: {
    fleetCommandVehicles: number;
    matched: number;
    notInBook: number;
    deliveredOnlyInFleetCommand: FeedDifference[];
    deliveredOnlyInBook: FeedDifference[];
    soldOnlyInBook: FeedDifference[];
    soldOnlyInFleetCommand: FeedDifference[];
    deliveredDateDiffers: FeedDifference[];
    counts: {
      deliveredOnlyInFleetCommand: number;
      deliveredOnlyInBook: number;
      soldOnlyInBook: number;
      soldOnlyInFleetCommand: number;
      deliveredDateDiffers: number;
    };
    cameBack: CameBack[];
    recentChanges: FeedChangeRow[];
  };
}

export interface FleetCommandPullResult {
  vehicles: number;
  buybacksCreated: string[];
  carsUpdated: number;
  fieldsWritten: number;
}

// A refused request carries the reason in its body (a pull that could not reach Fleet Command, a
// buyback that is really a kick); without this the screen would only say "status code 409".
/** The server wants a reason before it saves this. `warning`: something looks wrong, so a reason kept for other changes is not used for it. */
export class NeedsReason extends Error {
  constructor(message: string, public warning = false) {
    super(message);
  }
}
function reasonFrom(error: unknown, fallback: string): Error {
  if (axios.isAxiosError(error)) {
    const message = (error.response?.data as { message?: string } | undefined)?.message;
    return new Error(message || fallback);
  }
  return error instanceof Error ? error : new Error(fallback);
}

export const fleetCommandApi = {
  async summary(): Promise<FleetCommandSummary> {
    const response = await api.get<ApiResponse<FleetCommandSummary>>("/api/fleet-command/summary");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load the Fleet Command feed");
    return response.data.data;
  },
  async pull(): Promise<FleetCommandPullResult> {
    try {
      const response = await api.post<ApiResponse<FleetCommandPullResult>>("/api/fleet-command/pull");
      return response.data.data;
    } catch (error) {
      throw reasonFrom(error, "Pull failed");
    }
  },
  setPaused: (paused: boolean) => setFeedPaused("/api/fleet-command", paused),
  async createBuyback(vin: string): Promise<{ id: string; vin: string; stock: string | null }> {
    try {
      const response = await api.post<ApiResponse<{ id: string; vin: string; stock: string | null }>>("/api/fleet-command/buybacks", { vin });
      return response.data.data;
    } catch (error) {
      throw reasonFrom(error, "Could not create the buyback record");
    }
  },
};

// VB-811: the CRM feed (lib/crmFeed.ts on the server)
export interface CrmDifference {
  vin: string;
  car: string;
  book: string;
  crm: string;
  owner: string;
}

export interface CrmOnly {
  vin: string;
  car: string;
  stock: string | null;
  purchaseDate: string | null;
  purchasePrice: number | null;
  buyCenter: string | null;
  source: string | null;
  buyer: string | null;
}

export interface CrmFeedSummary {
  autoAdd?: CrmAutoAdd;
  recentlyAdded?: CrmAddedCar[];
  channelsToCheck?: import("@/lib/bookExtrasApi").ChannelToCheck[]; // titles-dealers-reps package (2026-12-04)
  noLongerPurchased?: CrmGoneCar[]; // cars the CRM added that it no longer has as Purchased
  ping?: PingStatus;
  pause?: PauseState;
  status: {
    configured: boolean;
    pullMinutes: number;
    lastRun: {
      startedAt: string;
      finishedAt: string | null;
      ok: boolean | null;
      vehicles: number | null;
      bookChanges: number | null;
      triggeredBy: string | null;
      error: string | null;
    } | null;
    lastGoodRun: string | null;
  };
  comparison: {
    crmVehicles: number;
    matched: number;
    onlyInCrm: CrmOnly[];
    priceDiffers: CrmDifference[];
    dateDiffers: CrmDifference[];
    stockDiffers: CrmDifference[];
    missingInCrm: CrmDifference[];
    purchasedTwice: CrmDifference[];
    counts: { onlyInCrm: number; priceDiffers: number; dateDiffers: number; stockDiffers: number; missingInCrm: number; purchasedTwice: number };
    recentChanges: FeedChangeRow[];
  };
}

export interface CrmPullResult {
  vehicles: number;
  carsUpdated: number;
  carsAdded?: number;
  fieldsWritten: number;
}

// Seller Payments (GET /api/paid-for): cars bought with no "date we paid for the car" yet, and the ones paid lately
export interface ToPayCar {
  id: string;
  vin: string;
  stock_number: string | null;
  channel: string | null;
  from_raw: string | null;
  purchase_price: string | null;
  purchase_date: string | null;
  buy_center: boolean;
  days_waiting?: number | null;
  cfas_funded?: boolean;
  // the buyer recorded in the CRM that they paid the seller on the spot: the day, how (company card, check, wire…) and who
  crm_paid_at?: string | null;
  crm_paid_by?: string | null;
  crm_paid_method?: string | null;
  paid_for_at?: string | null;
  set_by?: string | null;
}
export const toPayApi = {
  // the same date on several cars: all of them or none
  async setPaidMany(ids: string[], date: string): Promise<void> {
    try {
      await api.post("/api/paid-for/many", { ids, date });
    } catch (error) {
      throw reasonFrom(error, "Not saved");
    }
  },
  async list(): Promise<{ waiting: ToPayCar[]; recent: ToPayCar[] }> {
    const response = await api.get<ApiResponse<{ waiting: ToPayCar[]; recent: ToPayCar[] }>>("/api/paid-for");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load the cars to pay");
    return response.data.data;
  },
  async setPaid(id: string, date: string | null, reason?: string): Promise<void> {
    try {
      await api.post(`/api/paid-for/${id}`, { date, reason });
    } catch (error) {
      const body = axios.isAxiosError(error) ? (error.response?.data as { message?: string; needsReason?: unknown } | undefined) : undefined;
      if (body?.needsReason) throw new NeedsReason(body.message || "Say why it is changing.");
      throw reasonFrom(error, "Not saved");
    }
  },
};
export interface CrmGoneCar {
  id: string;
  vin: string;
  stock_number: string | null;
  purchase_price: string | null;
  purchase_date: string | null;
  from_raw: string | null;
  sale_date: string | null;
  sale_price: string | null;
  created_at: string;
  blockers: string[]; // why it can't be removed; empty = it can
}
export const crmGoneApi = {
  async keep(id: string): Promise<void> {
    try {
      await api.post(`/api/crm-feed/no-longer-purchased/${id}/keep`);
    } catch (error) {
      throw reasonFrom(error, "Not kept");
    }
  },
  async remove(id: string): Promise<void> {
    try {
      await api.post(`/api/crm-feed/no-longer-purchased/${id}/remove`);
    } catch (error) {
      throw reasonFrom(error, "Not removed");
    }
  },
};
export const crmFeedApi = {
  setPaused: (paused: boolean) => setFeedPaused("/api/crm-feed", paused),
  async summary(): Promise<CrmFeedSummary> {
    const response = await api.get<ApiResponse<CrmFeedSummary>>("/api/crm-feed/summary");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load the CRM feed");
    return response.data.data;
  },
  async pull(): Promise<CrmPullResult> {
    try {
      const response = await api.post<ApiResponse<CrmPullResult>>("/api/crm-feed/pull");
      return response.data.data;
    } catch (error) {
      throw reasonFrom(error, "Pull failed");
    }
  },
};

// VB-811: the Auction feed (lib/auctionFeed.ts on the server)
export interface AuctionDifference {
  vin: string;
  car: string;
  book: string;
  auction: string;
  owner: string;
}

export interface AuctionOnly {
  vin: string;
  car: string;
  stock: string | null;
  saleDate: string | null;
  salePrice: number | null;
  buyer: string | null;
}

// a car that came back and was sold again (server lib/carResale.ts); only sent to Tech Support
export interface ResaleToCheck {
  id: string;
  vehicleId: string;
  vin: string;
  stock: string | null;
  why: "kick" | "buyback" | "no_kick";
  oldSaleDate: string | null;
  oldSoldTo: string | null;
  newSaleDate: string;
  newSoldTo: string | null;
  kickDate: string | null;
  cleared: Record<string, string>;
  seller: string | null;
  auctionRep: string | null;
  commission: { name: string | null; amount: number; paid: boolean }[];
}

export interface AuctionFeedSummary {
  resales?: ResaleToCheck[];
  ping?: PingStatus;
  pause?: PauseState;
  status: {
    configured: boolean;
    pullMinutes: number;
    lastRun: {
      startedAt: string;
      finishedAt: string | null;
      ok: boolean | null;
      sales: number | null;
      bookChanges: number | null;
      triggeredBy: string | null;
      error: string | null;
    } | null;
    lastGoodRun: string | null;
  };
  comparison: {
    sales: number;
    ownStanding: number;
    d2d: number;
    pending: number;
    matched: number;
    notInBook: AuctionOnly[];
    undone: AuctionDifference[];
    priceDiffers: AuctionDifference[];
    dateDiffers: AuctionDifference[];
    feeDiffers: AuctionDifference[];
    recentChanges: FeedChangeRow[];
    counts: { notInBook: number; undone: number; priceDiffers: number; dateDiffers: number; feeDiffers: number };
  };
}

export interface AuctionPullResult {
  sales: number;
  carsUpdated: number;
  fieldsWritten: number;
}

export const auctionFeedApi = {
  setPaused: (paused: boolean) => setFeedPaused("/api/auction-feed", paused),
  async resale(id: string, action: "checked" | "was-kick"): Promise<void> {
    try {
      await api.post(`/api/auction-feed/resale/${id}/${action}`);
    } catch (error) {
      throw reasonFrom(error, "Not saved");
    }
  },
  async summary(): Promise<AuctionFeedSummary> {
    const response = await api.get<ApiResponse<AuctionFeedSummary>>("/api/auction-feed/summary");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load the Auction feed");
    return response.data.data;
  },
  async pull(): Promise<AuctionPullResult> {
    try {
      const response = await api.post<ApiResponse<AuctionPullResult>>("/api/auction-feed/pull");
      return response.data.data;
    } catch (error) {
      throw reasonFrom(error, "Pull failed");
    }
  },
};

export interface FleetAuditValue {
  value: string;
  count: number;
  channels: string[];
}

export interface FleetAuditSummary {
  values: FleetAuditValue[];
  worthReviewing: FleetAuditValue[];
}

export interface RuleCheck {
  name: string;
  checked: number;
  matched: number;
}

export interface RulesVerifySummary {
  rules: RuleCheck[];
}

export interface DataCheckSummary {
  totalVehicles: number;
  duplicateVinCount: number;
  missingOrigin: number;
  missingChannel: number;
  placeholderTitleDates: number;
  soldNoDeliveryOrPaymentSignal: number;
}

export const rulesApi = {
  async fleetAudit(): Promise<FleetAuditSummary> {
    const response = await api.get<ApiResponse<FleetAuditSummary>>("/api/rules/fleet-audit");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load fleet audit");
    return response.data.data;
  },
  async verify(): Promise<RulesVerifySummary> {
    const response = await api.get<ApiResponse<RulesVerifySummary>>("/api/rules/verify");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load rules verification");
    return response.data.data;
  },
  async dataCheck(): Promise<DataCheckSummary> {
    const response = await api.get<ApiResponse<DataCheckSummary>>("/api/rules/data-check");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load data check");
    return response.data.data;
  },
};

export type ImportReportKind = "skipped" | "unmatched" | "unreadable" | "kept" | "blank";
export interface VehicleImportResult {
  rawRows: number;
  uniqueVehicles: number;
  processed: number;
  // what the upload did not take, kept as a report (Upload History)
  reportId?: string;
  reportCounts?: Record<ImportReportKind, number>;
}
export interface ImportReportSummary {
  id: string;
  sheet: string;
  page: string | null;
  file_name: string | null;
  uploaded_by: string | null;
  uploaded_at: string;
  raw_rows: number | null;
  processed: number | null;
  counts: Partial<Record<ImportReportKind, number>>;
  open_lines: number;
}
export interface ImportReportLine {
  id: number;
  kind: ImportReportKind;
  row_number: number | null;
  vin: string | null;
  stock: string | null;
  sheet_column: string | null;
  sheet_value: string | null;
  book_value: string | null;
  reason: string;
  fixed_at: string | null;
  fixed_by: string | null;
}
export const importReportsApi = {
  async list(): Promise<ImportReportSummary[]> {
    const response = await api.get<ApiResponse<ImportReportSummary[]>>("/api/import-reports");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load the upload history");
    return response.data.data;
  },
  async get(id: string): Promise<{ report: ImportReportSummary; lines: ImportReportLine[] }> {
    const response = await api.get<ApiResponse<{ report: ImportReportSummary; lines: ImportReportLine[] }>>(`/api/import-reports/${id}`);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load the report");
    return response.data.data;
  },
  async csv(id: string, kinds: ImportReportKind[], openOnly: boolean): Promise<Blob> {
    const response = await api.get(`/api/import-reports/${id}/csv`, {
      params: { kinds: kinds.join(","), open: openOnly ? "1" : undefined },
      responseType: "blob",
    });
    return response.data as Blob;
  },
  async setFixed(id: string, lineId: number, fixed: boolean): Promise<void> {
    const response = await api.post<ApiResponse<unknown>>(`/api/import-reports/${id}/lines/${lineId}`, { fixed });
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to save");
  },
};

export const vehicleImportApi = {
  async upload(file: File): Promise<VehicleImportResult> {
    const formData = new FormData();
    formData.append("file", file);
    const response = await api.post<{ success: boolean; data: VehicleImportResult; message?: string }>(
      "/api/vehicles/import",
      formData,
      { headers: { "Content-Type": "multipart/form-data" } },
    );
    if (!response.data.success) throw new Error(response.data.message ?? "Import failed");
    return response.data.data;
  },
};

export const vehiclesApi = {
  async list(params: VehicleListQuery): Promise<{ data: Vehicle[]; meta: VehicleListMeta }> {
    const response = await api.get<VehicleListResponse>("/api/vehicles", { params });
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to list vehicles");
    return { data: response.data.data, meta: response.data.meta };
  },
  async get(id: string): Promise<VehicleDetail> {
    const response = await api.get<ApiResponse<VehicleDetail>>(`/api/vehicles/${id}`);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load vehicle");
    return response.data.data;
  },
  async create(payload: VehicleFormValues): Promise<Vehicle> {
    const response = await api.post<ApiResponse<Vehicle>>("/api/vehicles", payload);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to create vehicle");
    return response.data.data;
  },
  // override: save as an override (with its reason); changeReason: why a value that came in by itself is changed
  async update(id: string, payload: Partial<VehicleFormValues>, override?: { reason: string } | null, changeReason?: string): Promise<Vehicle> {
    const body = {
      ...payload,
      ...(override ? { override: true, override_reason: override.reason } : {}),
      ...(changeReason ? { change_reason: changeReason } : {}),
    };
    const response = await api.put<ApiResponse<Vehicle>>(`/api/vehicles/${id}`, body);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to update vehicle");
    return response.data.data;
  },
  async sheetView(): Promise<{ columns: ViewColumn[]; rows: ViewRow[] }> {
    const response = await api.get<ApiResponse<{ columns: ViewColumn[]; rows: ViewRow[] }>>("/api/vehicles/sheet-view");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load the Sheet view");
    return response.data.data;
  },
  // the signed-in person's own columns on the Sheet view; null when they have never saved any
  async sheetViewSettings(): Promise<SheetViewSettings | null> {
    const response = await api.get<ApiResponse<SheetViewSettings | null>>("/api/vehicles/sheet-view/settings");
    return response.data.data;
  },
  async saveSheetViewSettings(settings: SheetViewSettings): Promise<void> {
    await api.put("/api/vehicles/sheet-view/settings", settings);
  },
};

// How each app's feed is doing (GET /api/connections), for the Connections strip on every page
export type ConnectionState = "ok" | "stale" | "failing" | "paused" | "off" | "waiting";
export interface Connection {
  source: "crm" | "fleet_command" | "auction";
  label: string;
  page: string;
  state: ConnectionState;
  pullMinutes: number;
  lastGoodRun: string | null;
  lastRun: { at: string; ok: boolean | null; error: string | null; triggeredBy: string | null; bookChanges: number | null } | null;
  paused: boolean;
  ping: { keyConfigured: boolean; lastPingAt: string | null };
}

export const connectionsApi = {
  async list(): Promise<Connection[]> {
    const response = await api.get<ApiResponse<Connection[]>>("/api/connections");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load the connections");
    return response.data.data;
  },
};

// Cars Fleet Command has that the book does not yet (GET /api/fleet-command/waiting)
export interface WaitingCar {
  fc_id: string | null;
  vin: string;
  stock_number: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  source: string | null;
  origin: string | null;
  location: string | null;
  status: string | null;
  purchase_date: string | null;
  enter_date: string | null;
  grounded_date: string | null;
}
export const waitingCarsApi = {
  async list(): Promise<WaitingCar[]> {
    const response = await api.get<ApiResponse<WaitingCar[]>>("/api/fleet-command/waiting");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load the cars waiting for purchase details");
    return response.data.data;
  },
  // add the ticked cars to the book in one go (no purchase price: Fleet Command has none)
  async addMany(vins: string[]): Promise<{ added: number; skipped: number }> {
    const response = await api.post<ApiResponse<{ added: number; skipped: number }>>("/api/fleet-command/waiting/add", { vins });
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to add the cars");
    return response.data.data;
  },
};

// Adding the CRM's new purchases to the book by themselves (POST /api/crm-feed/auto-add)
export interface CrmAutoAdd {
  enabled: boolean;
  fromDate: string | null;
  changedBy: string | null;
  changedAt: string | null;
}
export interface CrmAddedCar {
  id: string;
  vin: string;
  stock_number: string | null;
  purchase_price: string | null;
  purchase_date: string | null;
  channel: string | null;
  origin: string | null;
  from_raw: string | null;
  created_at: string;
}
export const crmAutoAddApi = {
  async set(enabled: boolean, fromDate?: string): Promise<CrmAutoAdd> {
    const response = await api.post<ApiResponse<CrmAutoAdd>>("/api/crm-feed/auto-add", { enabled, fromDate });
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to save the setting");
    return response.data.data;
  },
};

// The whole car in one place (GET /api/vehicles/:id/story)
export interface VehicleStory {
  baseVin: string;
  rows: { id: string; vin: string; stock_number: string | null; purchase_date: string | null; sale_date: string | null; sale_price: string | null }[];
  crm: Record<string, any> | null;
  fleetCommand: Record<string, any> | null;
  auction: Record<string, any>[];
  costLines: {
    cost_type: string;
    amount: string;
    vendor: string | null;
    line_date: string | null;
    description: string | null;
    // "fc:..." = from Fleet Command; null = the spreadsheet or typed in
    source_event_id: string | null;
    approved: boolean | null;
    paid_date: string | null;
    check_number: string | null;
  }[];
  commissions: { commission_type: string; staff_id: string; amount: string; eligible_at: string | null; paid_at: string | null }[];
  changes: { field: string; old_value: string | null; new_value: string | null; source: string; changed_by: string | null; changed_at: string; reason?: string | null }[];
  sources: { field: string; source: string; set_by: string | null; set_at: string }[];
  cfasFunded: { funded_date: string | null; amount: string }[];
  cfasSettled: { paid_date: string | null; amount: string }[];
  d2d: Record<string, any>[];
  links: { crm: string | null; fleetCommand: string | null; auction: string | null };
}
export const vehicleStoryApi = {
  async get(id: string): Promise<VehicleStory> {
    const response = await api.get<ApiResponse<VehicleStory>>(`/api/vehicles/${id}/story`);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load the car's story");
    return response.data.data;
  },
};

// Settings (full admin): how Stock Data gets its data, in one place (GET/PUT /api/settings)
export type FeedKey = "crm" | "fleet_command" | "auction";
export interface SettingsFeed {
  feed: FeedKey;
  label: string;
  page: string;
  configured: boolean;
  minutes: number;
  minutesFrom: "settings" | "server";
  serverMinutes: number;
  pause: PauseState;
}
export interface SettingChange {
  id: string;
  key: string;
  old_value: unknown;
  new_value: unknown;
  changed_by: string | null;
  changed_at: string;
  // Book setup changes (lib/bookConfigChanges.ts on the server)
  reason?: string | null;
  // Access changes carry users (people who lost access) instead of cars
  impact?: { cars: number; owed?: number; users?: number; lines: string[] } | null;
  restored_from?: string | null;
  can_restore?: boolean;
}
export interface StockDataSettings {
  feeds: SettingsFeed[];
  fcCostLines: boolean;
  auctionD2d: boolean;
  helpTipsEveryone: boolean;
  appsBeatSheet: boolean;
  // spreadsheet cost lines set aside because Fleet Command has those cars' costs
  setAside: { lines: number; cars: number; total: number };
  crmAutoAdd: CrmAutoAdd;
  // the book's "Bought from" name for each CRM buy center (cars the CRM adds)
  buyCenterFrom?: { crmName: string; bookName: string; saved: boolean; changedBy: string | null; changedAt: string | null; cars: number }[];
  costs: { lines: number; cars: number; total: number; paid: number; approved_unpaid: number };
  d2d: { from_auction: number; missing_fee: number };
  changes: SettingChange[];
  // titles-dealers-reps package (2026-12-04): Settings > Book Rules
  decisions?: DecisionSetting[];
  decisionGroups?: { group: string; about: string }[];
}
export interface DecisionSetting {
  name: string;
  key?: string; // its app_setting key, for the Change log
  group: string;
  darren?: "rule" | "asked";
  starting: boolean | number;
  label: string;
  help: string;
  choices: { value: boolean | number; label: string }[];
  value: boolean | number;
}
export type SettingUpdate =
  // titles-dealers-reps package (2026-12-04)
  | { setting: "decision"; name: string; value: boolean | number }
  | { setting: "pullMinutes"; feed: FeedKey; minutes: number | null }
  | { setting: "paused"; feed: FeedKey; paused: boolean }
  | { setting: "fcCostLines"; enabled: boolean }
  | { setting: "auctionD2d"; enabled: boolean }
  | { setting: "helpTipsEveryone"; enabled: boolean }
  | { setting: "appsBeatSheet"; enabled: boolean }
  | { setting: "crmAutoAdd"; enabled: boolean; fromDate?: string | null }
  | { setting: "buyCenterFrom"; crmName: string; bookName: string };
export const settingsApi = {
  async get(): Promise<StockDataSettings> {
    const response = await api.get<ApiResponse<StockDataSettings>>("/api/settings");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load settings");
    return response.data.data;
  },
  async save(update: SettingUpdate): Promise<void> {
    const response = await api.put<ApiResponse<unknown>>("/api/settings", update);
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to save the setting");
  },
};

// A rep's one look at any car (Darren, 8 Sept): exact VIN, stock # or last six; what we are in it
// (no pack) and whose it is. GET /api/vehicles/lookup/:query
export interface VehicleLookup {
  vin: string;
  stock_number: string | null;
  car: string | null;
  location: string | null;
  channel: string | null;
  purchase_date: string | null;
  in_it: number | null;
  buyer: string | null;
  seller: string | null;
  sold: boolean;
  sold_to: string | null;
  title_status: string | null;
  fleet_command: string;
  fleet_command_location: string | null;
}
export interface VehicleFilterOptions {
  locations: string[];
  channels: string[];
  titleStatuses: string[];
  fromNames?: string[]; // "Bought from" names in the book, most used first
}
// Add Vehicle: what the CRM, the Auction and Fleet Command already know about a VIN (Stock Data's copies of them)
export type AppName = "CRM" | "Auction" | "Fleet Command";
export interface AppLookup {
  inBook: { id: string; vin: string } | null;
  apps: AppName[];
  fields: Record<string, { value: string | number; from: AppName }>;
}

export const vehicleLookupApi = {
  async inApps(vin: string): Promise<AppLookup> {
    const response = await api.get<ApiResponse<AppLookup>>("/api/vehicles/in-apps", { params: { vin } });
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to look the VIN up");
    return response.data.data;
  },
  async find(query: string): Promise<VehicleLookup[]> {
    try {
      const response = await api.get<ApiResponse<VehicleLookup[]>>(`/api/vehicles/lookup/${encodeURIComponent(query)}`);
      return response.data.success ? response.data.data : [];
    } catch (error: unknown) {
      const status = (error as { response?: { status?: number; data?: { message?: string } } })?.response?.status;
      if (status === 404) return [];
      const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
      throw new Error(message || "Lookup failed");
    }
  },
  async filterOptions(): Promise<VehicleFilterOptions> {
    const response = await api.get<ApiResponse<VehicleFilterOptions>>("/api/vehicles/filter-options");
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load filters");
    return response.data.data;
  },
};

// The rest of Darren's Main tab (GET /api/dashboard/panels) and the cars behind any number (GET /api/dashboard/cars)
export interface DashRoll { key: string; units: number; revenue: number; gross: number; gpu: number }
export interface DashMonth { month: string; units: number; gross: number; buyFees: number; byChannel: DashRoll[]; byMarket: DashRoll[] }
export interface DashAmount { units: number; amount: number }
export interface DashboardPanels {
  year: number;
  byChannel: DashRoll[];
  byMarket: DashRoll[];
  months: DashMonth[];
  street: { unsold: DashAmount; owed: DashAmount; owed30: DashAmount; exposed: DashAmount };
  pipeline: { location: string; units: number; cost: number; "0-30": number; "31-60": number; "60+": number }[];
  buyFees: { charged: number; carsWithFee: number; collected: number; owed: number; tiers: { fee: number; count: number }[] };
  kicks: number;
  buybacks: number;
  // VB-859: who, most first ("Dealer not recorded" when the record has no dealer)
  kickedBy: { dealer: string; count: number }[];
  boughtBackFrom: { dealer: string; count: number }[];
  d2d: { deals: number; saleFees: number; buyFees: number; goodwill: number };
}
export interface DashCar {
  id: string; vin: string; stock_number: string | null; location: string; channel: string;
  purchase_date: string | null; sale_date: string | null; sale_price: number | null; sold_to: string | null;
  buy_fee: number; cost: number; gross: number | null; owed: boolean; exposed: boolean; days: number | null;
  delivered_at?: string | null; title_sent_at?: string | null; dealer_paid_at?: string | null;
}
export const dashboardPanelsApi = {
  async panels(year: number): Promise<DashboardPanels> {
    const response = await api.get<ApiResponse<DashboardPanels>>("/api/dashboard/panels", { params: { year } });
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to load the dashboard panels");
    return response.data.data;
  },
  async cars(set: string, year: number, q?: string): Promise<{ total: number; cars: DashCar[] }> {
    const response = await api.get<ApiResponse<{ total: number; cars: DashCar[] }>>("/api/dashboard/cars", { params: { set, year, q: q || undefined } });
    if (!response.data.success) throw new Error(response.data.message ?? "Failed to list the cars");
    return response.data.data;
  },
};

// ---------------------------------------------------------------- Settings > Access
export interface AccessPermission {
  key: string;
  heading: string;
  label: string;
  description: string;
  kind: "allow" | "limit";
  tech_only?: boolean; // only Tech Support may have it: always (Manage access), or while its switch is on
}
export interface AccessSwitch {
  name: string;
  label: string;
  help: string;
  on: boolean;
}
export interface AccessGroup {
  key: string;
  label: string;
  description: string;
  built_in: boolean;
  locked: boolean;
  permissions: string[];
  users: number;
}
export interface AccessOverride {
  permission: string;
  effect: "grant" | "remove";
  reason: string;
  created_by: string | null;
  created_at: string;
}
export interface AccessUser {
  id: string;
  email: string;
  full_name: string | null;
  staff_id: string | null;
  group: string;
  active: boolean;
  overrides: AccessOverride[];
  effective: { key: string; from: "tech_support" | "group" | "grant" }[];
}
export interface AccessData {
  permissions: AccessPermission[];
  groups: AccessGroup[];
  users: AccessUser[];
  me: string;
  switches: AccessSwitch[];
  emailReady: boolean;
}
export type AccessAction =
  | { type: "group_perm"; group: string; permission: string; enabled: boolean }
  | { type: "group_add"; label: string; description?: string; copyFrom?: string | null }
  | { type: "group_update"; group: string; label?: string; description?: string }
  // a group someone added, once nobody is in it (built-in groups cannot be removed)
  | { type: "group_delete"; group: string }
  | { type: "user_group"; userId: string; group: string }
  | { type: "user_override"; userId: string; permission: string; effect: "grant" | "remove" | null };
export interface AccessImpact {
  users: number;
  lines: string[];
}
export interface AccessPreview {
  impact: AccessImpact;
  guarded: boolean;
  word: string;
  // Settings > Users: the person's id, and the temporary password (only once, when an add or reset is saved)
  userId?: string | null;
  temporaryPassword?: string;
}
export const accessApi = {
  async get(): Promise<AccessData> {
    const r = await api.get<ApiResponse<AccessData>>("/api/settings/access");
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load access");
    return r.data.data;
  },
  // preview: what the change does (who loses what), nothing saved
  async change(action: AccessAction, extra: { preview?: boolean; reason?: string; confirm?: string }): Promise<AccessPreview> {
    const r = await api.post<ApiResponse<AccessPreview>>("/api/settings/access/change", { action, ...extra });
    return r.data.data;
  },
  async setSwitch(name: string, on: boolean): Promise<void> {
    await api.put("/api/settings/access/switches", { name, on });
  },
  async restore(changeId: string, extra: { preview?: boolean; reason?: string; confirm?: string }): Promise<AccessPreview> {
    const r = await api.post<ApiResponse<AccessPreview>>(`/api/settings/access/restore/${changeId}`, extra);
    return r.data.data;
  },
};

// ---------------------------------------------------------------- Settings > Users
export interface EmailedLink {
  sent_at: string;
  sent_by: string | null;
  state: "used" | "waiting" | "ended";
}
export interface EmailResult {
  id: string;
  name: string;
  sent: boolean;
  why?: string;
}
export interface UserRow {
  id: string;
  email: string;
  full_name: string | null;
  group: string;
  staff_id: string | null;
  active: boolean;
  created_at: string | null;
  created_by: string | null;
  last_login_at: string | null;
  must_change_password: boolean;
  password_changed_at: string | null;
  active_changed_at: string | null;
  active_changed_by: string | null;
  active_reason: string | null;
  // the last welcome / password reset emailed to them from this page
  welcome: EmailedLink | null;
  reset_email: EmailedLink | null;
  overrides: AccessOverride[];
  effective: { key: string; from: "tech_support" | "group" | "grant" }[];
}
export interface UsersData {
  users: UserRow[];
  // limited: the group has "Only their own cars" or "Only their own payroll row", so its people need a rep name
  groups: { key: string; label: string; description: string; limited: boolean }[];
  permissions: AccessPermission[];
  me: string;
  emailReady: boolean;
}
export interface RepName {
  staff_id: string;
  cars: number;
  bought: number;
  sold: number;
  used_by: string[];
}
export type UserAction =
  | { type: "user_add"; email: string; full_name: string; group: string; staff_id: string | null }
  | { type: "user_update"; userId: string; email?: string; full_name?: string; group?: string; staff_id?: string | null }
  | { type: "user_active"; userId: string; active: boolean }
  | { type: "user_password"; userId: string };
export const usersApi = {
  async get(): Promise<UsersData> {
    const r = await api.get<ApiResponse<UsersData>>("/api/settings/users");
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load users");
    return r.data.data;
  },
  async repNames(): Promise<RepName[]> {
    const r = await api.get<ApiResponse<RepName[]>>("/api/settings/users/rep-names");
    return r.data.data;
  },
  // a link to choose a password, to each person; says who got it and why not
  async email(kind: "welcome" | "reset", userIds: string[]): Promise<EmailResult[]> {
    const r = await api.post<ApiResponse<{ results: EmailResult[] }>>("/api/settings/users/email", { kind, userIds });
    return r.data.data.results;
  },
  // preview: what it does, nothing saved; saved add / reset answers with the temporary password, once
  async change(action: UserAction, extra: { preview?: boolean; reason?: string; confirm?: string }): Promise<AccessPreview> {
    const r = await api.post<ApiResponse<AccessPreview>>("/api/settings/users/change", { action, ...extra });
    return r.data.data;
  },
};

// ---- Activity (apps/server/src/routes/activity.route.ts): who is on now, people, sign-ins, the change log
export interface ActivityVisit {
  id: string;
  occurred_at: string;
  ip_address: string | null;
  user_agent: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  page: string | null;
}
export interface ActivitySummary {
  onNowMinutes: number;
  onNow: { id: string; full_name: string | null; email: string; group_label: string | null; last_seen_at: string; last_event: Omit<ActivityVisit, "id"> | null }[];
  signedInToday: number;
  failedToday: number;
  changesToday: number;
  people: number;
}
export interface ActivityPerson {
  id: string;
  full_name: string | null;
  email: string;
  active: boolean;
  group_label: string | null;
  last_seen_at: string | null;
  last_login_at: string | null;
  activity_count: number;
  sign_in_count: number;
  failed_count: number;
  change_count: number;
  on_now: boolean;
}
export interface ActivitySignIn {
  id: string;
  occurred_at: string;
  kind: "signed_in" | "dev_sign_in" | "failed" | "signed_out" | "password_changed";
  reason: string | null;
  email: string | null;
  user_id: string | null;
  full_name: string | null;
  ip_address: string | null;
  user_agent: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
}
export interface ActivityChange {
  kind: "person" | "feed";
  id: string;
  occurred_at: string;
  user_id: string | null;
  user_name: string | null;
  user_email: string | null;
  area: string;
  action: string;
  record_type: string | null;
  record_id: string | null;
  record_label: string | null;
  summary: string | null;
  reason: string | null;
  changes: { field: string; label: string; from: string | null; to: string | null }[];
  detail: {
    sent?: Record<string, unknown>;
    file?: { name: string | null; bytes: number | null };
    result?: Record<string, number>;
    params?: Record<string, string>;
    source?: string;
  };
  ip_address: string | null;
}
type Paged<T> = { rows: T[]; total: number; page: number; pageSize: number };
const qs = (o: Record<string, unknown>) =>
  Object.entries(o)
    .filter(([, v]) => v !== "" && v !== undefined && v !== null && v !== false)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v === true ? "1" : String(v))}`)
    .join("&");
export const activityApi = {
  async summary(): Promise<ActivitySummary> {
    const r = await api.get<ApiResponse<ActivitySummary>>("/api/activity/summary");
    return r.data.data;
  },
  async people(f: { search?: string; from?: string; to?: string }): Promise<{ people: ActivityPerson[]; throttleMinutes: number }> {
    const r = await api.get<ApiResponse<{ people: ActivityPerson[]; throttleMinutes: number }>>(`/api/activity/people?${qs(f)}`);
    return r.data.data;
  },
  async visits(userId: string): Promise<ActivityVisit[]> {
    const r = await api.get<ApiResponse<ActivityVisit[]>>(`/api/activity/people/${userId}/events`);
    return r.data.data;
  },
  async signIns(f: { search?: string; kind?: string; from?: string; to?: string; userId?: string; page?: number }): Promise<Paged<ActivitySignIn>> {
    const r = await api.get<ApiResponse<Paged<ActivitySignIn>>>(`/api/activity/sign-ins?${qs(f)}`);
    return r.data.data;
  },
  async changes(f: { search?: string; area?: string; from?: string; to?: string; userId?: string; feeds?: boolean; page?: number }): Promise<
    Paged<ActivityChange> & { areas: string[]; people: { id: string; name: string }[] }
  > {
    const r = await api.get<ApiResponse<Paged<ActivityChange> & { areas: string[]; people: { id: string; name: string }[] }>>(`/api/activity/changes?${qs(f)}`);
    return r.data.data;
  },
};

// The second sentence of an upload's message: how the rows found their cars (lib/vin.ts on the server: the VIN when
// the sheet has one, otherwise the stock number) and what was set aside for Fleet Command.
export function matchNote(r: { matchedBy?: { vin: number; stock: number; stockFromVin: number }; ambiguousStock?: number; setAsideForFleetCommand?: number }): string {
  const parts: string[] = [];
  if (r.matchedBy) {
    const m = r.matchedBy;
    const by = [m.vin ? `${m.vin.toLocaleString()} by VIN` : "", m.stock ? `${m.stock.toLocaleString()} by stock number` : "", m.stockFromVin ? `${m.stockFromVin.toLocaleString()} by the VIN's last 8 (the stock number was typed differently)` : ""].filter(Boolean);
    if (by.length) parts.push(`Matched ${by.join(", ")}.`);
  }
  if (r.ambiguousStock) parts.push(`${r.ambiguousStock.toLocaleString()} stock numbers could be more than one car and were left out (add a VIN column to match them).`);
  if (r.setAsideForFleetCommand) parts.push(`${r.setAsideForFleetCommand.toLocaleString()} lines set aside: Fleet Command has those cars' costs.`);
  return parts.length ? " " + parts.join(" ") : "";
}
// ---- People (apps/server/src/lib/people.ts): everyone who buys, sells, books or is paid, with a permanent id
export interface PersonUse {
  source: string;
  label: string;
  count: number;
}
export interface PersonAlias {
  id: string;
  alias: string;
  source: "sheet" | "hand" | "rename";
  createdBy: string | null;
  createdAt: string;
  spellings: string[];
  uses: PersonUse[];
  total: number;
}
export interface Person {
  id: string;
  name: string;
  status: "current" | "left";
  statusReason: string | null;
  // paid Buy Center commission by the rate table (Settings > Book setup > Buy Center commission)
  bcCommission: boolean;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
  logins: { id: string; email: string; full_name: string | null; active: boolean }[];
  // their accounts in the apps, by that app's user id
  apps: PersonApp[];
  aliases: PersonAlias[];
  uses: PersonUse[];
  total: number;
}
export type AppSystem = "crm" | "auction" | "fleet_command";
export interface PersonApp {
  id: string;
  system: AppSystem;
  systemLabel: string;
  externalId: string;
  name: string | null;
  email: string | null;
  // deleted in the app, or not in its list of logins any more (the person and their history stay)
  deleted: boolean;
  gone: boolean;
  how: string;
  linkedBy: string | null;
  linkedAt: string;
  uses: PersonUse[];
}
export interface UnlinkedLogin {
  system: AppSystem;
  systemLabel: string;
  externalId: string;
  name: string | null;
  email: string | null;
  deleted: boolean;
  gone: boolean;
  total: number;
}
export interface AppUserToCheck {
  system: AppSystem;
  systemLabel: string;
  externalId: string;
  name: string | null;
  email: string | null;
  uses: PersonUse[];
  total: number;
  suggestions: { personId: string; personName: string; alias: string; why: string }[];
}
export interface NameToCheck {
  name: string;
  spellings: string[];
  uses: PersonUse[];
  total: number;
  suggestions: { personId: string; personName: string; alias: string; why: string }[];
}
export interface PeopleDirectory {
  people: Person[];
  toCheck: NameToCheck[];
  skipped: { name: string; by: string | null; reason: string | null; at: string; total: number }[];
  appsToCheck: AppUserToCheck[];
  appsSkipped: { system: AppSystem; systemLabel: string; externalId: string; name: string | null; email: string | null; by: string | null; reason: string | null; at: string }[];
  appUsersSeen: number;
  unlinkedLogins: UnlinkedLogin[];
  changes: { id: string; at: string; by: string | null; action: string; person_name: string | null; alias: string | null; detail: string | null }[];
}
export const peopleApi = {
  async get(): Promise<PeopleDirectory> {
    const r = await api.get<ApiResponse<PeopleDirectory>>("/api/people");
    return r.data.data;
  },
  link: (alias: string, personId: string) => api.post("/api/people/names/link", { alias, personId }),
  newPerson: (alias: string, name: string | null) => api.post("/api/people/names/new", { alias, name }),
  // add someone by hand (no name in the book yet); returns close matches instead until confirmed
  async add(name: string, confirmed: boolean): Promise<{ id?: string; close?: { name: string; why: string }[] }> {
    const r = await api.post<ApiResponse<{ id?: string; close?: { name: string; why: string }[] }>>("/api/people/add", { name, confirmed });
    return r.data.data;
  },
  skip: (alias: string, reason: string | null) => api.post("/api/people/names/skip", { alias, reason }),
  unskip: (alias: string) => api.post("/api/people/names/unskip", { alias }),
  unlink: (aliasId: string, reason: string) => api.post(`/api/people/aliases/${aliasId}/unlink`, { reason }),
  rename: (personId: string, name: string) => api.post(`/api/people/${personId}/rename`, { name }),
  status: (personId: string, status: "current" | "left", reason: string | null) => api.post(`/api/people/${personId}/status`, { status, reason }),
  bcCommission: (personId: string, paid: boolean) => api.post(`/api/people/${personId}/bc-commission`, { paid }),
  linkApp: (system: AppSystem, externalId: string, personId: string) => api.post("/api/people/apps/link", { system, externalId, personId }),
  newFromApp: (system: AppSystem, externalId: string, name: string | null) => api.post("/api/people/apps/new", { system, externalId, name }),
  skipApp: (system: AppSystem, externalId: string, reason: string | null) => api.post("/api/people/apps/skip", { system, externalId, reason }),
  unskipApp: (system: AppSystem, externalId: string) => api.post("/api/people/apps/unskip", { system, externalId }),
  unlinkApp: (linkId: string, reason: string) => api.post(`/api/people/links/${linkId}/unlink`, { reason }),
};
