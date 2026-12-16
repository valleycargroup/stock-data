import { api } from "@/lib/api";

// QuickBooks (read-only; server lib/quickbooks/payments.ts): payment dates for the book.
export type QbStatus = "counts" | "check" | "not_matched" | "skipped" | "ignored" | "gone";

export interface QbRun {
  id: string;
  started_at: string;
  finished_at: string | null;
  run_by: string | null;
  ok: boolean | null;
  error: string | null;
  found: number | null;
  written: number | null;
  to_check: number | null;
  not_matched: number | null;
}

export interface QbState {
  keysSet: boolean;
  environment: "sandbox" | "production";
  redirectUri: string;
  connection: {
    company: string | null;
    realmId: string;
    environment: "sandbox" | "production";
    connectedBy: string | null;
    connectedAt: string;
    lastError: string | null;
    refreshExpiresAt: string | null;
  } | null;
  writeDates: boolean;
  pullMinutes: number;
  lookbackDays: number;
  sellerAccounts: { id: string; name: string }[];
  counts: Partial<Record<QbStatus, number>>;
  runs: QbRun[];
  running: boolean;
}

export interface QbPayment {
  key: string;
  entity: string;
  txn_id: string;
  kind: string;
  direction: "out" | "in";
  doc_number: string | null;
  txn_date: string | null;
  amount: string | number | null;
  party: string | null;
  memo: string | null;
  accounts: { id: string; name: string }[] | null;
  on_chosen_account: boolean;
  vehicle_id: string | null;
  matched_by: string | null;
  picked_by_hand: boolean;
  field: "paid_for_at" | "dealer_paid_at" | null;
  status: QbStatus;
  reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  vin: string | null;
  stock_number: string | null;
  car_paid_for_at: string | null;
  car_dealer_paid_at: string | null;
  field_owner: string | null;
}

export interface QbAccount {
  id: string;
  name: string;
  type: string;
}

const msg = (e: any, fallback: string) => new Error(e?.response?.data?.message || e?.message || fallback);

async function call<T>(fn: () => Promise<{ data: { data: T } }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data.data;
  } catch (e) {
    throw msg(e, fallback);
  }
}

export const quickbooksApi = {
  status: () => call<QbState>(() => api.get("/api/quickbooks/status"), "Failed to load QuickBooks"),
  payments: (status: QbStatus) => call<QbPayment[]>(() => api.get("/api/quickbooks/payments", { params: { status } }), "Failed to load the payments"),
  pull: () => call<{ found: number; counts: number; toCheck: number; notMatched: number; written: number; writing: boolean }>(() => api.post("/api/quickbooks/pull"), "QuickBooks pull failed"),
  use: (key: string, car?: string) =>
    call<{ written: number; writing: boolean }>(() => api.post(`/api/quickbooks/payments/${encodeURIComponent(key)}/use`, car ? { car } : {}), "Could not use that payment"),
  ignore: (key: string) => call<{ written: number }>(() => api.post(`/api/quickbooks/payments/${encodeURIComponent(key)}/ignore`), "Could not ignore that payment"),
  reset: (key: string) => call<{ written: number }>(() => api.post(`/api/quickbooks/payments/${encodeURIComponent(key)}/reset`), "Could not put that payment back"),
  connect: () => call<{ url: string }>(() => api.post("/api/quickbooks/connect"), "Could not start connecting"),
  async disconnect(): Promise<void> {
    try {
      await api.post("/api/quickbooks/disconnect");
    } catch (e) {
      throw msg(e, "Could not disconnect QuickBooks");
    }
  },
  accounts: () => call<QbAccount[]>(() => api.get("/api/quickbooks/accounts"), "Could not read the accounts"),
  save: (s: { writeDates?: boolean; pullMinutes?: number; lookbackDays?: number; sellerAccounts?: { id: string; name: string }[] }) =>
    call<{ written: number }>(() => api.put("/api/quickbooks/settings", s), "Could not save the QuickBooks settings"),
};

// Where a payment is in QuickBooks Online (opens in a new tab; the person signs in to QuickBooks there)
export function qbLink(p: QbPayment, environment: "sandbox" | "production"): string | null {
  const host = environment === "production" ? "https://app.qbo.intuit.com" : "https://app.sandbox.qbo.intuit.com";
  const path: Record<string, string> = {
    Purchase: p.kind === "Check" ? "check" : "expense",
    BillPayment: "billpayment",
    Payment: "recvpayment",
    SalesReceipt: "salesreceipt",
    Deposit: "deposit",
  };
  return path[p.entity] ? `${host}/app/${path[p.entity]}?txnId=${encodeURIComponent(p.txn_id)}` : null;
}
