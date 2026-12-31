import knex, { type Knex } from "knex";
import { removeTestPeople } from "./people";
import { keepFeedChangesOfRemovedCars } from "./activityLog";
import db from "./db";
import {
  ensureAuctionFeedTables,
  ensureCfasTables,
  ensureCrmFeedTables,
  ensureFleetCommandTables,
  ensureVehicleAuditColumns,
  ensureVehicleChangeTables,
  ensureVehiclePayrollColumns,
  ensureVehicleSoldToColumn,
} from "./schema";
import { ensureRepColumns } from "./reps";
import { ensureDrivewayRegisterColumns, ensureTitleFeedColumns } from "./titleBook";
import { ensureD2dBookColumns } from "./d2dBook";
import { bookAsOf, ensureDealerChaseNotes } from "./dealerStatements";
import { ensurePayrollRunTables } from "./payrollRuns";
import { foldName } from "./nameFold";
import { crmAutoAddState } from "./crmAutoAdd";
import { clearSetting, ensureAppSettingTables, setSetting, SETTINGS, type SettingName } from "./appSettings";
import { setFeedPaused, type PausableFeed } from "./feedPause";
import { SCENARIOS, SYSTEM_LABEL, scenarioById, type ScenarioCtx, type ScenarioDef, type ScenarioId, type SystemId } from "./testScenarios";
import { bookFigures, type Figure } from "./testFigures";
import { AccessRefused, runAccessChange } from "./accessChanges";
import { ensureAccessTables } from "./access";

// THE TESTING TAB'S TEST DATA (Tech Support only; routes/testing.route.ts).
//
// NEVER IN PRODUCTION. Creating or clearing anything needs TEST_DATA_ENABLED=true in the server's .env AND
// NODE_ENV other than production; otherwise every create / clear / pull here refuses.
//
// The other apps' LOCAL databases are written directly (TESTDATA_CRM_DATABASE_URL,
// TESTDATA_FLEET_COMMAND_DATABASE_URL, TESTDATA_AUCTION_DATABASE_URL), with plain SQL inserts so none of
// their app logic runs: no emails, texts, pushes or webhooks. A URL whose host is not this machine (or a
// Docker name) is refused, so a production database can never be written by mistake.
//
// EVERY ROW CREATED IS RECORDED in test_data_row (scenario, system, table, key column, key). Clearing a
// scenario deletes exactly those rows in every system (children first), plus what the feeds then wrote into
// Stock Data for that scenario's VINs (TEST<code>...): the car rows (their cost lines, commissions, change
// history and field owners go with them), D2D deals, driveway and chase rows, the feeds' copy tables, and
// pay-run lines, bonuses / chargebacks and buyback waivers for those cars or the TEST REP people.
// "Clear all" does the same for every scenario's VINs.
//
// SETTINGS. When the first test data is created, Stock Data's Settings, the feeds' pause switches and the
// CRM "add new purchases" switch are noted; when the last test data is cleared they are put back.
// Clearing crm-purchase on its own puts the CRM switch back as it was before that scenario.

export const testDataEnabled = (): { enabled: boolean; reason: string | null } => {
  if ((process.env.NODE_ENV || "").toLowerCase() === "production") return { enabled: false, reason: "This is a production server." };
  if (process.env.TEST_DATA_ENABLED !== "true") return { enabled: false, reason: "TEST_DATA_ENABLED is not set to true in this server's .env." };
  return { enabled: true, reason: null };
};

export class TestDataError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function assertEnabled() {
  const s = testDataEnabled();
  if (!s.enabled) throw new TestDataError(`Test data is switched off on this server. ${s.reason}`, 403);
}

// ------------------------------------------------------------------------------------------------
// the other apps' local databases

type External = Exclude<SystemId, "stock_data">;
const ENV: Record<External, string> = {
  crm: "TESTDATA_CRM_DATABASE_URL",
  fleet_command: "TESTDATA_FLEET_COMMAND_DATABASE_URL",
  auction: "TESTDATA_AUCTION_DATABASE_URL",
};
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "host.docker.internal", "gateway.docker.internal"]);

function urlProblem(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/^postgres(ql)?:$/.test(u.protocol)) return "not a postgres:// address";
    const host = u.hostname.toLowerCase();
    // a Docker service name has no dot; anything else must be this machine
    if (!LOCAL_HOSTS.has(host) && host.includes(".")) return `host ${host} is not this machine (local databases only)`;
    return null;
  } catch {
    return "not a valid address";
  }
}

const externals = new Map<External, Knex>();
function externalDb(system: External): { db: Knex | null; problem: string | null } {
  const url = (process.env[ENV[system]] || "").trim();
  if (!url) return { db: null, problem: `${ENV[system]} is not set in this server's .env` };
  const problem = urlProblem(url);
  if (problem) return { db: null, problem: `${ENV[system]}: ${problem}` };
  let k = externals.get(system);
  if (!k) {
    k = knex({ client: "pg", connection: url, pool: { min: 0, max: 2 }, acquireConnectionTimeout: 8000 });
    externals.set(system, k);
  }
  return { db: k, problem: null };
}

