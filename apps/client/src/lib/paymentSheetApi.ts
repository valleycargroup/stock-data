import { api } from "@/lib/api";
import { NeedsReason } from "@/lib/api";

// Payroll > Sheet view and Dealers > Sheet view: the list, and typing a payment on one line or many
// (server: lib/payroll/commissionSheet.ts, lib/dealerSheet.ts)

export interface SheetRow {
  id: string;
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
  vehicle: string | null;
  sale_date: string | null;
  amount: number;
  check_number?: string | null;
  paid_date: string | null;
  typed_by: string | null;
  locked?: string | null; // why its payment can't be changed
}
export interface CommissionRow extends SheetRow {
  person: string;
  type: string;
  role: string;
  status: "paid" | "ready" | "waiting" | "no_lane";
  note: string;
  held: boolean;
}
export interface DealerPaymentRow extends SheetRow {
  dealer: string | null;
  delivered_at: string | null;
  days: number | null;
  title_gone: boolean;
}
export interface SheetPage<R> {
  total: { lines: number; amount: number };
  lines: R[];
  choices: { value: string; lines: number }[];
}
export interface Payment {
  check_number?: string | null;
  paid_date?: string | null;
}
export interface SheetApi<R> {
  list: (params: Record<string, string | number>) => Promise<SheetPage<R>>;
  pay: (ids: string[], payment: Payment, reason?: string) => Promise<R[]>;
}

async function saved<R>(p: Promise<{ data: { data: { lines: R[] } } }>): Promise<R[]> {
  try {
    return (await p).data.data.lines;
  } catch (e) {
    const body = (e as { response?: { data?: { message?: string; needsReason?: boolean; warning?: boolean } } })?.response?.data;
    const message = body?.message || "Could not save. Nothing was changed.";
    throw body?.needsReason ? new NeedsReason(message, body.warning) : new Error(message);
  }
}
const sheetApi = <R>(list: string, pay: string): SheetApi<R> => ({
  list: async (params) => (await api.get<{ data: SheetPage<R> }>(list, { params })).data.data,
  pay: (ids, payment, reason) => saved<R>(api.put(pay, { ids, ...payment, reason })),
});

export const commissionSheetApi = {
  ...sheetApi<CommissionRow>("/api/payroll/sheet", "/api/payroll/sheet/payment"),
  stillOwed: (id: string, reason: string) => saved<CommissionRow>(api.post(`/api/payroll/sheet/${id}/still-owed`, { reason })),
};
export const dealerSheetApi = sheetApi<DealerPaymentRow>("/api/dealers/payments", "/api/dealers/payments");
