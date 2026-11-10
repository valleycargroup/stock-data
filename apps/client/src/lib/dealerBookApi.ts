import { api } from "@/lib/api";

// The Dealers tab (Darren's 17 Sept dealer face): tiles, every dealer in the book, a dealer's whole
// position, statements, and Michelle's chase notes from CHECK_STATUS. Server: routes/dealers.route.ts.

interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
}

export interface DealerRow {
  dealer: string;
  bought: number;
  revenue: number;
  gross: number;
  owedN: number;
  owedAmt: number;
  o30N: number;
  o30Amt: number;
  expN: number;
  expAmt: number;
  oldest: number;
  notes: number;
}

export interface DealerBookSummary {
  asOf: string;
  dealersInBook: number;
  owing: { dealers: number; units: number; amount: number };
  exposed: { units: number; amount: number };
  over30: { units: number; amount: number };
  oldest: { days: number; vin: string; id: string; dealer: string | null } | null;
  dealers: DealerRow[];
  chase: {
    uploadedAt: string | null;
    uploadedBy: string | null;
    notes: number;
    onOwedCars: number;
    owedWithoutNote: number;
  };
}

export interface DealerCar {
  id: string;
  vin: string;
  stock_number: string | null;
  location: string;
  sale_date: string | null;
  sale_price: number | null;
  gross: number | null;
  owed: boolean;
  days: number | null;
  delivered_at: string | null;
  title_status: string | null;
  title_shipped_at: string | null;
  title_in_house: boolean;
  title_gone: boolean;
  exposed: boolean;
  chase_note: string | null;
  sold_to: string | null;
}

export interface DealerPosition extends DealerRow {
  asOf: string;
  gpu: number;
  owed: DealerCar[];
  all: DealerCar[];
}

export interface CheckStatusImportResult {
  rawRows: number;
  notes: number;
  inBook: number;
  onOwedCars: number;
  replaced: number;
}

export type DealerCarSet = "owed" | "exposed" | "over30";

export const dealerBookApi = {
  async summary(): Promise<DealerBookSummary> {
    const r = await api.get<ApiResponse<DealerBookSummary>>("/api/dealers/summary");
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load dealers");
    return r.data.data;
  },
  async position(dealer: string): Promise<DealerPosition> {
    const r = await api.get<ApiResponse<DealerPosition>>(`/api/dealers/${encodeURIComponent(dealer)}`);
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load dealer");
    return r.data.data;
  },
  async cars(set: DealerCarSet): Promise<{ asOf: string; cars: DealerCar[] }> {
    const r = await api.get<ApiResponse<{ asOf: string; cars: DealerCar[] }>>("/api/dealers/cars", { params: { set } });
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to list the cars");
    return r.data.data;
  },
  async importCheckStatus(file: File): Promise<CheckStatusImportResult> {
    const formData = new FormData();
    formData.append("file", file);
    const r = await api.post<ApiResponse<CheckStatusImportResult>>("/api/dealers/import/check-status", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    if (!r.data.success) throw new Error(r.data.message ?? "Import failed");
    return r.data.data;
  },
};

// ---- Statements: Darren's three billing rules (9 Sept 2026: "some dealers only pay us when the
// vehicle's been delivered and the title's been sent. Some pay for everything. Some pay when the
// vehicle's delivered and it doesn't matter if the title's sent."). Strictest first; the sets nest.

export interface StatementRule {
  key: "both" | "delivered" | "all";
  label: string;
  note: string;
}

export const STATEMENT_RULES: StatementRule[] = [
  { key: "both", label: "Delivered and title sent", note: "the strictest: only cars where the vehicle and the title have both gone out" },
  { key: "delivered", label: "Delivered", note: "the car has gone out; the title may or may not have followed" },
  { key: "all", label: "Everything sold", note: "every car sold and not paid for, delivered or not" },
];

export function statementSet(owed: DealerCar[], key: StatementRule["key"]): DealerCar[] {
  if (key === "both") return owed.filter((c) => !!c.delivered_at && c.title_gone);
  if (key === "delivered") return owed.filter((c) => !!c.delivered_at);
  return owed.slice();
}

const cents = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// The book's title test (title shipped date or status Clear), the same one Fully exposed uses. No date is
// printed: the book's shipped date is filled both by the Titles page's "mark sent" and by the TITLES_SHIPPED
// upload (titles shipped to our titles department), so it is not reliably the day it went to the dealer.
function titleText(c: DealerCar): string {
  return c.title_gone ? "title sent" : "title not sent";
}

// One builder for the copy and the email text, as Darren had it. The chase notes are our own working
// record: they go on the copy for us (internal), never on the text meant for the dealer.
export function statementText(
  dealer: string,
  asOf: string,
  set: DealerCar[],
  rule: StatementRule,
  opts: { internal: boolean },
): { text: string; total: number } {
  const total = set.reduce((s, c) => s + (c.sale_price || 0), 0);
  const out = [
    `Statement for ${dealer}`,
    `As of ${asOf}`,
    "",
    `Covering: ${rule.label}`,
    "",
    `Outstanding: ${set.length} vehicle${set.length === 1 ? "" : "s"}, ${cents(total)}`,
    "",
  ];
  set
    .slice()
    .sort((a, b) => (b.days ?? 0) - (a.days ?? 0))
    .forEach((c) => {
      out.push(
        [
          c.stock_number || c.vin,
          c.vin,
          `sold ${c.sale_date ?? "?"}`,
          `${c.days ?? 0} days`,
          cents(c.sale_price || 0),
          c.delivered_at ? `delivered ${c.delivered_at}` : "not delivered",
          titleText(c),
        ].join("  ·  "),
      );
      if (opts.internal && c.chase_note) out.push(`        note: ${c.chase_note}`);
    });
  out.push("", `Total due: ${cents(total)}`);
  return { text: out.join("\n"), total };
}

// Clipboard with a fallback for browsers or pages where navigator.clipboard is not allowed.
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the textarea copy
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
