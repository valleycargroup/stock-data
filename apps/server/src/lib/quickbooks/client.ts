// A small QuickBooks Online client that only READS (query, company info). Stock Data never writes to QuickBooks:
// there is deliberately no create / update / delete here. Refreshes the token and tries once more on a 401.
import { MINOR_VERSION, apiBase } from "./config";
import { accessToken, qboFetch } from "./connection";

export class QboError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function get(path: string, retried = false): Promise<any> {
  const { token, realmId, environment } = await accessToken(retried);
  const sep = path.includes("?") ? "&" : "?";
  const url = `${apiBase(environment)}/v3/company/${realmId}/${path}${sep}minorversion=${MINOR_VERSION}`;
  const r = await qboFetch(url, { method: "GET", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  if (r.status === 401 && !retried) return get(path, true);
  const data: any = await r.json().catch(() => ({}));
  const fault = data?.Fault?.Error?.[0];
  if (!r.ok || fault) {
    const msg = fault ? [fault.Message, fault.Detail].filter(Boolean).join(": ") : `HTTP ${r.status}`;
    throw new QboError(msg, r.status);
  }
  return data;
}

// Single quotes in a query value are escaped with a backslash (Intuit's query language).
export const q = (s: string) => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export async function query<T = any>(entity: string, where = "", pageSize = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let start = 1; ; start += pageSize) {
    const sql = `select * from ${entity}${where ? " where " + where : ""} startposition ${start} maxresults ${pageSize}`;
    const data = await get(`query?query=${encodeURIComponent(sql)}`);
    const rows: T[] = data?.QueryResponse?.[entity] || [];
    out.push(...rows);
    if (rows.length < pageSize) return out;
  }
}

export async function companyInfo(): Promise<any> {
  const { realmId } = await accessToken();
  const data = await get(`companyinfo/${realmId}`);
  return data.CompanyInfo;
}
