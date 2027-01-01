import { ensureCrmRecheckReady, recheckCrmChannels } from "./crmAutoAdd";
import type { Knex } from "knex";
import db from "./db";
import { baseVin, cleanStock } from "./vin";
import { getSetting, whoWinsOrder } from "./appSettings";
import { appsBeatSheet } from "./vehicleChanges";
import { ensureCostPaymentTable, fleetCommandSays, typedOnFleetCommand } from "./costPayments";
import { ensurePaymentReviewTables, saveReconJobs } from "./paymentReview";
import { ensureCostCheckTable, isLeftOut, leftOutLines } from "./costsToCheck";

// Recon and transport costs from Fleet Command into the book (VB-811). Runs as the second half of every
// Fleet Command pull. Fleet Command sends each car with ALL its current cost lines, each with an id that
// never changes (fc:recon:<car>:<category>:ws|retail, fc:trans:<car>:in|out|kick<n>:in|out), so:
//   - a line seen before is updated in place (amount, vendor, date, approved / paid / check number);
//   - a new line is added;
//   - a Fleet Command line no longer sent is removed (the job was undone or re-priced away there).
// FLEET COMMAND WINS (lib/vehicleChanges.ts, Michael 2026-11-18): it is where recon and transport happen. When it
// sends a car's lines of a kind (recon, inbound, outbound, kicked transport), the spreadsheet upload's lines of that
// kind for that car are SET ASIDE: moved to vehicle_cost_line_set_aside, not counted, never deleted. If Fleet Command
// later stops sending that kind for the car, they are put back. The sheet still carries every car Fleet Command does
// not have (older cars, costs outside Fleet Command). Nothing is counted twice either way.
// Settings "When an app and the sheet disagree" switched to the sheet: the old rule, where a car's sheet lines kept
// Fleet Command's lines of that kind out ("sheet has it"); every set-aside line is put back first.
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
  // sheet lines set aside this pull because Fleet Command now has that car's costs of that kind, and set-aside
  // lines put back because it no longer does
  sheetSetAside: number;
  sheetPutBack: number;
  noBookRow: number;
}

let setAsideEnsured = false;
export async function ensureCostSetAsideTable(q: Knex | Knex.Transaction = db): Promise<void> {
  if (setAsideEnsured) return;
  await q.raw(`
    CREATE TABLE IF NOT EXISTS vehicle_cost_line_set_aside (LIKE vehicle_cost_line INCLUDING DEFAULTS);
    ALTER TABLE vehicle_cost_line_set_aside ADD COLUMN IF NOT EXISTS set_aside_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE vehicle_cost_line_set_aside ADD COLUMN IF NOT EXISTS set_aside_reason text;
    CREATE INDEX IF NOT EXISTS idx_cost_set_aside_vehicle ON vehicle_cost_line_set_aside (vehicle_id);
  `);
  setAsideEnsured = true;
}

const GROUP_WORDS: Record<string, string> = { recon: "recon", transport_in: "inbound transport", transport_out: "outbound transport", kicked: "kicked transport" };
export const setAsideReason = (group: string) => `Fleet Command has this car's ${GROUP_WORDS[group] ?? group} costs`;

// the columns a cost line has (both tables share them; the set-aside one has two more)
async function costColumns(trx: Knex | Knex.Transaction): Promise<string[]> {
  const cols: { column_name: string }[] = await trx("information_schema.columns").where({ table_name: "vehicle_cost_line" }).select("column_name");
  return cols.map((c) => c.column_name);
}

// move lines between the book and the set-aside table, by id
export async function setAsideLines(trx: Knex | Knex.Transaction, ids: string[], reason: (id: string) => string): Promise<number> {
  if (!ids.length) return 0;
  const cols = await costColumns(trx);
  const list = cols.map((c) => `"${c}"`).join(", ");
  let n = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    await trx.raw(`INSERT INTO vehicle_cost_line_set_aside (${list}) SELECT ${list} FROM vehicle_cost_line WHERE id = ANY(?::uuid[])`, [chunk]);
    for (const id of chunk) await trx("vehicle_cost_line_set_aside").where({ id }).update({ set_aside_reason: reason(id) });
    n += await trx("vehicle_cost_line").whereIn("id", chunk).del();
  }
  return n;
}
export async function putBackLines(trx: Knex | Knex.Transaction, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  const cols = await costColumns(trx);
  const list = cols.map((c) => `"${c}"`).join(", ");
  let n = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    await trx.raw(`INSERT INTO vehicle_cost_line (${list}) SELECT ${list} FROM vehicle_cost_line_set_aside WHERE id = ANY(?::uuid[])`, [chunk]);
    n += await trx("vehicle_cost_line_set_aside").whereIn("id", chunk).del();
  }
  return n;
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
export const sheetGroup = (costType: string, description: string | null): string | null => {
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
    if (r.stock_number) byStock.set(cleanStock(r.stock_number), r.id);
  }
  return (car: FcCar): string | null => {
    const vin = (car.vin || "").trim().toUpperCase();
    if (vin && byVin.has(vin)) return byVin.get(vin)!;
    if (vin && byBase.has(baseVin(vin))) return byBase.get(baseVin(vin))!.id;
    // no VIN match: the stock number is the backup (cleaned, and without a Dallas "D" suffix if that is what differs)
    const stock = cleanStock(car.stockNumber);
    if (stock && byStock.has(stock)) return byStock.get(stock)!;
    const noD = stock.replace(/^(.{8})D$/, "$1");
    return noD && byStock.has(noD) ? byStock.get(noD)! : null;
  };
}

