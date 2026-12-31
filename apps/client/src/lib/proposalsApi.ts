import { api } from "@/lib/api";

// Proposed changes (server lib/proposals.ts): asked for from outside Stock Data, applied only once approved here.
export interface ProposalPreviewField {
  field: string;
  label: string;
  now: string | null;
  proposed: string | null;
}
export interface Proposal {
  id: string;
  kind: "car" | "bc_commission";
  vehicle_id: string | null;
  vin: string | null;
  stock_number: string | null;
  payload: Record<string, unknown>;
  reason: string | null;
  proposed_by_email: string;
  proposed_by_name: string | null;
  status: "pending" | "applying" | "approved" | "rejected" | "withdrawn";
  applied: Record<string, any> | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
  preview:
    | { fields: ProposalPreviewField[] }
    | { person: string; amount: number; lines: { person: string; amount: number; paid: boolean; typed: boolean }[]; updates: boolean }
    | null;
}

const msg = (e: any, fallback: string) => new Error(e?.response?.data?.message || e?.message || fallback);

export const proposalsApi = {
  async list(status: "pending" | "decided" = "pending"): Promise<Proposal[]> {
    try {
      return (await api.get("/api/proposals", { params: { status } })).data.data;
    } catch (e) {
      throw msg(e, "Failed to load proposed changes");
    }
  },
  async count(): Promise<number> {
    try {
      return (await api.get("/api/proposals/count")).data.data.pending;
    } catch {
      return 0;
    }
  },
  async approve(id: string, payload: Record<string, unknown> | null, note: string | null) {
    try {
      return (await api.post(`/api/proposals/${id}/approve`, { payload, note })).data.data;
    } catch (e) {
      throw msg(e, "Failed to approve");
    }
  },
  async reject(id: string, note: string | null) {
    try {
      await api.post(`/api/proposals/${id}/reject`, { note });
    } catch (e) {
      throw msg(e, "Failed to reject");
    }
  },
};
