import { api } from "@/lib/api";
import { NeedsReason } from "@/lib/costReportsApi";

// Payment Review (server: lib/paymentReview.ts)
export interface ReviewLine {
  id: string;
  taken: boolean; // another job was already answered with it
  sameVendor: boolean;
  vendor: string | null;
  what: string | null;
  amount: number;
  date: string | null;
  check_number: string | null;
  paid_date: string | null;
}
interface Job {
  id: string;
  vehicle_id: string | null;
  vin: string | null;
  stock_number: string | null;
  job: string;
  vendor: string | null;
  amount: number;
  date: string | null;
}
export interface ReviewJob extends Job {
  sameVendor: boolean;
  together: number; // how many jobs the line covers together
  match: ReviewLine | null;
  why: "nodate" | "unpaid" | "near" | "vendor" | "amount" | "shared" | "nocar" | "sent" | null;
  lines: ReviewLine[];
}
export interface DoneJob extends Job {
  answer: "line" | "added" | "nothing";
  line: string | null;
  line_check: string | null;
  line_paid: string | null;
  line_gone: boolean;
  clear: boolean;
  note: string | null;
  by: string | null;
  at: string;
}
// Costs to check (server: lib/costsToCheck.ts)
export interface CostToCheck {
  id: string;
  vehicle_id: string;
  vin: string | null;
  stock_number: string | null;
  kind: string;
  vendor: string | null;
  amount: number;
  date: string | null;
  why: "double" | "placeholder" | "date";
  other?: string | null; // the line it looks the same as
  answer?: "keep" | "out"; // answered ones only
  by?: string | null;
  at?: string;
}
// Send to Fleet Command (server: lib/fleetCommandPayments.ts)
export interface PaidJob {
  id: string;
  vehicle_id: string | null;
  vin: string | null;
  stock_number: string | null;
  job: string;
  vendor: string | null;
  amount: number;
  check_number: string | null;
  paid_date: string;
  sent_by?: string | null; // sent ones only
  sent_at?: string;
}
export interface PaymentReview {
  fleet?: { ready: PaidJob[]; sent: PaidJob[] }; // only for someone who can send them
  costs: { open: CostToCheck[]; answered: CostToCheck[] };
  clear: ReviewJob[];
  clearWaiting?: number; // how many clear matches wait for Tech Support, for someone who can't confirm them
  review: ReviewJob[];
  done: DoneJob[];
  updatedAt: string | null;
}
export interface PaymentFields {
  check_number?: string | null;
  paid_date?: string | null;
  reason?: string;
}

const CHUNK = 500;
async function post(path: string, body: unknown, onSkipped?: (why: string[]) => void): Promise<number> {
  try {
    const r = await api.post<{ data: { count: number; skipped?: string[] } }>(`/api/payment-review/${path}`, body);
    onSkipped?.(r.data.data.skipped ?? []);
    return r.data.data.count;
  } catch (e) {
    const b = (e as { response?: { data?: { message?: string; needsReason?: boolean } } })?.response?.data;
    const message = b?.message || "Could not save.";
    throw b?.needsReason ? new NeedsReason(message) : new Error(message);
  }
}
// a long list goes 500 at a time
async function inParts(path: string, ids: string[], onPart?: (done: number) => void, more: object = {}) {
  let n = 0;
  for (let i = 0; i < ids.length; i += CHUNK) {
    n += await post(path, { ids: ids.slice(i, i + CHUNK), ...more });
    onPart?.(n);
  }
  return n;
}

export const paymentReviewApi = {
  async load(): Promise<PaymentReview> {
    const r = await api.get<{ success: boolean; data: PaymentReview; message?: string }>("/api/payment-review");
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load the list");
    return r.data.data;
  },
  confirm: (ids: string[], onPart?: (done: number) => void) => inParts("confirm", ids, onPart),
  send: (ids: string[], onPart?: (done: number) => void) => inParts("send", ids, onPart),
  undo: (ids: string[], onPart?: (done: number) => void) => inParts("undo", ids, onPart),
  answerCosts: (ids: string[], answer: "keep" | "out") => inParts("costs/answer", ids, undefined, { answer }),
  undoCosts: (ids: string[]) => inParts("costs/undo", ids),
  // 200 jobs at a time, so Fleet Command never has hundreds of cars locked at once
  async fleet(ids: string[], action: "paid" | "undo", onPart: (done: number) => void): Promise<{ count: number; skipped: string[] }> {
    const skipped: string[] = [];
    let count = 0;
    for (let i = 0; i < ids.length; i += 200) {
      count += await post("fleet", { ids: ids.slice(i, i + 200), action }, (why) => skipped.push(...why));
      onPart(count);
    }
    return { count, skipped };
  },
  settle: (ids: string[], payment: PaymentFields) => post("settle", { ids, ...payment }),
  answer: (body: { id: string; choice: "line" | "add" | "nothing"; lineId?: string; note?: string } & PaymentFields) => post("answer", body),
};
