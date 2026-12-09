import axios from "axios";
import { api } from "@/lib/api";

// The pay run (Payroll tab): server routes in apps/server/src/routes/payroll.route.ts,
// rules in apps/server/src/lib/payrollRuns.ts.

export type Lane = "wholesale" | "bc" | "retail";
export type Sweep = "all" | "period";
export type PayMethod = "pay_velocity" | "ach" | "check";

interface Resp<T> {
  success: boolean;
  data: T;
  message?: string;
  problems?: string[];
}

export class PayrollError extends Error {
  problems: string[];
  constructor(message: string, problems: string[] = []) {
    super(message);
    this.problems = problems;
  }
}

async function call<T>(p: Promise<{ data: Resp<T> }>, fallback: string): Promise<T> {
  try {
    const r = await p;
    if (!r.data.success) throw new PayrollError(r.data.message ?? fallback, r.data.problems);
    return r.data.data;
  } catch (e) {
    if (e instanceof PayrollError) throw e;
    if (axios.isAxiosError(e) && e.response?.data?.message) throw new PayrollError(e.response.data.message, e.response.data.problems ?? []);
    throw new PayrollError(fallback);
  }
}

export interface RunCarLine {
  commission_id: string;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  commission_type: string;
  role: string;
  other_party: string | null;
  gate_date_1: string | null;
  gate_date_2: string | null;
  funded?: string | null; // retail: funded (typed, or the sale paid date)
  amount: number;
}

export interface RunAdjustment {
  id: string;
  kind: "bonus" | "chargeback" | "buyback";
  amount: number;
  reason: string;
  vehicle_id: string | null;
  vin: string | null;
  stock_number: string | null;
  created_by: string | null;
  created_at: string;
}

export interface SheetDetail {
  method: PayMethod | null;
  reference: string | null;
  paid_date: string | null;
  account_id: string | null;
  email: string | null;
}

export interface PaySheet {
  staff_id: string;
  lines: RunCarLine[];
  adjustments: RunAdjustment[];
  cars_total: number;
  bonus_total: number;
  chargeback_total: number;
  total: number;
  detail: SheetDetail;
  missing: string[];
}

export interface WaitingLine {
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  staff_id: string;
  role: string;
  amount: number;
  why: string;
}

export interface BuybackSuggestion {
  bb_vehicle_id: string;
  bb_vin: string;
  bb_stock: string | null;
  orig_vehicle_id: string;
  orig_stock: string | null;
  staff_id: string;
  amount: number;
  seller_paid_on: string;
  back_from: string | null;
  bought_back: string | null;
  resold_to: string | null;
  resold_on: string | null;
  reason: string;
  status: "suggested" | "applied" | "waived" | "collected";
  waive_id: string | null;
  waive_reason: string | null;
  adjustment_id: string | null;
  collected_note?: string | null; // the CHG_COLLECTED row (or Michelle's blanket) that says it was already taken
}

// a negative buyer commission Settings > Payroll says is not taken off pay
export interface NotTakenLine {
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  staff_id: string;
  amount: number;
  sold_to: string | null;
}

export interface PayRun {
  lane: Lane;
  pay_date: string;
  scheduled_date: string;
  moved_off_weekend: boolean;
  moved_reason: string | null;
  calendar_note: string;
  on_schedule: boolean;
  sweep: Sweep;
  window: { start: string; end: string };
  gate_rule: string;
  sheets: PaySheet[];
  waiting: WaitingLine[];
  waiting_total: number;
  buybacks: BuybackSuggestion[];
  buybacks_collected_through: string;
  total: number;
  car_count: number;
  line_count: number;
  missing_count: number;
  upcoming: { scheduled: string; pay_date: string; moved: string | null }[];
  note: string | null;
  not_taken: NotTakenLine[];
  not_taken_total: number;
}

export interface PayAccount {
  id: string;
  entity: string | null;
  bank: string | null;
  account_name: string | null;
  purpose: string | null;
  last_four: string | null;
}

export interface PastRunSummary {
  date: string;
  lines: number;
  total: number;
  closed_runs: { id: string; lane: Lane; total: number; closed_by: string | null; closed_at: string }[];
}

export interface PastSheet {
  staff_id: string;
  lines: { kind: string; vehicle_id: string | null; vin: string | null; stock_number: string | null; role: string; sold_to: string | null; delivered_at: string | null; dealer_paid_at: string | null; amount: number; reason: string | null }[];
  total: number;
  payment: { method: string; reference: string | null; paid_date: string | null; account: string | null; email: string | null; lane: Lane } | null;
}

export interface PastRun {
  date: string;
  sheets: PastSheet[];
  total: number;
  lines: number;
  closed_here: boolean;
}

