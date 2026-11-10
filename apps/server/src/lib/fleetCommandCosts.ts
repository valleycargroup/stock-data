import type { Knex } from "knex";
import db from "./db";
import { baseVin } from "./vin";
import { getSetting } from "./appSettings";

// Recon and transport costs from Fleet Command into the book (VB-811). Runs as the second half of every
// Fleet Command pull. Fleet Command sends each car with ALL its current cost lines, each with an id that
// never changes (fc:recon:<car>:<category>:ws|retail, fc:trans:<car>:in|out|kick<n>:in|out), so:
//   - a line seen before is updated in place (amount, vendor, date, approved / paid / check number);
//   - a new line is added;
//   - a Fleet Command line no longer sent is removed (the job was undone or re-priced away there).
// THE SHEET WINS, as with every other feed: when a car already has lines of a kind from the spreadsheet
// upload (PDI / RETAIL PDI / IN TRANS / OUT TRANS / KICKED TRANS), Fleet Command's lines of that kind are
// not written for that car, so nothing is counted twice. They are counted as "sheet has it" instead.
// Paying stays in Fleet Command (its Payment Queue); here a line only shows whether it is paid.
// Settings > "Recon and transport costs from Fleet Command" turns this off (on by default).

interface FcLine {
  id: string;
  kind: "recon_ws" | "recon_retail" | "transport_in" | "transport_out" | "kicked_transport";
  category: string | null;
  vendor: string | null;
  amount: number;
  date: string | null;
  approved: boolean;
  paid: boolean;
  paidDate: string | null;
  checkNumber: string | null;
  note: string | null;
}
interface FcCar {
  vehicleId: string;
  vin: string | null;
  stockNumber: string | null;
  lines: FcLine[];
}

export interface CostPullResult {
  skipped: string | null;
  cars: number;
  linesSent: number;
  added: number;
  updated: number;
  removed: number;
  sheetHasIt: number;
  noBookRow: number;
}

// the book's cost_type for each kind, and the group the sheet-wins check looks at
const COST_TYPE: Record<FcLine["kind"], string> = {
  recon_ws: "pdi",
  recon_retail: "retail_pdi",
  transport_in: "transport_in",
  transport_out: "transport_out",
  kicked_transport: "other",
};
const GROUP: Record<FcLine["kind"], string> = {
  recon_ws: "recon",
  recon_retail: "recon",
  transport_in: "transport_in",
  transport_out: "transport_out",
  kicked_transport: "kicked",
};
const sheetGroup = (costType: string, description: string | null): string | null => {
  if (costType === "pdi" || costType === "retail_pdi") return "recon";
  if (costType === "transport_in" || costType === "transport_out") return costType;
  if (costType === "other" && (description || "").startsWith("[KICKED]")) return "kicked";
  return null;
};

const label = (s: string) => s.replace(/(^|_)([a-z])/g, (_m, sp, c) => (sp ? " " : "") + c.toUpperCase());
function describe(line: FcLine): string {
  const parts: string[] = [];
  if (line.kind === "kicked_transport") parts.push("[KICKED] transport");
  else if (line.category) parts.push(`${label(line.category)}${line.kind === "recon_retail" ? " (retail)" : ""}`);
  else parts.push(line.kind === "transport_in" ? "Inbound transport" : "Outbound transport");
  if (line.note) parts.push(line.note);
  parts.push("from Fleet Command");
  return parts.join(" · ");
}