async function reachable(system: External): Promise<{ connected: boolean; problem: string | null }> {
  const { db: k, problem } = externalDb(system);
  if (!k) return { connected: false, problem };
  try {
    await Promise.race([k.raw("select 1"), new Promise((_r, rej) => setTimeout(() => rej(new Error("no answer in 5 seconds")), 5000))]);
    return { connected: true, problem: null };
  } catch (e) {
    return { connected: false, problem: `${SYSTEM_LABEL[system]} database: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// ------------------------------------------------------------------------------------------------
// Stock Data's own tables for this

let ensured = false;
export async function ensureTestDataTables() {
  if (ensured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS test_data_scenario (
      scenario text PRIMARY KEY,
      created_at timestamptz NOT NULL DEFAULT now(),
      created_by text,
      data_date date,
      counts jsonb NOT NULL DEFAULT '{}',
      notes jsonb NOT NULL DEFAULT '[]',
      settings_before jsonb
    );
    -- the headline figures just before the scenario was created (lib/testFigures.ts), for before / after checks
    ALTER TABLE test_data_scenario ADD COLUMN IF NOT EXISTS figures_before jsonb;
    CREATE TABLE IF NOT EXISTS test_data_row (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      scenario text NOT NULL,
      system text NOT NULL,
      table_name text NOT NULL,
      key_column text NOT NULL DEFAULT 'id',
      key_value text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_test_data_row_scenario ON test_data_row(scenario);
    -- the settings as they were before the first test data was created (one row, id = 1)
    CREATE TABLE IF NOT EXISTS test_data_snapshot (
      id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      taken_at timestamptz NOT NULL DEFAULT now(),
      app_settings jsonb NOT NULL,
      feed_settings jsonb NOT NULL,
      crm_auto_add jsonb
    );
    CREATE TABLE IF NOT EXISTS test_run (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      started_by text,
      started_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS test_result (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      run_id uuid NOT NULL REFERENCES test_run(id) ON DELETE CASCADE,
      case_id text NOT NULL,
      status text NOT NULL CHECK (status IN ('pass', 'fail', 'blocked', 'skipped')),
      note text,
      tester_email text,
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_test_result_run_case ON test_result(run_id, case_id, at DESC);
    -- "resolved": failed (or was blocked) earlier, fixed since (Michael, 2026-11-10)
    ALTER TABLE test_result DROP CONSTRAINT IF EXISTS test_result_status_check;
    ALTER TABLE test_result ADD CONSTRAINT test_result_status_check CHECK (status IN ('pass', 'fail', 'blocked', 'skipped', 'resolved'));
  `);
  ensured = true;
}

// every table / column the scenarios write, so a fresh database works too
async function ensureBookShape() {
  await ensureVehiclePayrollColumns();
  await ensureVehicleSoldToColumn();
  await ensureVehicleAuditColumns();
  await ensureFleetCommandTables();
  await ensureCrmFeedTables();
  await ensureAuctionFeedTables();
  await ensureVehicleChangeTables();
  await ensureRepColumns();
  await ensureTitleFeedColumns();
  await ensureDrivewayRegisterColumns();
  await ensureD2dBookColumns();
  await ensureDealerChaseNotes();
  await ensurePayrollRunTables();
  await ensureCfasTables();
  await ensureAppSettingTables();
}

// ------------------------------------------------------------------------------------------------
// status

export interface ScenarioStatus {
  id: ScenarioId;
  label: string;
  summary: string;
  creates: string[];
  systems: SystemId[];
  pulls: string[];
  available: boolean;
  unavailable: string | null;
  created: { at: string; by: string | null; dataDate: string | null; counts: Record<string, number>; notes: string[] } | null;
  // the feeds this scenario offers "Pull now" for that have been pulled since it was created (by hand or by the
  // schedule): steps that say "do not pull yet" are spoilt then, and the Testing page says so
  pulledSince: { feed: string; at: string; by: string | null }[];
}

export async function testDataStatus() {
  await ensureTestDataTables();
  const switchState = testDataEnabled();
  const systems = {
    crm: await reachable("crm"),
    fleet_command: await reachable("fleet_command"),
    auction: await reachable("auction"),
  } as Record<External, { connected: boolean; problem: string | null }>;
  const created = new Map((await db("test_data_scenario").select("*")).map((r) => [r.scenario as string, r]));
  const snapshot = await db("test_data_snapshot").where({ id: 1 }).first("taken_at");
  // each feed's last good pull (feed_run: one row per pull, scheduled or "Pull now")
  const lastPull = new Map(
    (
      await db("feed_run")
        .distinctOn("source")
        .where({ ok: true })
        .orderBy([{ column: "source" }, { column: "started_at", order: "desc" }])
        .select("source", "started_at", "triggered_by")
    ).map((r) => [r.source as string, r]),
  );
  const scenarios: ScenarioStatus[] = SCENARIOS.map((s) => {
    const missing = s.systems.filter((x): x is External => x !== "stock_data" && !systems[x as External].connected);
    const row = created.get(s.id);
    return {
      id: s.id,
      label: s.label,
      summary: s.summary,
      creates: s.creates,
      systems: s.systems,
      pulls: s.pulls,
      available: switchState.enabled && missing.length === 0,
      unavailable: !switchState.enabled
        ? "Test data is switched off on this server."
        : missing.length
          ? `Needs ${missing.map((m) => SYSTEM_LABEL[m]).join(" and ")}: ${missing.map((m) => systems[m].problem).join("; ")}`
          : null,
      created: row
        ? {
            at: new Date(row.created_at).toISOString(),
            by: row.created_by,
            dataDate: row.data_date ? new Date(row.data_date).toISOString().slice(0, 10) : null,
            counts: row.counts || {},
            notes: row.notes || [],
          }
        : null,
      pulledSince: row
        ? s.pulls.flatMap((feed) => {
            const run = lastPull.get(feed);
            return run && new Date(run.started_at) > new Date(row.created_at)
              ? [{ feed, at: new Date(run.started_at).toISOString(), by: run.triggered_by ?? null }]
              : [];
          })
        : [],
    };
  });
  return {
    enabled: switchState.enabled,
    reason: switchState.reason,
    systems: Object.fromEntries(Object.entries(systems).map(([k, v]) => [k, { label: SYSTEM_LABEL[k as External], ...v }])),
    settingsNotedAt: snapshot ? new Date(snapshot.taken_at).toISOString() : null,
    scenarios,
  };
}

// ------------------------------------------------------------------------------------------------
// create

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const prefixOf = (s: ScenarioDef) => `TEST${s.code}%`;

async function takeSnapshotIfFirst(trx: Knex.Transaction) {
  const active = await trx("test_data_scenario").count<{ n: string }[]>("* as n").first();
  const have = await trx("test_data_snapshot").where({ id: 1 }).first("id");
  if (Number(active?.n || 0) > 0 && have) return;
  if (have) await trx("test_data_snapshot").where({ id: 1 }).del();
  const appSettings = await trx("app_setting").select("key", "value");
  const feedSettings = await trx.raw(`SELECT to_regclass('public.feed_setting') AS t`).then(async (r) =>
    r.rows[0]?.t ? trx("feed_setting").select("source", "paused") : [],
  );
  const autoAdd = await crmAutoAddState(trx);
  await trx("test_data_snapshot").insert({
    id: 1,
    app_settings: JSON.stringify(appSettings),
    feed_settings: JSON.stringify(feedSettings),
    crm_auto_add: JSON.stringify(autoAdd),
  });
}

export async function createScenario(id: string, by: string) {
  assertEnabled();
  const def = scenarioById(id);
  if (!def) throw new TestDataError(`No test data scenario called ${id}`, 404);
  await ensureTestDataTables();
  await ensureBookShape();
  if (await db("test_data_scenario").where({ scenario: def.id }).first("scenario")) {
    throw new TestDataError(`"${def.label}" test data already exists. Clear it first to make it again.`, 409);
  }

  // the headline figures before anything is created, so the tester can compare without noting them down
  const figuresBefore = await bookFigures().catch(() => null);

  // the databases it needs, connected
  const ext: Partial<Record<External, Knex>> = {};
  for (const sys of def.systems) {
    if (sys === "stock_data") continue;
    const r = await reachable(sys);
    if (!r.connected) throw new TestDataError(`"${def.label}" needs ${SYSTEM_LABEL[sys]}: ${r.problem}`, 409);
    ext[sys] = externalDb(sys).db!;
  }

  // nothing with this scenario's VINs may be there already (a half-cleared run, or a real car)
  const prefix = prefixOf(def);
  const leftovers: string[] = [];
  const sdLeft = await db("vehicle").whereRaw("upper(vin) like ?", [prefix]).count<{ n: string }[]>("* as n").first();
  if (Number(sdLeft?.n || 0)) leftovers.push(`${sdLeft!.n} car(s) in Stock Data`);
  const extVin: Record<External, { table: string; col: string }> = {
    crm: { table: "vehicles", col: "vin" },
    fleet_command: { table: "vehicles", col: "vin" },
    auction: { table: "vehicles", col: "vin" },
  };
  for (const [sys, k] of Object.entries(ext) as [External, Knex][]) {
    const r = await k(extVin[sys].table).whereRaw(`upper(${extVin[sys].col}) like ?`, [prefix]).count<{ n: string }[]>("* as n").first();
    if (Number(r?.n || 0)) leftovers.push(`${r!.n} car(s) in ${SYSTEM_LABEL[sys]}`);
  }
  if (leftovers.length) {
    throw new TestDataError(`Cars with ${prefix.replace("%", "...")} VINs are already there (${leftovers.join(", ")}). Clear this scenario (or Clear all test data) first.`, 409);
  }

  // Test data is dated from the book's own "today" (Darren's as-of date: the newest date in the book, never after
  // today). On a current book that is today; on an older copy (e.g. a local copy of Darren's export) the test cars
  // fit that book's dates instead of moving its as-of date and re-ageing every real car.
  const today = await bookAsOf();
  const d = (offset: number) => {
    const x = new Date(`${today}T00:00:00Z`);
    x.setUTCDate(x.getUTCDate() + offset);
    return isoDay(x);
  };

  const sd = await db.transaction();
  const trxs: Partial<Record<External, Knex.Transaction>> = {};
  const records: { system: SystemId; table_name: string; key_column: string; key_value: string }[] = [];
  const notes: string[] = [];
  try {
    for (const [sys, k] of Object.entries(ext) as [External, Knex][]) trxs[sys] = await k.transaction();
    await takeSnapshotIfFirst(sd);
    const settingsBefore = def.id === "crm-purchase" ? { crmAutoAdd: await crmAutoAddState(sd) } : null;

    const ctx: ScenarioCtx = {
      scenario: def.id,
      today,
      d,
      by,
      sd,
      crm: trxs.crm ?? null,
      fc: trxs.fleet_command ?? null,
      auction: trxs.auction ?? null,
      note: (t) => notes.push(t),
      async insert(system, table, row, keyColumn = "id") {
        const q = system === "stock_data" ? sd : trxs[system as External];
        if (!q) throw new Error(`${SYSTEM_LABEL[system]} is not connected`);
        const [r] = await q(table).insert(row).returning(keyColumn);
        const key = String(typeof r === "object" && r !== null ? (r as Record<string, unknown>)[keyColumn] : r);
        records.push({ system, table_name: table, key_column: keyColumn, key_value: key });
        return key;
      },
    };
    await def.create(ctx);

    const counts: Record<string, number> = {};
    for (const r of records) {
      const k = `${SYSTEM_LABEL[r.system]}: ${r.table_name}`;
      counts[k] = (counts[k] || 0) + 1;
    }
    for (let i = 0; i < records.length; i += 200) {
      await sd("test_data_row").insert(records.slice(i, i + 200).map((r) => ({ ...r, scenario: def.id })));
    }
    await sd("test_data_scenario").insert({
      scenario: def.id,
      created_by: by,
      data_date: today,
      counts: JSON.stringify(counts),
      notes: JSON.stringify(notes),
      settings_before: settingsBefore ? JSON.stringify(settingsBefore) : null,
      figures_before: figuresBefore ? JSON.stringify(figuresBefore) : null,
    });

    // the other apps first: if one of them fails, Stock Data's record of it is rolled back too
    for (const t of Object.values(trxs)) await t!.commit();
    await sd.commit();
    return { scenario: def.id, label: def.label, dataDate: today, counts, notes, pulls: def.pulls };
  } catch (e) {
    for (const t of Object.values(trxs)) if (t && !t.isCompleted()) await t.rollback().catch(() => undefined);
    if (!sd.isCompleted()) await sd.rollback().catch(() => undefined);
    throw e;
  }
}

// ------------------------------------------------------------------------------------------------
// clear

// children before parents, per system
const DELETE_ORDER: Record<SystemId, string[]> = {
  auction: ["purchase_orders", "vehicles", "dealerships", "users"],
  fleet_command: ["vehicles"],
  crm: ["vehicles"],
  stock_data: [
    "bc_commission_entry",
    "vehicle_commission",
    "vehicle_cost_line",
    "dealer_chase_note",
    "driveway_register",
    "d2d_deal",
    "vehicle",
    // dashboard-d2d package (2026-12-04)
    "adj_rule",
    "car_adjustment",
    "d2d_cost_line",
  ],
};

const TEST_STAFF_BY_SCENARIO: Partial<Record<ScenarioId, string[]>> = {
  "payroll-run": ["TEST REP A", "TEST REP B"],
  "rep-cars": ["TEST REP C", "TEST REP D"],
  // payroll package (2026-12-04)
  "payroll-extra": ["TEST REP E", "TEST REP F"],
};
const ALL_TEST_STAFF = ["TEST REP A", "TEST REP B", "TEST REP C", "TEST REP D", "TEST REP E", "TEST REP F"];

type Counts = Record<string, number>;
const bump = (c: Counts, k: string, n: number) => {
  if (n) c[k] = (c[k] || 0) + n;
};

async function deleteExternalRows(system: External, rows: { table_name: string; key_column: string; key_value: string }[], counts: Counts) {
  const { db: k, problem } = externalDb(system);
  if (!k) throw new Error(problem || `${SYSTEM_LABEL[system]} is not connected`);
  await k.transaction(async (trx) => {
    const order = DELETE_ORDER[system];
    const tables = Array.from(new Set(rows.map((r) => r.table_name))).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    for (const t of tables) {
      const these = rows.filter((r) => r.table_name === t);
      const col = these[0].key_column;
      const n = await trx(t).whereIn(col, these.map((r) => r.key_value)).del();
      bump(counts, `${SYSTEM_LABEL[system]}: ${t}`, n);
    }
  });
}

// What the feeds and the tester wrote into Stock Data for test VINs (each scenario's TEST<code>% prefix; a
// scenario's own clear never uses a bare TEST%). "Clear all test data" also sweeps what a tester typed in by hand
// during a test case (handTyped): every Stock Data car whose VIN starts with TEST (e.g. TESTADDV000000001 from Add
// Vehicle) with its child rows, and every D2D deal whose VIN starts with TEST or stock # with TD2D (e.g. TD2DA001).
// Stock Data only: the other apps are only ever cleared by what was recorded.
async function clearStockData(
  trx: Knex.Transaction,
  scenarioPrefixes: string[],
  staff: string[],
  recorded: { table_name: string; key_column: string; key_value: string }[],
  counts: Counts,
  handTyped = false,
) {
  const prefixes = handTyped ? Array.from(new Set([...scenarioPrefixes, "TEST%"])) : scenarioPrefixes;
  if (handTyped) {
    const typed = await trx("vehicle")
      .whereRaw("upper(vin) like 'TEST%'")
      .whereRaw("not (upper(vin) like any(?))", [scenarioPrefixes])
      .count<{ n: string }[]>("* as n")
      .first();
    bump(counts, "Hand-typed test cars (VIN starting TEST)", Number(typed?.n || 0));
    const d2dExists = (await trx.raw("SELECT to_regclass('public.d2d_deal') AS t")).rows[0]?.t;
    if (d2dExists) {
      const deals = await trx("d2d_deal")
        .where((q) => q.whereRaw("upper(coalesce(vin, '')) like 'TEST%'").orWhereRaw("upper(coalesce(stock_number, '')) like 'TD2D%'"))
        .whereRaw("not (upper(coalesce(vin, '')) like any(?))", [scenarioPrefixes])
        .count<{ n: string }[]>("* as n")
        .first();
      bump(counts, "Hand-typed test D2D deals (VIN starting TEST or stock # TD2D)", Number(deals?.n || 0));
      bump(counts, "Stock Data: d2d_deal", await trx("d2d_deal").whereRaw("upper(coalesce(stock_number, '')) like 'TD2D%'").del());
    }
  }
  const recordedVehicleIds = recorded.filter((r) => r.table_name === "vehicle").map((r) => r.key_value);
  const ids: string[] = (
    await trx("vehicle")
      .whereRaw("upper(vin) like any(?)", [prefixes])
      .orWhereIn("id", recordedVehicleIds.length ? recordedVehicleIds : ["00000000-0000-0000-0000-000000000000"])
      .select("id")
  ).map((r) => r.id);
  const idList = ids.length ? ids : ["00000000-0000-0000-0000-000000000000"];

  // pay runs: lines for the test cars or people, then any sheet / run left with nothing in it
  const lineWhere = (q: Knex.QueryBuilder) =>
    q.whereIn("vehicle_id", idList).orWhereRaw("upper(coalesce(vin, '')) like any(?)", [prefixes]).orWhereIn("staff_id", staff.length ? staff : ["-"]);

  // A run closed during a test stamps EVERY due line in its lane as paid, real local lines included. Any run
  // holding a test line is undone whole: the paid dates it stamped are blanked, the bonuses / chargebacks it
  // took go back to open (test ones are deleted below), each person's payment details get back the reference
  // and date the run cleared, and the run, its sheets and lines are deleted.
  const runsToUndo: string[] = Array.from(new Set((await trx("pay_run_line").where(lineWhere).distinct("pay_run_id")).map((r) => r.pay_run_id)));
  for (const runId of runsToUndo) {
    const run = await trx("pay_run").where({ id: runId }).first("id", "lane", trx.raw("to_char(pay_date, 'YYYY-MM-DD') as pay_date"), "total");
    if (!run) continue;
    const lines: { commission_id: string | null; vehicle_id: string | null; commission_type: string | null; staff_id: string; amount: string }[] = await trx("pay_run_line")
      .where({ pay_run_id: runId, kind: "commission" })
      .select("commission_id", "vehicle_id", "commission_type", "staff_id", "amount");
    let unstamped = 0;
    const used = new Set<string>();
    for (const l of lines) {
      // the line it paid, by id; if a later upload replaced it, by car + type + person + amount on that paid date
      // (the same match payrollRuns.ts uses for runs the sheet has lost)
      let hit = l.commission_id
        ? await trx("vehicle_commission").where({ id: l.commission_id }).whereRaw("to_char(paid_at, 'YYYY-MM-DD') = ?", [run.pay_date]).first("id")
        : null;
      if (!hit && l.vehicle_id) {
        const cands: { id: string; staff_id: string }[] = await trx("vehicle_commission")
          .where({ vehicle_id: l.vehicle_id, commission_type: l.commission_type })
          .where("amount", Number(l.amount))
          .whereRaw("to_char(paid_at, 'YYYY-MM-DD') = ?", [run.pay_date])
          .select("id", "staff_id");
        hit = cands.find((c) => !used.has(c.id) && foldName(c.staff_id) === foldName(l.staff_id)) ?? null;
      }
      if (!hit || used.has(hit.id)) continue;
      used.add(hit.id);
      unstamped += await trx("vehicle_commission").where({ id: hit.id }).update({ paid_at: null });
    }
    bump(counts, "Pay runs undone: commission paid dates blanked", unstamped);
    bump(counts, "Pay runs undone: bonuses / chargebacks reopened", await trx("pay_adjustment").where({ pay_run_id: runId }).update({ pay_run_id: null }));
    const sheets = await trx("pay_run_sheet").where({ pay_run_id: runId }).select("staff_id", "reference", trx.raw("to_char(paid_date, 'YYYY-MM-DD') as paid_date"));
    for (const s of sheets) {
      await trx("pay_sheet_detail")
        .where({ lane: run.lane, staff_id: s.staff_id })
        .whereNull("reference")
        .whereNull("paid_date")
        .update({ reference: s.reference, paid_date: s.paid_date });
    }
    bump(counts, "Stock Data: pay_run_line", await trx("pay_run_line").where({ pay_run_id: runId }).del());
    bump(counts, "Stock Data: pay_run_sheet", await trx("pay_run_sheet").where({ pay_run_id: runId }).del());
    bump(counts, "Stock Data: pay_run", await trx("pay_run").where({ id: runId }).del());
    bump(counts, `Pay run undone: ${run.lane} ${run.pay_date} ($${Number(run.total).toLocaleString("en-US")})`, 1);
  }
  const touched = await trx("pay_run_line").where(lineWhere).select("sheet_id", "pay_run_id");
  bump(counts, "Stock Data: pay_run_line", await trx("pay_run_line").where(lineWhere).del());
  bump(
    counts,
    "Stock Data: pay_adjustment",
    await trx("pay_adjustment")
      .whereIn("vehicle_id", idList)
      .orWhereIn("bb_vehicle_id", idList)
      .orWhereRaw("upper(coalesce(vin, '')) like any(?)", [prefixes])
      .orWhereIn("staff_id", staff.length ? staff : ["-"])
      .del(),
  );
  bump(counts, "Stock Data: pay_buyback_waive", await trx("pay_buyback_waive").whereIn("bb_vehicle_id", idList).orWhereIn("staff_id", staff.length ? staff : ["-"]).del());
  if (staff.length) bump(counts, "Stock Data: pay_sheet_detail", await trx("pay_sheet_detail").whereIn("staff_id", staff).del());
  const sheetIds = Array.from(new Set(touched.map((t) => t.sheet_id)));
  const runIds = Array.from(new Set(touched.map((t) => t.pay_run_id)));
  if (sheetIds.length) {
    bump(
      counts,
      "Stock Data: pay_run_sheet",
      await trx("pay_run_sheet").whereIn("id", sheetIds).whereNotExists(trx("pay_run_line").whereRaw("pay_run_line.sheet_id = pay_run_sheet.id")).del(),
    );
  }
  if (runIds.length) {
    bump(
      counts,
      "Stock Data: pay_run",
      await trx("pay_run")
        .whereIn("id", runIds)
        .whereNotExists(trx("pay_run_sheet").whereRaw("pay_run_sheet.pay_run_id = pay_run.id"))
        .whereNotExists(trx("pay_adjustment").whereRaw("pay_adjustment.pay_run_id = pay_run.id"))
        .del(),
    );
  }

  // Activity's change log keeps what the feeds wrote onto these cars (the test plan: "the test data goes; the change
  // log rows stay"): copied into change_event before vehicle_change goes with the car
  await keepFeedChangesOfRemovedCars(trx, ids, "The car was test data; removed since by Clear on the Testing tab.");
  // what goes with each car (cost lines, commissions, change history, field owners: ON DELETE CASCADE) - counted first
  const each = async (table: string) => Number((await trx(table).whereIn("vehicle_id", idList).count<{ n: string }[]>("* as n").first())?.n || 0);
  bump(counts, "Stock Data: vehicle_cost_line", await each("vehicle_cost_line"));
  bump(counts, "Stock Data: vehicle_commission", await each("vehicle_commission"));
  bump(counts, "Stock Data: vehicle_change", await each("vehicle_change"));
  bump(counts, "Stock Data: vehicle_field_source", await each("vehicle_field_source"));
  // people made only from the scenarios' TEST names (lib/people.ts)
  bump(counts, "Stock Data: person", await removeTestPeople(trx));
  // sheet cost lines set aside for Fleet Command (lib/fleetCommandCosts.ts) have no foreign key: removed by hand
  if ((await trx.raw(`SELECT to_regclass('public.vehicle_cost_line_set_aside') AS t`)).rows[0]?.t) {
    bump(counts, "Stock Data: vehicle_cost_line_set_aside", await trx("vehicle_cost_line_set_aside").whereIn("vehicle_id", idList).del());
  }
  bump(counts, "Stock Data: vehicle", await trx("vehicle").whereIn("id", idList).del());

  for (const table of ["d2d_deal", "driveway_register", "dealer_chase_note", "lead_source", "cfas_funded", "cfas_settled", "crm_vehicle", "fleet_command_vehicle", "auction_sale"]) {
    const exists = (await trx.raw(`SELECT to_regclass(?) AS t`, [`public.${table}`])).rows[0]?.t;
    if (!exists) continue;
    bump(counts, `Stock Data: ${table}`, await trx(table).whereRaw("upper(coalesce(vin, '')) like any(?)", [prefixes]).del());
  }

  // titles-dealers-reps package (2026-12-04): title notes, the DELIVERED register and unmatched cost lines a tester
  // uploaded for test VINs (no foreign key to the car)
  for (const table of ["title_note", "delivered_register", "cost_line_unmatched"]) {
    const exists = (await trx.raw(`SELECT to_regclass(?) AS t`, [`public.${table}`])).rows[0]?.t;
    if (!exists) continue;
    bump(counts, `Stock Data: ${table}`, await trx(table).whereRaw("upper(coalesce(vin, '')) like any(?)", [prefixes]).del());
  }

  // anything recorded that the sweep above did not cover
  for (const t of DELETE_ORDER.stock_data) {
    const these = recorded.filter((r) => r.table_name === t);
    if (!these.length) continue;
    bump(counts, `Stock Data: ${t}`, await trx(t).whereIn(these[0].key_column, these.map((r) => r.key_value)).del());
  }
}

async function restoreCrmAutoAdd(trx: Knex.Transaction, before: { enabled: boolean; fromDate: string | null; changedBy: string | null } | null | undefined, counts: Counts) {
  if (!before) return;
  const now = await crmAutoAddState(trx);
  if (now.enabled === before.enabled && now.fromDate === before.fromDate) return;
  await trx("crm_auto_add").where({ id: 1 }).update({ enabled: before.enabled, from_date: before.fromDate, changed_by: "test data cleared (put back)", changed_at: trx.fn.now() });
  // Settings > Change log, worded as lib/crmAutoAdd.ts setCrmAutoAdd words it
  const word = (s: { enabled: boolean; fromDate: string | null }) => JSON.stringify(s.enabled ? `on from ${s.fromDate ?? "today"}` : false);
  await trx("app_setting_change").insert({ key: "crm_auto_add", old_value: word(now), new_value: word(before), changed_by: "test data cleared (put back)" });
  bump(counts, "Settings put back: CRM add new purchases", 1);
}

async function restoreSnapshot(counts: Counts) {
  const snap = await db("test_data_snapshot").where({ id: 1 }).first();
  if (!snap) return;
  const by = "test data cleared (put back)";
  const before = new Map<string, unknown>((snap.app_settings || []).map((r: { key: string; value: unknown }) => [r.key, r.value]));
  const nowRows = await db("app_setting").select("key", "value");
  const now = new Map<string, unknown>(nowRows.map((r) => [r.key, r.value]));
  for (const name of Object.keys(SETTINGS) as SettingName[]) {
    const key = SETTINGS[name].key;
    const was = before.get(key);
    const is = now.get(key);
    if (JSON.stringify(was) === JSON.stringify(is)) continue;
    if (was === undefined) await clearSetting(name, by);
    else await setSetting(name, was as boolean | number, by);
    bump(counts, "Settings put back", 1);
  }
  const feedBefore = new Map<string, boolean>((snap.feed_settings || []).map((r: { source: string; paused: boolean }) => [r.source, !!r.paused]));
  const feedNow = await db.raw(`SELECT to_regclass('public.feed_setting') AS t`).then(async (r) => (r.rows[0]?.t ? db("feed_setting").select("source", "paused") : []));
  for (const f of feedNow as { source: string; paused: boolean }[]) {
    const was = feedBefore.get(f.source) ?? false;
    if (!!f.paused !== was) {
      await setFeedPaused(f.source as PausableFeed, was, by);
      bump(counts, "Settings put back: feed pause", 1);
    }
  }
  await db.transaction(async (trx) => {
    await restoreCrmAutoAdd(trx, snap.crm_auto_add, counts);
    await trx("test_data_snapshot").where({ id: 1 }).del();
  });
}

export interface ClearResult {
  cleared: string[];
  counts: Counts;
  problems: string[];
  settingsPutBack: boolean;
}

async function clearOne(def: ScenarioDef | null, counts: Counts, problems: string[]): Promise<boolean> {
  // def null = "clear all": every recorded row, every TEST VIN
  const scenarioIds = def ? [def.id] : SCENARIOS.map((s) => s.id);
  const recorded: { scenario: string; system: SystemId; table_name: string; key_column: string; key_value: string }[] = await db("test_data_row")
    .whereIn("scenario", scenarioIds)
    .select("scenario", "system", "table_name", "key_column", "key_value");

  // the other apps first; a system that cannot be reached keeps its records so a later clear can finish
  const failedSystems = new Set<SystemId>();
  for (const sys of ["auction", "fleet_command", "crm"] as External[]) {
    const rows = recorded.filter((r) => r.system === sys);
    if (!rows.length) continue;
    try {
      await deleteExternalRows(sys, rows, counts);
    } catch (e) {
      failedSystems.add(sys);
      problems.push(`${SYSTEM_LABEL[sys]}: ${e instanceof Error ? e.message : String(e)} (its test rows are still recorded; clear again once it is reachable)`);
    }
  }

  const prefixes = def ? [prefixOf(def)] : SCENARIOS.map(prefixOf);
  const staff = def ? TEST_STAFF_BY_SCENARIO[def.id] ?? [] : ALL_TEST_STAFF;
  await db.transaction(async (trx) => {
    // clear all (no def) also takes the cars and D2D deals a tester typed in by hand
    await clearStockData(trx, prefixes, staff, recorded.filter((r) => r.system === "stock_data"), counts, !def);
    const scenarioRows = await trx("test_data_scenario").whereIn("scenario", scenarioIds).select("scenario", "settings_before");
    for (const row of scenarioRows) {
      if (row.settings_before?.crmAutoAdd) await restoreCrmAutoAdd(trx, row.settings_before.crmAutoAdd, counts);
    }
    // forget what was cleared; keep the records of a system that failed
    await trx("test_data_row").whereIn("scenario", scenarioIds).whereNotIn("system", failedSystems.size ? Array.from(failedSystems) : ["-"]).del();
    const stillRecorded = new Set<string>((await trx("test_data_row").whereIn("scenario", scenarioIds).distinct("scenario")).map((r) => r.scenario));
    await trx("test_data_scenario").whereIn("scenario", scenarioIds.filter((s) => !stillRecorded.has(s))).del();
  });
  return failedSystems.size === 0;
}

export async function clearScenario(id: string): Promise<ClearResult> {
  assertEnabled();
  const def = scenarioById(id);
  if (!def) throw new TestDataError(`No test data scenario called ${id}`, 404);
  await ensureTestDataTables();
  await ensureBookShape();
  const counts: Counts = {};
  const problems: string[] = [];
  await clearOne(def, counts, problems);
  let settingsPutBack = false;
  const left = await db("test_data_scenario").count<{ n: string }[]>("* as n").first();
  if (Number(left?.n || 0) === 0) {
    await restoreSnapshot(counts);
    settingsPutBack = true;
  }
  return { cleared: [def.id], counts, problems, settingsPutBack };
}

export async function clearAllTestData(): Promise<ClearResult> {
  assertEnabled();
  await ensureTestDataTables();
  await ensureBookShape();
  const counts: Counts = {};
  const problems: string[] = [];
  const had = (await db("test_data_scenario").select("scenario")).map((r) => r.scenario as string);
  const ok = await clearOne(null, counts, problems);
  if (ok) await restoreSnapshot(counts);
  await turnOffTestPeople(counts, problems);
  return { cleared: had, counts, problems, settingsPutBack: ok };
}

// Test logins (Settings > Users, the settings-users case) have emails ending @test.stockdata.local. Clear all turns
// them off, never deletes them: a person is never deleted (their changes and sign-ins stay in the log), and an
// email that existed stays taken. Each turn-off is in the change log like any other, with Restore.
export const TEST_EMAIL_DOMAIN = "@test.stockdata.local";
async function turnOffTestPeople(counts: Counts, problems: string[]) {
  await ensureAccessTables();
  const people = await db("app_user").where({ active: true }).whereRaw("lower(email) like ?", [`%${TEST_EMAIL_DOMAIN}`]).select("id", "email");
  for (const p of people) {
    try {
      await runAccessChange(
        { type: "user_active", userId: p.id, active: false },
        { by: "test data cleared", actorId: null, reason: "Clear all test data: test logins are turned off, never deleted", force: true },
      );
      bump(counts, "Test logins turned off (Settings > Users)", 1);
    } catch (e) {
      problems.push(`Test login ${p.email}: ${e instanceof AccessRefused ? e.message : e instanceof Error ? e.message : String(e)}`);
    }
  }
}

// ------------------------------------------------------------------------------------------------
// test runs and results

export const RESULT_STATUSES = ["pass", "fail", "blocked", "skipped", "resolved"] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];

