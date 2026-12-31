import { api } from "@/lib/api";

// Calls for the titles / dealers / reps package (2026-12-04): title notes, the DELIVERED upload, unmatched cost
// lines, when each sheet was last uploaded, dealer name merges and the CRM channel check. Kept in its own file so
// lib/api.ts stays as it was.

interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
}

async function get<T>(path: string): Promise<T> {
  const r = await api.get<ApiResponse<T>>(path);
  if (!r.data.success) throw new Error(r.data.message ?? "Failed to load");
  return r.data.data;
}
async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await api.post<ApiResponse<T>>(path, body);
  if (!r.data.success) throw new Error(r.data.message ?? "Failed to save");
  return r.data.data;
}
async function upload<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("file", file);
  const r = await api.post<ApiResponse<T>>(path, form, { headers: { "Content-Type": "multipart/form-data" } });
  if (!r.data.success) throw new Error(r.data.message ?? "Import failed");
  return r.data.data;
}

// ---------------------------------------------------------------- title notes

export interface TitleNote {
  id: string;
  vin: string;
  note_date: string | null;
  source: string | null;
  status: string | null;
  note: string | null;
  uploaded_by: string | null;
  uploaded_at: string;
}
export interface TitleNotesResult {
  rawRows: number;
  withVin: number;
  added: number;
  alreadyHad: number;
  matched: number;
  notInBook: number;
}
export const titleNotesApi = {
  import: (file: File) => upload<TitleNotesResult>("/api/titles/import/notes", file),
  forCar: (id: string) => get<TitleNote[]>(`/api/titles/${id}/notes`),
};

// ---------------------------------------------------------------- DELIVERED and the uploads list

export interface DeliveredResult {
  rawRows: number;
  rows: number;
  dated: number;
  dateless: number;
  datesWritten: number;
  flagged: number;
  flagsCleared: number;
  bookHasDate: number;
  keptByOwner: number;
  notFound: number;
  ambiguous: number;
}
export interface UploadRow {
  file: string;
  source: string;
  page: string;
  lastAt: string | null;
  by: string | null;
  fileName: string | null;
  result: Record<string, number> | null;
  uploads: number;
}
export const deliveredApi = {
  import: (file: File) => upload<DeliveredResult>("/api/rules/delivered/import", file),
  uploads: () => get<{ rows: UploadRow[]; loggedSince: string | null }>("/api/rules/uploads"),
};

// ---------------------------------------------------------------- CRM: cars whose channel a person has not checked

export interface ChannelToCheck {
  id: string;
  vin: string;
  stock_number: string | null;
  channel: string | null;
  channel_check: string;
  from_raw: string | null;
  origin: string | null;
  created_at: string;
}
export const channelCheckApi = {
  confirm: (id: string, channel: string) => post<unknown>(`/api/crm-feed/channel/${id}/confirm`, { channel }),
};

// ---------------------------------------------------------------- dealer names kept apart from the automatic merge

export interface KeptApartName {
  id: string;
  name: string;
  reason: string;
  created_by: string | null;
  created_at: string;
  undone_at: string | null;
  undone_by: string | null;
  undo_reason: string | null;
}
export const dealerKeepApartApi = {
  list: () => get<KeptApartName[]>("/api/dealers/names/kept-apart"),
  keepApart: (name: string, reason: string) => post<unknown>("/api/dealers/names/keep-apart", { name, reason }),
  undo: (id: string, reason: string) => post<unknown>(`/api/dealers/names/merges/${id}/undo`, { reason }),
};
