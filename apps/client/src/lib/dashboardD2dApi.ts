import { api } from "@/lib/api";

// The dashboard-d2d package (2026-12-04): the retail back-end on the Dashboard, the standing adjustments
// (ADJ_RULES), the goodwill and assistance register (GOODWILL_TP_ASSISTANCE), the D2D deals' own transport and
// PDI (the four AUCTION_ tabs), and the settings for Darren's open questions.

interface Resp<T> {
  success: boolean;
  data: T;
  message?: string;
}

async function get<T>(url: string, params?: Record<string, unknown>, what = "Failed to load"): Promise<T> {
  const r = await api.get<Resp<T>>(url, { params });
  if (!r.data.success) throw new Error(r.data.message ?? what);
  return r.data.data;
}

async function upload<T>(url: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("file", file);
  try {
    const r = await api.post<Resp<T>>(url, form, { headers: { "Content-Type": "multipart/form-data" } });
    if (!r.data.success) throw new Error(r.data.message ?? "Upload failed");
    return r.data.data;
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    throw new Error(message || (error instanceof Error ? error.message : "Upload failed"));
  }
}

// ---------------------------------------------------------------- Dashboard: the retail back-end
export interface RetailLeg {
  cars: number;
  gross: number;
  retailTotal: number;
  retailPdi: number;
  retailGross: number;
  doc: number;
  reconFee: number;
  totalGross: number;
  workedTotalGross: number;
  retailGrossOff: number;
}
export interface DashboardRetail {
  year: number;
  units: number;
  gross: number;
  pack: number;
  backEnd: number;
  backEndParts: { retailGross: number; doc: number; reconFee: number };
  backEndCars: number;
  gpu: number;
  gpuBackEnd: number;
  gpuBoth: number;
  backEndPerCar: number;
  packPerCar: number;
  leg: RetailLeg | null;
  bookGross: number; // the Gross tile's figure
  bookGpu: number;
  retailPdiInBookGross: number; // retail PDI lines the book's gross already takes off the retail cars (put back in their wholesale leg)
  anyRetailInBook: boolean;
}
export const retailApi = {
  get: (year: number) => get<DashboardRetail>("/api/dashboard/retail", { year }, "Failed to load the retail figures"),
};
