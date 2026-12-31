import { api } from "@/lib/api";

// Accounts: Darren's daily balances grid (day x account) and the days-of-balances / overdrawn tiles.
// Server: routes/accounts.route.ts GET /api/accounts/daily-balances (lib/dailyBalances.ts).

export interface DailyBalanceColumn {
  account: string;
  purpose: string | null;
  isDeposit: boolean;
  isCfas: boolean;
}

export interface DailyBalanceRow {
  date: string;
  cells: Record<string, number | null>;
  totalSent: number;
  cashOnHand: number;
  reported: number;
}

export interface DailyBalances {
  columns: DailyBalanceColumn[];
  grid: DailyBalanceRow[];
  daysOfBalances: number;
  oldest: string | null;
  newest: string | null;
  bookNewest: string | null;
  behind: number | null;
  overdrawn: { account: string; balance: number; date: string }[];
  daysBelowZero: number;
}

export const dailyBalancesApi = {
  async get(): Promise<DailyBalances> {
    const r = await api.get<{ success: boolean; data: DailyBalances; message?: string }>("/api/accounts/daily-balances");
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load daily balances");
    return r.data.data;
  },
};
