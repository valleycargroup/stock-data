import { api } from "@/lib/api";
import type { ScenarioId } from "@/testing/testPlan";

// The Testing tab's server calls (Tech Support only; apps/server/src/routes/testing.route.ts).

export type SystemId = "stock_data" | "crm" | "fleet_command" | "auction";
export type FeedId = "crm" | "fleet_command" | "auction";
export type ResultStatus = "pass" | "fail" | "blocked" | "skipped" | "resolved";

export interface ScenarioStatus {
  id: ScenarioId;
  label: string;
  summary: string;
  creates: string[];
  systems: SystemId[];
  pulls: FeedId[];
  available: boolean;
  unavailable: string | null;
  created: { at: string; by: string | null; dataDate: string | null; counts: Record<string, number>; notes: string[] } | null;
  // feeds this scenario pulls that were pulled (by hand or the schedule) after it was created
  pulledSince: { feed: FeedId; at: string; by: string | null }[];
}

export interface TestingStatus {
  enabled: boolean;
  reason: string | null;
  systems: Record<"crm" | "fleet_command" | "auction", { label: string; connected: boolean; problem: string | null }>;
  settingsNotedAt: string | null;
  scenarios: ScenarioStatus[];
}

export interface ClearResult {
  cleared: string[];
  counts: Record<string, number>;
  problems: string[];
  settingsPutBack: boolean;
}

export interface TestRun {
  id: string;
  name: string;
  started_by: string | null;
  started_at: string;
  recorded?: number;
  passed?: number;
  failed?: number;
  blocked?: number;
  skipped?: number;
  resolved?: number;
}

export interface TestResult {
  case_id: string;
  status: ResultStatus;
  note: string | null;
  tester_email: string | null;
  at: string;
}

type Wrapped<T> = { success: boolean; data: T; message?: string };
const unwrap = <T>(r: { data: Wrapped<T> }) => {
  if (!r.data.success) throw new Error(r.data.message || "The request failed");
  return r.data.data;
};

// the server's own words when it refuses (switched off, scenario already there, feed paused...)
export const errorText = (e: unknown): string => {
  const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
  return m || (e instanceof Error ? e.message : String(e));
};

export const testingApi = {
  status: async () => unwrap<TestingStatus>(await api.get("/api/testing/status")),
  create: async (id: ScenarioId) =>
    unwrap<{ scenario: string; label: string; dataDate: string; counts: Record<string, number>; notes: string[]; pulls: FeedId[] }>(await api.post(`/api/testing/scenarios/${id}/create`)),
  clear: async (id: ScenarioId) => unwrap<ClearResult>(await api.post(`/api/testing/scenarios/${id}/clear`)),
  clearAll: async () => unwrap<ClearResult>(await api.post("/api/testing/clear-all")),
  pull: async (feed: FeedId) => unwrap<Record<string, unknown>>(await api.post(`/api/testing/pull/${feed}`)),
  runs: async () => unwrap<TestRun[]>(await api.get("/api/testing/runs")),
  startRun: async (name: string) => unwrap<TestRun>(await api.post("/api/testing/runs", { name })),
  results: async (runId: string) => unwrap<{ run: TestRun; results: TestResult[] }>(await api.get(`/api/testing/runs/${runId}/results`)),
  record: async (runId: string, caseId: string, status: ResultStatus, note: string | null) =>
    unwrap<TestResult>(await api.post(`/api/testing/runs/${runId}/results`, { caseId, status, note })),
};

// The headline figures when a scenario was created ("before") and now, for before / after checks
export interface FigureRow { group: string; label: string; money: boolean; before: number | null; now: number }
export const testingFiguresApi = {
  get: async (id: ScenarioId) => unwrap<{ createdAt: string | null; rows: FigureRow[] }>(await api.get(`/api/testing/scenarios/${id}/figures`)),
};

// every result recorded for one case in a run, oldest first
export const testingHistoryApi = {
  get: async (runId: string, caseId: string) =>
    unwrap<{ status: ResultStatus; note: string | null; tester_email: string | null; at: string }[]>(await api.get(`/api/testing/runs/${runId}/history`, { params: { caseId } })),
};

// ticks on walkthrough steps (OK / failed), per run
export const testingStepsApi = {
  list: async (runId: string) =>
    unwrap<{ case_id: string; step: number; status: "ok" | "fail"; step_text: string; tester_email: string | null; at: string }[]>(await api.get(`/api/testing/runs/${runId}/steps`)),
  set: async (runId: string, caseId: string, step: number, status: "ok" | "fail" | null, text: string) =>
    unwrap<unknown>(await api.put(`/api/testing/runs/${runId}/steps`, { caseId, step, status, text })),
};
