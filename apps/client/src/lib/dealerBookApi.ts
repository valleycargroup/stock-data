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
  // only on a dealer from the dealer table (copied from the Auction, or a local dealer)
  key?: string;
  dealerId?: string;
  source?: "auction" | "local";
  aka?: string[];
}

// what a row or page is opened by: the dealer table key, or the SOLD TO name as before
export const dealerLinkKey = (d: Pick<DealerRow, "dealer" | "key">): string => d.key ?? d.dealer;

export interface DealerInfo {
  id: string;
  name: string;
  source: "auction" | "local";
  active: boolean;
  city: string | null;
  state: string | null;
  phone: string | null;
  email: string | null;
  billingContact: string | null;
  billingEmail: string | null;
  pulledAt: string | null;
  auction: AuctionActivity | null; // null: a local dealer, or an Auction that did not send the numbers
}

// The Auction's own numbers for a dealership
export interface AuctionActivity {
  purchases: number; // completed purchases (the vehicle's current PO only)
  purchasesAll: number; // every purchase order, any status
  lastPurchaseAt: string | null;
  vehiclesSold: number; // cars this dealership sold through the Auction (D2D)
}

// A dealer's cars in Stock Data's own book
export interface BookCounts {
  cars: number;
  sold: number;
  owedN: number;
  owedAmt: number;
}

export interface DealerSuggestion {
  dealerId: string;
  name: string;
  city: string | null;
  state: string | null;
  score: number;
  auctionCars: number;
  sameName: boolean;
  active: boolean;
  auction: AuctionActivity | null;
  book: BookCounts;
}

export interface UnmatchedDealerName {
  name: string;
  spellings: string[];
  cars: number;
  owedN: number;
  owedAmt: number;
  sharedBy: number; // 2+: that many Auction dealers have exactly this name, so it is never linked by itself
  suggestions: DealerSuggestion[];
  skipped: { by: string | null; at: string } | null;
}

export interface DealerAlias {
  id: string;
  alias: string;
  source: "auction" | "hand" | "sheet";
  dealerId: string;
  dealerName: string;
  dealerSource: "auction" | "local";
  createdBy: string | null;
  createdAt: string;
  cars: number;
  owedN: number;
  owedAmt: number;
  sharedBy: number; // 2+: needs a check, two Auction dealers share this linked name
  archived: { at: string; by: string | null; reason: string | null; carsWaiting: number } | null;
}

export interface DealerMatching {
  dealers: { auction: number; local: number; active: number; lastPulledAt: string | null; sharedNames: number; needsCheck: number };
  cars: { byAuction: number; byAlias: number; unlinked: number };
  unmatched: UnmatchedDealerName[];
  aliases: DealerAlias[];
  recent: { at: string; by: string | null; action: string; dealerName: string | null; alias: string | null; detail: string | null; reason: string | null }[];
}

export interface AliasImpact {
  aliasId: string;
  alias: string;
  dealerId: string;
  dealerName: string;
  dealerSource: "auction" | "local";
  cars: number;
  owedN: number;
  owedAmt: number;
  removesLocalDealer: boolean;
}

export interface ReportDealer {
  dealerId: string;
  auctionId: string | null;
  name: string;
  city: string | null;
  state: string | null;
  source: "auction" | "local";
  active: boolean;
  email: string | null;
  billingEmail: string | null;
  auction: AuctionActivity | null;
  book: BookCounts;
  auctionUrl: string | null;
}

export interface DuplicateGroup {
  sameName: boolean;
  score: number;
  withSales: number;
  members: ReportDealer[];
  needsCheck: { alias: string; dealerName: string; cars: number }[];
}

export interface DealerReports {
  duplicateScore: number;
  duplicates: DuplicateGroup[];
  noBillingEmail: {
    owing: ReportDealer[];
    all: ReportDealer[];
    unlinkedOwing: { names: number; cars: number; amount: number };
  };
}

export interface DealerChoice {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  source: "auction" | "local";
  active: boolean;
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
  // every car linked to the dealer (what "In the book" counts, as on Match dealer names), and those of them with no
  // sale date yet (stock # or VIN); `all` is the sold ones
  linkedCars?: number;
  noSaleDate?: string[];
  dealerInfo?: DealerInfo;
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
  // the dealer table (lib/dealerBook.ts on the server)
  async tableStatus(): Promise<{ dealers: number }> {
    const r = await api.get<ApiResponse<{ dealers: number }>>("/api/dealers/names/status");
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to read the dealer table");
    return r.data.data;
  },
  async matching(): Promise<DealerMatching> {
    const r = await api.get<ApiResponse<DealerMatching>>("/api/dealers/names/matching");
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load the names");
    return r.data.data;
  },
  async choices(): Promise<DealerChoice[]> {
    const r = await api.get<ApiResponse<DealerChoice[]>>("/api/dealers/names/choices");
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to list the dealers");
    return r.data.data;
  },
  async link(name: string, dealerId: string): Promise<void> {
    const r = await api.post<ApiResponse<unknown>>("/api/dealers/names/link", { name, dealerId });
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to link the name");
  },
  async keepLocal(name: string): Promise<void> {
    const r = await api.post<ApiResponse<unknown>>("/api/dealers/names/local", { name });
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to keep the name as a local dealer");
  },
  async skip(name: string, skipped: boolean): Promise<void> {
    const r = await api.post<ApiResponse<unknown>>("/api/dealers/names/skip", { name, skipped });
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to skip the name");
  },
  async aliasImpact(aliasId: string): Promise<AliasImpact> {
    const r = await api.get<ApiResponse<AliasImpact>>(`/api/dealers/names/aliases/${encodeURIComponent(aliasId)}/impact`);
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to work out what unlinking would do");
    return r.data.data;
  },
  // the server refuses (409) unless confirm is the exact name and reason has 5+ characters
  async unlink(aliasId: string, confirm: string, reason: string): Promise<void> {
    const r = await api.post<ApiResponse<unknown>>(`/api/dealers/names/aliases/${encodeURIComponent(aliasId)}/unlink`, { confirm, reason });
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to unlink the name");
  },
  async restore(aliasId: string): Promise<void> {
    const r = await api.post<ApiResponse<unknown>>(`/api/dealers/names/aliases/${encodeURIComponent(aliasId)}/restore`);
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to restore the name");
  },
  async reports(): Promise<DealerReports> {
    const r = await api.get<ApiResponse<DealerReports>>("/api/dealers/names/reports");
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to build the dealer reports");
    return r.data.data;
  },
};

// The message the server sent with a 400 (axios puts it on error.response), else the error's own text
export function errorText(error: unknown): string | undefined {
  const data = (error as { response?: { data?: { message?: string } } })?.response?.data;
  if (data?.message) return data.message;
  return error instanceof Error ? error.message : undefined;
}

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