export async function listRuns() {
  await ensureTestDataTables();
  return db("test_run as r")
    .leftJoin(
      db("test_result").distinctOn("run_id", "case_id").orderBy([{ column: "run_id" }, { column: "case_id" }, { column: "at", order: "desc" }]).select("run_id", "case_id", "status").as("latest"),
      "latest.run_id",
      "r.id",
    )
    .groupBy("r.id")
    .orderBy("r.started_at", "desc")
    .select(
      "r.id",
      "r.name",
      "r.started_by",
      "r.started_at",
      db.raw("count(latest.case_id)::int as recorded"),
      db.raw("count(*) filter (where latest.status = 'pass')::int as passed"),
      db.raw("count(*) filter (where latest.status = 'fail')::int as failed"),
      db.raw("count(*) filter (where latest.status = 'blocked')::int as blocked"),
      db.raw("count(*) filter (where latest.status = 'skipped')::int as skipped"),
      db.raw("count(*) filter (where latest.status = 'resolved')::int as resolved"),
    );
}

export async function startRun(name: string, by: string) {
  await ensureTestDataTables();
  const [row] = await db("test_run").insert({ name: name.trim().slice(0, 200), started_by: by }).returning(["id", "name", "started_by", "started_at"]);
  return row;
}

export async function runResults(runId: string) {
  await ensureTestDataTables();
  const run = await db("test_run").where({ id: runId }).first();
  if (!run) throw new TestDataError("No such test run", 404);
  const latest = await db("test_result")
    .where({ run_id: runId })
    .distinctOn("case_id")
    .orderBy([{ column: "case_id" }, { column: "at", order: "desc" }])
    .select("case_id", "status", "note", "tester_email", "at");
  return { run, results: latest };
}