export const payrollRunsApi = {
  access: () => call(api.get<Resp<{ can_run_payroll: boolean; role: string }>>("/api/payroll/access"), "Failed to check payroll access"),
  run: (lane: Lane, sweep: Sweep, payDate?: string | null) =>
    call(api.get<Resp<PayRun>>("/api/payroll/run", { params: { lane, sweep, pay_date: payDate || undefined } }), "Failed to build the pay run"),
  accounts: () => call(api.get<Resp<PayAccount[]>>("/api/payroll/accounts"), "Failed to load accounts"),
  addAdjustment: (body: { lane: Lane; staff_id: string; kind: "bonus" | "chargeback"; amount: number; reason: string; stock_or_vin?: string }) =>
    call(api.post<Resp<unknown>>("/api/payroll/adjustments", body), "Failed to add the line"),
  // everyone current on People (for a bonus to someone with no car on this run)
  people: () => call(api.get<Resp<{ name: string; key: string }[]>>("/api/payroll/adjustments/people"), "Failed to load people"),
  removeAdjustment: (id: string) => call(api.delete<Resp<unknown>>(`/api/payroll/adjustments/${id}`), "Failed to remove the line"),
  applyBuyback: (lane: Lane, b: BuybackSuggestion) =>
    call(api.post<Resp<unknown>>("/api/payroll/buybacks/apply", { lane, bb_vehicle_id: b.bb_vehicle_id, staff_id: b.staff_id }), "Failed to apply the buyback chargeback"),
  waiveBuyback: (lane: Lane, b: BuybackSuggestion, reason: string) =>
    call(api.post<Resp<unknown>>("/api/payroll/buybacks/waive", { lane, bb_vehicle_id: b.bb_vehicle_id, staff_id: b.staff_id, reason }), "Failed to waive the buyback chargeback"),
  unwaiveBuyback: (waiveId: string) => call(api.delete<Resp<unknown>>(`/api/payroll/buybacks/waive/${waiveId}`), "Failed to undo the waiver"),
  saveDetail: (lane: Lane, staffId: string, d: SheetDetail) =>
    call(api.put<Resp<unknown>>("/api/payroll/sheet-detail", { lane, staff_id: staffId, ...d }), "Failed to save payment details"),
  close: (lane: Lane, payDate: string, sweep: Sweep, expectedTotal: number) =>
    call(
      api.post<Resp<{ ok: true; run_id: string; stamped: number; total: number; sheets: number }>>("/api/payroll/run/close", { lane, pay_date: payDate, sweep, expected_total: expectedTotal }),
      "Failed to close the run",
    ),
  pastRuns: (limit: number) => call(api.get<Resp<PastRunSummary[]>>("/api/payroll/runs", { params: { limit } }), "Failed to list runs already paid"),
  pastRun: (date: string) => call(api.get<Resp<PastRun>>(`/api/payroll/runs/${date}`), "Failed to load the run"),
  // who may open and close pay runs is set in Settings > Access (components/settings/AccessCard.tsx)
  // payroll package (2026-12-04): the payroll packet and its three sheets
  packet: () => call(api.get<Resp<PayrollPacket>>("/api/payroll/packet"), "Failed to load the payroll packet"),
  importSheet: async (sheet: PacketSheet, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return call(api.post<Resp<Record<string, unknown>>>(`/api/payroll/import/${sheet}`, form), "The upload failed");
  },
  settings: () => call(api.get<Resp<PayrollSettings>>("/api/settings/payroll"), "Failed to load the payroll settings"),
  saveSetting: (name: string, value: boolean | number) => call(api.put<Resp<unknown>>("/api/settings/payroll", { name, value }), "Failed to save the setting"),
};

// ---------------------------------------------------------------------------------------------
// payroll package (2026-12-04): the payroll packet (server lib/payroll/packet.ts) and Settings > Payroll

export type PacketSheet = "payroll" | "bc-paid" | "chg-collected";

export interface PacketLine {
  stock: string | null;
  vin: string | null;
  vehicle: string | null;
  in_book: boolean;
  check_number: string | null;
  paid: string | null;
  vendor: string | null;
  amount: number;
  from_packet_only: boolean;
}

export interface PacketCheque {
  check_number: string | null;
  person: string;
  person_raw: string | null;
  entity: string | null;
  base: number;
  commission: number;
  other: number;
  other_note: string | null;
  cheque: number;
  hourly: boolean;
  hours: number | null;
  ot: number | null;
  holiday: number | null;
  note: string | null;
  lines: PacketLine[];
  lines_total: number;
}

export interface PacketRun {
  key: string;
  pay_date: string | null;
  channel: string;
  cheques: PacketCheque[];
  base: number;
  commission: number;
  other: number;
  cash: number;
  hourly: number;
}

type LastUpload = { file_name: string | null; rows: number; uploaded_by: string | null; uploaded_at: string } | null;

export interface PayrollPacket {
  runs: PacketRun[];
  cash: number;
  gaps: number[];
  zero: { person: string; pay_date: string | null; check_number: string | null; note: string | null }[];
  bc_paid: { rows: number; filled: number; already: number; clash: number; orphan: number; not_in_book: number; ambiguous: number };
  orphans: { stock: string | null; person: string; amount: number; date_paid: string | null; vehicle_text: string | null }[];
  clashes: { stock: string | null; person: string; amount: number; packet_date: string | null; packet_check: string | null; line_date: string | null; line_check: string | null }[];
  uploads: { PAYROLL: LastUpload; BC_PAID: LastUpload; CHG_COLLECTED: LastUpload };
}

export interface PayrollSettings {
  settings: { name: string; label: string; help: string; key: string; default: boolean | number; value: boolean | number }[];
  rule_text: string;
  upcoming: { wholesale: { scheduled: string; pay_date: string; moved: string | null }[]; bc: { scheduled: string; pay_date: string; moved: string | null }[] };
  holidays: { date: string; name: string }[];
}

// ---------------------------------------------------------------------------------------------
// formatting shared by the pay run, the print view and the text copy

export const cents = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const LANE_LABEL: Record<Lane, string> = { wholesale: "Wholesale", bc: "Buy Center", retail: "Retail" };
export const METHOD_LABEL: Record<PayMethod, string> = { pay_velocity: "Pay Velocity", ach: "ACH", check: "Check" };
export const acctLabel = (a: PayAccount) => `${a.account_name || `${a.bank ?? ""} ${a.purpose ?? ""}`.trim()}${a.last_four ? ` ****${a.last_four}` : ""}${a.entity ? ` (${a.entity})` : ""}`;
export const fmtDate = (s: string | null) => {
  if (!s) return "—";
  const [y, m, d] = s.split("-");
  return `${Number(m)}/${Number(d)}/${y.slice(2)}`;
};
export const weekday = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "long", timeZone: "UTC" });