export async function writeCostLines(trx: Knex.Transaction, cars: FcCar[], appsWin = true): Promise<Omit<CostPullResult, "skipped">> {
  const result = { cars: cars.length, linesSent: 0, added: 0, updated: 0, removed: 0, sheetHasIt: 0, sheetSetAside: 0, sheetPutBack: 0, noBookRow: 0 };
  await ensureCostSetAsideTable(trx);
  const findRow = await bookRowFinder(trx);
  await saveReconJobs(trx, cars, findRow); // what Payment Review lists
  // lines a person left out (Payment Review > Costs to check), for as long as the amount is the same
  const out = await leftOutLines(trx);
  if (out.size) cars = cars.map((c) => ({ ...c, lines: (Array.isArray(c.lines) ? c.lines : []).filter((l) => !l?.id || !isLeftOut(out, l.id, l.amount)) }));

  // the old rule (Settings: the sheet wins): everything set aside goes back first
  if (!appsWin) {
    const all: { id: string }[] = await trx("vehicle_cost_line_set_aside").select("id");
    result.sheetPutBack = await putBackLines(trx, all.map((r) => r.id));
  }

  // which kinds of cost Fleet Command sends for each book car
  const fcHas = new Set<string>();
  if (appsWin) {
    for (const car of cars) {
      const lines = Array.isArray(car.lines) ? car.lines : [];
      if (!lines.length) continue;
      const vehicleId = findRow(car);
      if (!vehicleId) continue;
      for (const line of lines) if (line?.id && GROUP[line.kind]) fcHas.add(`${vehicleId}|${GROUP[line.kind]}`);
    }
  }

  // which kinds of cost each car already has from the sheet; with Fleet Command winning, the ones it now has are set
  // aside, and set-aside ones it no longer has are put back
  const sheetLines: { id: string; vehicle_id: string; cost_type: string; description: string | null }[] = await trx("vehicle_cost_line")
    .whereNull("source_event_id")
    .select("id", "vehicle_id", "cost_type", "description");
  const sheetHas = new Set<string>();
  const toSetAside: { id: string; group: string }[] = [];
  for (const l of sheetLines) {
    const g = sheetGroup(l.cost_type, l.description);
    if (!g) continue;
    if (appsWin && fcHas.has(`${l.vehicle_id}|${g}`)) toSetAside.push({ id: l.id, group: g });
    else sheetHas.add(`${l.vehicle_id}|${g}`);
  }
  if (appsWin) {
    const groupOf = new Map(toSetAside.map((x) => [x.id, x.group]));
    result.sheetSetAside = await setAsideLines(trx, toSetAside.map((x) => x.id), (id) => setAsideReason(groupOf.get(id)!));
    const aside: { id: string; vehicle_id: string; cost_type: string; description: string | null }[] = await trx("vehicle_cost_line_set_aside").select("id", "vehicle_id", "cost_type", "description");
    const back = aside.filter((l) => {
      const g = sheetGroup(l.cost_type, l.description);
      return !g || !fcHas.has(`${l.vehicle_id}|${g}`);
    });
    result.sheetPutBack = await putBackLines(trx, back.map((l) => l.id));
  }

  const existing: { id: string; vehicle_id: string; source_event_id: string }[] = await trx("vehicle_cost_line")
    .where("source_event_id", "like", "fc:%")
    .select("id", "vehicle_id", "source_event_id");
  const existingById = new Map(existing.map((e) => [e.source_event_id, e]));
  const keep = new Set<string>();
  const typedHere = await typedOnFleetCommand(trx);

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
      if (!appsWin && sheetHas.has(`${vehicleId}|${GROUP[line.kind]}`)) {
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
      // a check number or paid date typed on this line in Stock Data stays (lib/costPayments.ts)
      const typed = typedHere.get(line.id);
      if (typed) {
        await fleetCommandSays(trx, line.id, { check_number: values.check_number, paid_date: values.paid_date });
        Object.assign(values, typed.typed, { payment_typed_by: typed.typed_by });
      }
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
  const empty = { cars: 0, linesSent: 0, added: 0, updated: 0, removed: 0, sheetHasIt: 0, sheetSetAside: 0, sheetPutBack: 0, noBookRow: 0 };
  if (!(await getSetting("fcCostLines"))) return { skipped: "turned off in Settings", ...empty };
  const cars = await fetchCostLines(baseUrl, apiKey);
  if (!cars) return { skipped: "this Fleet Command does not send costs yet", ...empty };
  const appsWin = appsBeatSheet(await whoWinsOrder()); // Book Rules "Who wins": the apps above the sheet (or last change)
  await ensureCrmRecheckReady();
  await ensureCostPaymentTable();
  await ensurePaymentReviewTables();
  await ensureCostCheckTable();
  const written = await db.transaction(async (trx) => {
    const w = await writeCostLines(trx, cars, appsWin);
    // an inbound transport can move a CRM-added car off driveway (Book Rules; nothing by default)
    await recheckCrmChannels(trx, null, "fleet command pull");
    return w;
  });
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