export async function recordResult(runId: string, caseId: string, status: ResultStatus, note: string | null, by: string) {
  await ensureTestDataTables();
  const run = await db("test_run").where({ id: runId }).first("id");
  if (!run) throw new TestDataError("No such test run", 404);
  const [row] = await db("test_result")
    .insert({ run_id: runId, case_id: caseId.slice(0, 200), status, note: note ? note.slice(0, 4000) : null, tester_email: by })
    .returning(["case_id", "status", "note", "tester_email", "at"]);
  return row;
}

// Before (when the scenario was created) and now, for every headline figure (Testing tab).
export async function scenarioFigures(id: string): Promise<{ createdAt: string | null; rows: { group: string; label: string; money: boolean; before: number | null; now: number }[] }> {
  await ensureTestDataTables();
  const row = await db("test_data_scenario").where({ scenario: id }).first("created_at", "figures_before");
  const now = await bookFigures();
  const before: Figure[] = Array.isArray(row?.figures_before) ? row.figures_before : [];
  const b = new Map(before.map((x) => [`${x.group}|${x.label}`, x.value]));
  return {
    createdAt: row?.created_at ? new Date(row.created_at).toISOString() : null,
    rows: now.map((x) => ({ group: x.group, label: x.label, money: x.money, before: b.has(`${x.group}|${x.label}`) ? (b.get(`${x.group}|${x.label}`) as number) : null, now: x.value })),
  };
}

// Every result recorded for one case in a run, oldest first (e.g. Fail, then Resolved)
export async function caseHistory(runId: string, caseId: string) {
  await ensureTestDataTables();
  return db("test_result").where({ run_id: runId, case_id: caseId }).orderBy("at").select("status", "note", "tester_email", "at");
}