async function fetchCostLines(baseUrl: string, apiKey: string): Promise<FcCar[] | null> {
  const response = await fetch(`${baseUrl}/api/integrations/stock-data/cost-lines`, {
    headers: { "x-stock-data-api-key": apiKey },
    signal: AbortSignal.timeout(60000),
  });
  // a Fleet Command from before the cost feed has no such endpoint: nothing to do yet
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Fleet Command answered ${response.status} for cost lines`);
  const body = (await response.json()) as { vehicles?: FcCar[] };
  if (!Array.isArray(body.vehicles)) throw new Error("Fleet Command's cost answer had no vehicle list");
  return body.vehicles;
}

// The book row a Fleet Command car's costs belong to: the row with exactly its VIN, else the newest row
// for the same car (a buyback row), else by stock number.
async function bookRowFinder(trx: Knex.Transaction) {
  const rows: { id: string; vin: string; stock_number: string | null; purchase_date: string | null }[] = await trx("vehicle").select("id", "vin", "stock_number", "purchase_date");
  const byVin = new Map<string, string>();
  const byBase = new Map<string, { id: string; date: string }>();
  const byStock = new Map<string, string>();
  for (const r of rows) {
    const vin = (r.vin || "").trim().toUpperCase();
    if (vin) byVin.set(vin, r.id);
    const base = baseVin(vin);
    const date = r.purchase_date ? String(r.purchase_date) : "";
    const seen = byBase.get(base);
    if (base && (!seen || date > seen.date)) byBase.set(base, { id: r.id, date });
    if (r.stock_number) byStock.set(r.stock_number.trim().toUpperCase(), r.id);
  }
  return (car: FcCar): string | null => {
    const vin = (car.vin || "").trim().toUpperCase();
    if (vin && byVin.has(vin)) return byVin.get(vin)!;
    if (vin && byBase.has(baseVin(vin))) return byBase.get(baseVin(vin))!.id;
    const stock = (car.stockNumber || "").trim().toUpperCase();
    return stock && byStock.has(stock) ? byStock.get(stock)! : null;
  };
}

export async function writeCostLines(trx: Knex.Transaction, cars: FcCar[]): Promise<Omit<CostPullResult, "skipped">> {
  const result = { cars: cars.length, linesSent: 0, added: 0, updated: 0, removed: 0, sheetHasIt: 0, noBookRow: 0 };
  const findRow = await bookRowFinder(trx);

  // which kinds of cost each car already has from the sheet
  const sheetLines: { vehicle_id: string; cost_type: string; description: string | null }[] = await trx("vehicle_cost_line")
    .whereNull("source_event_id")
    .select("vehicle_id", "cost_type", "description");
  const sheetHas = new Set<string>();
  for (const l of sheetLines) {
    const g = sheetGroup(l.cost_type, l.description);
    if (g) sheetHas.add(`${l.vehicle_id}|${g}`);
  }

  const existing: { id: string; vehicle_id: string; source_event_id: string }[] = await trx("vehicle_cost_line")
    .where("source_event_id", "like", "fc:%")
    .select("id", "vehicle_id", "source_event_id");
  const existingById = new Map(existing.map((e) => [e.source_event_id, e]));
  const keep = new Set<string>();

  for (const car of cars) {
    const lines = Array.isArray(car.lines) ? car.lines : [];
    result.linesSent += lines.length;
    if (!lines.length) continue;
    const vehicleId = findRow(car);
    if (!vehicleId) {
      result.noBookRow += lines.length;
      continue;
    }
    for (const line of lines) {
      if (!line?.id || !COST_TYPE[line.kind]) continue;
      if (sheetHas.has(`${vehicleId}|${GROUP[line.kind]}`)) {
        result.sheetHasIt += 1;
        continue;
      }
      keep.add(line.id);
      const values = {
        vehicle_id: vehicleId,
        cost_type: COST_TYPE[line.kind],
        description: describe(line),
        amount: Number(line.amount) || 0,
        vendor: line.vendor || null,
        line_date: line.date || null,
        approved: line.kind.startsWith("recon") ? !!line.approved : null,
        paid_date: line.paid ? line.paidDate || line.date || null : null,
        check_number: line.paid ? line.checkNumber || null : null,
      };
      const seen = existingById.get(line.id);
      if (seen) {
        await trx("vehicle_cost_line").where({ id: seen.id }).update(values);
        result.updated += 1;
      } else {
        await trx("vehicle_cost_line").insert({ ...values, source_event_id: line.id });
        result.added += 1;
      }
    }
  }

  // a Fleet Command line not sent any more is gone there (every car is sent on every pull)
  const gone = existing.filter((e) => !keep.has(e.source_event_id)).map((e) => e.id);
  for (let i = 0; i < gone.length; i += 500) {
    result.removed += await trx("vehicle_cost_line").whereIn("id", gone.slice(i, i + 500)).del();
  }
  return result;
}

export async function pullFleetCommandCosts(baseUrl: string, apiKey: string): Promise<CostPullResult> {
  const empty = { cars: 0, linesSent: 0, added: 0, updated: 0, removed: 0, sheetHasIt: 0, noBookRow: 0 };
  if (!(await getSetting("fcCostLines"))) return { skipped: "turned off in Settings", ...empty };
  const cars = await fetchCostLines(baseUrl, apiKey);
  if (!cars) return { skipped: "this Fleet Command does not send costs yet", ...empty };
  const written = await db.transaction((trx) => writeCostLines(trx, cars));
  return { skipped: null, ...written };
}

// what the Fleet Command page and Settings show
export async function costLineSummary() {
  const row = await db("vehicle_cost_line")
    .where("source_event_id", "like", "fc:%")
    .first(
      db.raw("count(*)::int as lines"),
      db.raw("count(distinct vehicle_id)::int as cars"),
      db.raw("coalesce(sum(amount),0)::float as total"),
      db.raw("count(*) filter (where paid_date is not null)::int as paid"),
      db.raw("count(*) filter (where approved = true and paid_date is null)::int as approved_unpaid"),
    );
  return row as { lines: number; cars: number; total: number; paid: number; approved_unpaid: number };
}
