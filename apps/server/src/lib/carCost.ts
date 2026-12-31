// What counts in a car's TOTAL COST, in one place for every page: recon (PDI), inbound, outbound and kicked transport.
//
// RETAIL PDI IS NOT IN IT (2026-12-31). The sheet's TOTAL COST and GROSS are the wholesale leg and leave retail PDI out;
// it comes off RETAIL GROSS (RETAIL TOTAL - RETAIL PDI), so TOTAL GROSS carries it once. Counting it here too took it off
// twice: $98,900 on 142 cars of the 31 Dec sheet. The lines still show on the car, in Recon and as owed to vendors.
export const CAR_COST_TYPES = ["recon", "pdi", "transport_in", "transport_out", "other"];

const num = (v: unknown): number | null => {
  const x = Number(v);
  return v === null || v === undefined || v === "" || !Number.isFinite(x) ? null : x;
};

/** A car's retail PDI and retail gross: its retail PDI lines when it has any, else the sheet's figure. */
export function retailOf(v: Record<string, unknown>, lines: { total: unknown; n: unknown } | undefined): { total: number | null; pdi: number | null; gross: number | null } {
  const total = num(v.retail_total);
  const pdi = lines && Number(lines.n || 0) > 0 ? num(lines.total) : num(v.retail_pdi_total);
  const gross = total === null && pdi === null ? num(v.retail_gross) : (total || 0) - (pdi || 0);
  return { total, pdi, gross };
}
