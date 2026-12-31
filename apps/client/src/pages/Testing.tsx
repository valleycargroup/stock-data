import { needsCreateFirst, PhaseChip, stepCreates, stepFeeds, stepPhases, stepsBeforePull } from "@/components/testing/stepPhases";
import { CASE_ABOUT } from "@/testing/caseAbout";
import { ExpectText, StepText } from "@/components/testing/StepText";
import { testingStepsApi } from "@/lib/testingApi";
import ScreenshotsBox from "@/components/testing/ScreenshotsBox";
import CaseHistory from "@/components/testing/CaseHistory";
import FiguresCard from "@/components/testing/FiguresCard";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { TEST_PLAN, type ScenarioId, type TestCase } from "@/testing/testPlan";
import {
  errorText,
  testingApi,
  type ClearResult,
  type FeedId,
  type ResultStatus,
  type ScenarioStatus,
  type TestResult,
  type TestRun,
  type TestingStatus,
} from "@/lib/testingApi";

// The Testing tab (Tech Support only): the test plan with its walkthroughs, the test data each case needs
// (create / clear, in Stock Data and the other apps' local databases), and a record of each run's results.

const GUIDE_URL = "https://claude.ai/artifact/Qk2zHuq5QkfvJHcMhhdLLh";

// a case's `tab` -> the page it tests and that tab's section of the tab guide
const TAB_INFO: Record<string, { page?: string; anchor: string }> = {
  Dashboard: { page: "/dashboard", anchor: "tab-dashboard" },
  Vehicles: { page: "/vehicles", anchor: "tab-vehicles" },
  "Buyers & Sellers": { page: "/reps", anchor: "tab-buyers" },
  "Buy Center": { page: "/buy-center", anchor: "tab-buycenter" },
  Payroll: { page: "/payroll", anchor: "tab-payroll" },
  Recon: { page: "/recon", anchor: "tab-recon" },
  Transport: { page: "/transport", anchor: "tab-transport" },
  Dealers: { page: "/dealers", anchor: "tab-dealers" },
  "Dealer to Dealer": { page: "/d2d", anchor: "tab-d2d" },
  Titles: { page: "/titles", anchor: "tab-titles" },
  Accounts: { page: "/accounts", anchor: "tab-accounts" },
  "Fleet Command": { page: "/fleet-command", anchor: "tab-fleet" },
  CRM: { page: "/crm-feed", anchor: "tab-crm" },
  Auction: { page: "/auction-feed", anchor: "tab-auction" },
  "Rules & Data Check": { page: "/rules", anchor: "tab-rules" },
  Settings: { page: "/settings", anchor: "tab-config" },
  Activity: { page: "/activity", anchor: "tab-activity" },
  People: { page: "/people", anchor: "tab-people" },
  "Cross-app": { anchor: "data-in" },
  Roles: { anchor: "overview" },
};

const FEED_LABEL: Record<FeedId, string> = { crm: "CRM", fleet_command: "Fleet Command", auction: "Auction" };
const STATUS_LABEL: Record<ResultStatus, string> = { pass: "Pass", fail: "Fail", blocked: "Blocked", skipped: "Skipped", resolved: "Resolved" };
const STATUS_STYLE: Record<ResultStatus | "none", string> = {
  pass: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
  fail: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  blocked: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300",
  skipped: "bg-muted text-muted-foreground",
  resolved: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
  none: "border text-muted-foreground",
};

const store = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(`testing.${k}`);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(`testing.${k}`, v);
    } catch {
      /* not kept; fine */
    }
  },
};

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const FEED_SUBJECT: Record<FeedId, string> = { crm: "The CRM", fleet_command: "Fleet Command", auction: "The Auction" };
// "Created ✓" with when, beside the walkthrough's Create step once the case's test data exists
const CreatedChip = ({ at }: { at: string | null }) => (
  <span className="inline-block whitespace-nowrap rounded-full border border-green-600 px-2 py-0.5 text-[11px] font-semibold text-green-800 dark:text-green-300">
    Created ✓{at ? ` ${when(at)}` : ""}
  </span>
);
const countText = (c: Record<string, number>) =>
  Object.entries(c)
    .map(([k, n]) => `${k}: ${n}`)
    .join(", ") || "nothing";

function Badge({ status }: { status: ResultStatus | null }) {
  return (
    <span className={`inline-flex shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[status ?? "none"]}`}>
      {status ? STATUS_LABEL[status] : "Not run"}
    </span>
  );
}

function ScenarioBox({
  s,
  busy,
  onCreate,
  onClear,
  onPull,
}: {
  s: ScenarioStatus;
  busy: string | null;
  onCreate: (id: ScenarioId) => void;
  onClear: (id: ScenarioId) => void;
  onPull: (feed: FeedId) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-md border p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-medium">
            {s.label} <span className="text-xs font-normal text-muted-foreground">({s.id})</span>
          </div>
          <div className="text-sm text-muted-foreground">{s.summary}</div>
          <div className="mt-1 text-sm">
            {s.created ? (
              <span className="text-green-700 dark:text-green-400">
                Created {when(s.created.at)}
                {s.created.by ? ` by ${s.created.by}` : ""} (dates count from {s.created.dataDate})
              </span>
            ) : (
              <span className="text-muted-foreground">Not created</span>
            )}
          </div>
          {s.created?.notes.map((n) => (
            <div key={n} className="text-xs text-muted-foreground">
              {n}
            </div>
          ))}
          {!s.available && !s.created && s.unavailable && <div className="mt-1 text-xs text-amber-700 dark:text-amber-400">{s.unavailable}</div>}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {!s.created ? (
            <Button size="sm" disabled={!s.available || !!busy} onClick={() => onCreate(s.id)}>
              {busy === `create:${s.id}` ? "Creating..." : "Create"}
            </Button>
          ) : (
            <>
              {s.pulls.map((f) => (
                <Button key={f} size="sm" variant="secondary" disabled={!!busy} onClick={() => onPull(f)}>
                  {busy === `pull:${f}` ? "Pulling..." : `Pull now: ${FEED_LABEL[f]}`}
                </Button>
              ))}
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => onClear(s.id)}>
                {busy === `clear:${s.id}` ? "Clearing..." : "Clear"}
              </Button>
            </>
          )}
        </div>
      </div>
      <button type="button" className="mt-2 text-xs text-primary underline" onClick={() => setOpen((o) => !o)}>
        {open ? "Hide" : "Show"} exactly what it creates
      </button>
      {open && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {s.creates.map((c) => (
            <li key={c}>{c}</li>
          ))}
          {s.created && <li className="text-muted-foreground">Rows created: {countText(s.created.counts)}</li>}
        </ul>
      )}
    </div>
  );
}

export default function Testing() {
  const { toast } = useToast();
  const [status, setStatus] = useState<TestingStatus | null>(null);
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [runId, setRunId] = useState<string | null>(store.get("run"));
  const [results, setResults] = useState<Map<string, TestResult>>(new Map());
  const [caseId, setCaseId] = useState<string>(store.get("case") || TEST_PLAN[0]?.id || "");
  const [busy, setBusy] = useState<string | null>(null);
  const [newRunName, setNewRunName] = useState("");
  const [note, setNote] = useState("");
  // after a result is recorded: the test data that case used, and whether a case not yet run still needs it
  const [afterResult, setAfterResult] = useState<{ caseTitle: string; items: { id: ScenarioId; label: string; stillNeededBy: string[] }[] } | null>(null);
  const [lastClear, setLastClear] = useState<ClearResult | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await testingApi.status());
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, []);

  const loadRuns = useCallback(async () => {
    try {
      const list = await testingApi.runs();
      setRuns(list);
      setRunId((cur) => (cur && list.some((r) => r.id === cur) ? cur : list[0]?.id ?? null));
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, []);

  // ticks on walkthrough steps, per run: "caseId|stepIndex" -> ok / fail (with the step text it was given for)
  const [ticks, setTicks] = useState<Map<string, { status: "ok" | "fail"; text: string }>>(new Map());
  const loadTicks = useCallback(async (id: string | null) => {
    if (!id) return setTicks(new Map());
    try {
      const rows = await testingStepsApi.list(id);
      setTicks(new Map(rows.map((r) => [`${r.case_id}|${r.step}`, { status: r.status, text: r.step_text }])));
    } catch {
      setTicks(new Map());
    }
  }, []);
  const tickOf = (c: TestCase, i: number) => {
    const t = ticks.get(`${c.id}|${i}`);
    return t && t.text === c.steps[i].do ? t.status : null; // a reworded step loses its old tick
  };
  const setTick = (c: TestCase, i: number, status: "ok" | "fail") => {
    if (!runId) return;
    const next = tickOf(c, i) === status ? null : status;
    const key = `${c.id}|${i}`;
    setTicks((m) => {
      const n = new Map(m);
      if (next) n.set(key, { status: next, text: c.steps[i].do });
      else n.delete(key);
      return n;
    });
    testingStepsApi.set(runId, c.id, i, next, c.steps[i].do).catch((e) => toast({ variant: "destructive", title: "Couldn't save the tick", description: errorText(e) }));
  };

  const loadResults = useCallback(async (id: string | null) => {
    if (!id) return setResults(new Map());
    try {
      const r = await testingApi.results(id);
      setResults(new Map(r.results.map((x) => [x.case_id, x])));
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    void loadRuns();
  }, [loadStatus, loadRuns]);
  useEffect(() => {
    if (runId) store.set("run", runId);
    void loadResults(runId);
    void loadTicks(runId);
  }, [runId, loadResults, loadTicks]);
  useEffect(() => {
    store.set("case", caseId);
    setNote(results.get(caseId)?.note ?? "");
  }, [caseId, results]);

  const byTab = useMemo(() => {
    const m = new Map<string, TestCase[]>();
    for (const c of TEST_PLAN) m.set(c.tab, [...(m.get(c.tab) || []), c]);
    return Array.from(m.entries());
  }, []);
  const current = TEST_PLAN.find((c) => c.id === caseId) ?? TEST_PLAN[0];
  const scenarioById = useMemo(() => new Map((status?.scenarios || []).map((s) => [s.id, s])), [status]);
  const run = runs.find((r) => r.id === runId) ?? null;
  // the walkthrough's live state: is this case's test data created, and was a feed pulled since
  const dataState = (() => {
    const list = current.scenarios.map((id) => scenarioById.get(id)).filter((s): s is NonNullable<typeof s> => Boolean(s));
    const created = list.filter((s) => s.created);
    return {
      allCreated: list.length > 0 && created.length === list.length,
      createdAt: created.map((s) => s.created!.at).sort().slice(-1)[0] ?? null,
      missing: list.filter((s) => !s.created).map((s) => s.label),
      feeds: [...new Set(list.flatMap((s) => s.pulls))] as FeedId[],
      pulled: list.flatMap((s) => s.pulledSince ?? []).filter((p, i, all) => all.findIndex((q) => q.feed === p.feed) === i),
      beforePull: stepsBeforePull(current),
    };
  })();

  const tally = useMemo(() => {
    const t = { pass: 0, fail: 0, blocked: 0, skipped: 0, resolved: 0, none: 0 };
    for (const c of TEST_PLAN) {
      const r = results.get(c.id);
      t[r ? r.status : "none"] += 1;
    }
    return t;
  }, [results]);

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast({ title: "Not done", description: errorText(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const create = (id: ScenarioId) =>
    act(`create:${id}`, async () => {
      const r = await testingApi.create(id);
      toast({ title: `${r.label}: test data created`, description: `${countText(r.counts)}${r.pulls.length ? ". Press Pull now to bring it into Stock Data." : ""}` });
      await loadStatus();
    });
  const clearReport = (r: ClearResult, what: string) => {
    setLastClear(r);
    toast({
      title: r.problems.length ? `${what}: partly cleared` : `${what}: cleared`,
      description: `${countText(r.counts)}${r.settingsPutBack ? ". Settings put back as they were before the first test data." : ""}${r.problems.length ? `. ${r.problems.join(" ")}` : ""}`,
      variant: r.problems.length ? "destructive" : undefined,
    });
  };
  const clear = (id: ScenarioId) =>
    act(`clear:${id}`, async () => {
      clearReport(await testingApi.clear(id), scenarioById.get(id)?.label ?? id);
      await loadStatus();
      setAfterResult((a) => (a ? { ...a, items: a.items.filter((x) => x.id !== id) } : a));
    });
  const clearAll = () => {
    if (!window.confirm("Clear ALL test data in Stock Data and the other apps' local databases, and put the settings back as they were before the first test data? Pay runs that hold a test line are undone too.")) return;
    void act("clear-all", async () => {
      clearReport(await testingApi.clearAll(), "All test data");
      await loadStatus();
    });
  };
  const pull = (feed: FeedId) =>
    act(`pull:${feed}`, async () => {
      const r = await testingApi.pull(feed);
      const bits = Object.entries(r)
        .filter(([, v]) => typeof v === "number")
        .map(([k, v]) => `${k} ${v}`)
        .join(", ");
      toast({ title: `Pulled from ${FEED_LABEL[feed]}`, description: bits });
    });
  const startRun = () =>
    act("run", async () => {
      const r = await testingApi.startRun(newRunName.trim());
      setNewRunName("");
      await loadRuns();
      setRunId(r.id);
      toast({ title: `Run "${r.name}" started` });
    });
  const record = (st: ResultStatus) =>
    act(`result:${st}`, async () => {
      if (!runId) throw new Error("Start a run first (top of the page): every result belongs to a run.");
      const r = await testingApi.record(runId, current.id, st, note.trim() || null);
      const done = new Map(results).set(current.id, r);
      setResults(done);
      // offer to clear this case's test data, unless a case not yet run still needs it
      const items = current.scenarios
        .filter((id) => scenarioById.get(id)?.created)
        .map((id) => ({
          id,
          label: scenarioById.get(id)?.label ?? id,
          stillNeededBy: TEST_PLAN.filter((c) => c.scenarios.includes(id) && !done.has(c.id)).map((c) => c.title),
        }));
      setAfterResult(items.length ? { caseTitle: current.title, items } : null);
      void loadRuns();
      // on to the next case not yet marked in this run
      const i = TEST_PLAN.findIndex((c) => c.id === current.id);
      const next = TEST_PLAN.slice(i + 1).find((c) => !results.has(c.id));
      if (next) setCaseId(next.id);
    });
  const copyResults = async () => {
    if (!run) return;
    const lines = [
      `Stock Data test run: ${run.name}`,
      `Started ${when(run.started_at)}${run.started_by ? ` by ${run.started_by}` : ""}. Copied ${when(new Date().toISOString())}.`,
      `Passed ${tally.pass}, failed ${tally.fail}, blocked ${tally.blocked}, skipped ${tally.skipped}, resolved ${tally.resolved}, not run ${tally.none} (of ${TEST_PLAN.length}).`,
      "",
    ];
    for (const [tab, cases] of byTab) {
      lines.push(`${tab}`);
      for (const c of cases) {
        const r = results.get(c.id);
        lines.push(`  ${r ? STATUS_LABEL[r.status].toUpperCase() : "NOT RUN"}  ${c.title} [${c.id}]${r?.note ? ` - ${r.note}` : ""}${r?.tester_email ? ` (${r.tester_email})` : ""}`);
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      toast({ title: "Run results copied" });
    } catch {
      toast({ title: "Could not copy", description: "The browser did not allow it.", variant: "destructive" });
    }
  };

  if (loadError && !status) {
    return (
      <Card>
        <CardContent className="p-6 text-sm">Could not load the Testing page: {loadError}</CardContent>
      </Card>
    );
  }
  if (!status) return <Skeleton className="h-96 w-full" />;

  const info = TAB_INFO[current?.tab] ?? { anchor: "overview" };
  const createdCount = status.scenarios.filter((s) => s.created).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Testing</h1>
          <p className="text-sm text-muted-foreground">
            The test plan, step by step, with the test data each case needs. Tech Support only.
          </p>
        </div>
        <a href={GUIDE_URL} target="_blank" rel="noreferrer" className="text-sm font-medium text-primary underline">
          Tab guide (opens in a new tab)
        </a>
      </div>

      {!status.enabled && (
        <Card className="border-amber-500">
          <CardContent className="p-4 text-sm">
            <strong>Test data is switched off on this server.</strong> {status.reason} You can still read the plan and record results, but test data cannot be
            created, cleared or pulled here. (It only ever works on a local server with TEST_DATA_ENABLED=true.)
          </CardContent>
        </Card>
      )}

      {/* run and summary bar */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-sm font-medium" htmlFor="run">
              Run
            </label>
            <select
              id="run"
              className="h-9 min-w-[14rem] rounded-md border bg-background px-2 text-sm"
              value={runId ?? ""}
              onChange={(e) => setRunId(e.target.value || null)}
            >
              {!runs.length && <option value="">No runs yet</option>}
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({when(r.started_at)})
                </option>
              ))}
            </select>
            <Input className="h-9 w-56" placeholder="New run name, e.g. 10 Nov full pass" value={newRunName} onChange={(e) => setNewRunName(e.target.value)} />
            <Button size="sm" disabled={!newRunName.trim() || !!busy} onClick={startRun}>
              Start a new run
            </Button>
            <Button size="sm" variant="outline" disabled={!run} onClick={copyResults}>
              Copy run results as text
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge status="pass" /> {tally.pass}
            <Badge status="fail" /> {tally.fail}
            <Badge status="blocked" /> {tally.blocked}
            <Badge status="skipped" /> {tally.skipped}
            <Badge status="resolved" /> {tally.resolved}
            <Badge status={null} /> {tally.none}
            <span className="text-muted-foreground">of {TEST_PLAN.length} cases{run ? ` in "${run.name}"` : " (start a run to record results)"}</span>
          </div>
        </CardContent>
      </Card>

      {/* test data overview */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">Test data</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
            <span>Stock Data: this server</span>
            {Object.values(status.systems).map((s) => (
              <span key={s.label} className={s.connected ? "" : "text-amber-700 dark:text-amber-400"} title={s.problem ?? ""}>
                {s.label}: {s.connected ? "connected (local)" : "not connected"}
              </span>
            ))}
          </div>
          <div className="text-muted-foreground">
            {createdCount} of {status.scenarios.length} scenarios created. Every test car's VIN starts with TEST; dealers and reps are named TEST ...
            Clearing removes exactly what was created, plus what the feeds wrote for those cars. When the last test data is cleared, Settings, the
            feed pauses and the CRM "add new purchases" switch go back to how they were before the first test data
            {status.settingsNotedAt ? ` (noted ${when(status.settingsNotedAt)})` : ""}.
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Hide all scenarios" : "Show all scenarios"}
            </Button>
            <Button size="sm" variant="destructive" disabled={!status.enabled || !!busy} onClick={clearAll}>
              {busy === "clear-all" ? "Clearing..." : "Clear all test data"}
            </Button>
          </div>
          <div className="text-xs text-muted-foreground">
            "Clear all test data" also removes what you typed in by hand during a test case, in Stock Data only: every car whose VIN starts with
            TEST (for example TESTADDV000000001 from Add Vehicle) with its costs, commissions and history, and every D2D deal whose VIN starts
            with TEST or whose stock # starts with TD2D (for example TD2DA001). Test logins (Settings &gt; Users, emails ending @test.stockdata.local) are
            turned off, never deleted. The last-clear line below counts them.
          </div>
          {lastClear && (
            <div className="rounded-md border bg-muted/40 p-2 text-xs">
              Last clear: {countText(lastClear.counts)}
              {lastClear.settingsPutBack ? ". Settings put back." : ""}
              {lastClear.problems.map((p) => (
                <div key={p} className="text-red-700 dark:text-red-400">
                  {p}
                </div>
              ))}
            </div>
          )}
          {showAll && (
            <div className="flex flex-col gap-2">
              {status.scenarios.map((s) => (
                <ScenarioBox key={s.id} s={s} busy={busy} onCreate={create} onClear={clear} onPull={pull} />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(16rem,22rem)_1fr]">
        {/* the plan, by tab */}
        <Card className="lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto">
          <CardContent className="flex flex-col gap-3 p-3">
            {byTab.map(([tab, cases]) => (
              <div key={tab}>
                <div className="px-1 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {tab} <span className="font-normal">({cases.filter((c) => results.get(c.id)?.status === "pass").length}/{cases.length})</span>
                </div>
                <div className="flex flex-col">
                  {cases.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCaseId(c.id)}
                      className={`flex items-start justify-between gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted ${c.id === current?.id ? "bg-muted font-medium" : ""}`}
                    >
                      <span className="min-w-0">{c.title}</span>
                      <span className="flex shrink-0 flex-col items-end gap-0.5">
                        <Badge status={results.get(c.id)?.status ?? null} />
                        {(() => {
                          const done = c.steps.filter((_, i) => tickOf(c, i)).length;
                          const bad = c.steps.filter((_, i) => tickOf(c, i) === "fail").length;
                          return done > 0 ? (
                            <span className={`text-[11px] ${bad ? "text-red-700 dark:text-red-400" : "text-muted-foreground"}`}>
                              {done}/{c.steps.length} steps{bad ? `, ${bad} failed` : ""}
                            </span>
                          ) : null;
                        })()}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* the selected case */}
        {current && (
          <div className="flex min-w-0 flex-col gap-4">
            {afterResult && afterResult.items.length > 0 && (
              <Card className="border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/30">
                <CardContent className="flex flex-col gap-2 p-4 text-sm">
                  <div className="font-medium">Result saved for "{afterResult.caseTitle}". Clear its test data?</div>
                  {afterResult.items.map((x) => (
                    <div key={x.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{x.label}:</span>
                      {x.stillNeededBy.length === 0 ? (
                        <span>no case still to run needs it.</span>
                      ) : (
                        <span title={x.stillNeededBy.join(" · ")}>
                          still needed by {x.stillNeededBy.length} case{x.stillNeededBy.length === 1 ? "" : "s"} not run yet (e.g. "{x.stillNeededBy[0]}"), so keeping it is best.
                        </span>
                      )}
                      <Button size="sm" variant={x.stillNeededBy.length === 0 ? "default" : "outline"} disabled={!!busy} onClick={() => clear(x.id)}>
                        {x.stillNeededBy.length === 0 ? "Clear it now" : "Clear anyway"}
                      </Button>
                    </div>
                  ))}
                  <div>
                    <Button size="sm" variant="ghost" onClick={() => setAfterResult(null)}>
                      Keep the test data
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  {current.tab} <span className="font-normal">· {current.id}</span>
                </CardTitle>
                <div className="text-lg font-semibold">{current.title}</div>
                <div className="flex flex-wrap gap-4 text-sm">
                  {info.page && (
                    <Link to={info.page} className="text-primary underline">
                      Go to the {current.tab} page
                    </Link>
                  )}
                  <a href={`${GUIDE_URL}#${info.anchor}`} target="_blank" rel="noreferrer" className="text-primary underline">
                    What this tab does
                  </a>
                </div>
                {current.roles?.length ? (
                  <p className="text-sm">
                    Sign in as: <strong>{current.roles.join(", ")}</strong> (sidebar "Local dev: sign in as"; come back as Tech Support to record the result).
                  </p>
                ) : null}
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {current.tab === "Payroll" && (
                  <div className="rounded-md border border-amber-500 bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
                    Closing a run stamps every due line in the lane; Clear payroll-run undoes the whole run.
                  </div>
                )}
                {current.scenarios.length ? (
                  <div className="flex flex-col gap-2">
                    <div className="text-sm font-medium">Test data for this case</div>
                    {current.scenarios.map((id) => {
                      const s = scenarioById.get(id);
                      return s ? (
                        <ScenarioBox key={id} s={s} busy={busy} onCreate={create} onClear={clear} onPull={pull} />
                      ) : (
                        <div key={id} className="text-sm text-red-700">
                          Unknown scenario {id}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground">No test data needed: this case uses the book as it is.</div>
                )}
              </CardContent>
            </Card>

            {/* before / now for each created scenario, so "up by" steps need no figures written down */}
            {current.scenarios.map((id) => {
              const s = scenarioById.get(id);
              return s?.created ? <FiguresCard key={`${id}|${s.created.at}`} scenario={id} label={s.label} version={0} /> : null;
            })}

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Walkthrough</CardTitle>
                {/* what is being tested, what it should do, and why it matters, in plain words (testing/caseAbout.ts) */}
                {CASE_ABOUT[current.id] && (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md border bg-muted/40 p-3 text-sm">
                    <dt className="font-semibold">What we're testing</dt>
                    <dd>{CASE_ABOUT[current.id].feature}</dd>
                    <dt className="font-semibold">What it should do</dt>
                    <dd>{CASE_ABOUT[current.id].does}</dd>
                    <dt className="font-semibold">Why we test it</dt>
                    <dd>{CASE_ABOUT[current.id].why}</dd>
                  </dl>
                )}
                {needsCreateFirst(current) &&
                  (dataState.allCreated ? (
                    <p className="text-sm text-green-700 dark:text-green-400">
                      <CreatedChip at={dataState.createdAt} /> The test data for this case is created; start at step 1.
                    </p>
                  ) : (
                    <p className="text-sm">
                      <PhaseChip phase="create" /> Before step 1: press "Create" on{" "}
                      {dataState.missing.length === 1
                        ? dataState.missing[0]
                        : `${dataState.missing.slice(0, -1).join(", ")} and ${dataState.missing[dataState.missing.length - 1]}`}{" "}
                      above.
                    </p>
                  ))}
                {dataState.pulled.length > 0 && dataState.beforePull.length > 0 && (
                  <div className="mt-1 rounded-md border border-amber-500 bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
                    {dataState.pulled.map((p) => (
                      <div key={p.feed}>
                        {FEED_SUBJECT[p.feed]} was pulled {when(p.at)} ({p.by === "schedule" ? "by the automatic schedule" : "with Pull now"}), after this
                        test data was created.
                      </div>
                    ))}
                    <div>
                      Step{dataState.beforePull.length === 1 ? "" : "s"} {dataState.beforePull.join(", ")} expect{dataState.beforePull.length === 1 ? "s" : ""} it
                      not pulled yet: if you haven't done {dataState.beforePull.length === 1 ? "it" : "them"}, press "Clear" and then "Create" on the test data
                      above first.
                    </div>
                  </div>
                )}
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8">#</TableHead>
                      <TableHead>Do this</TableHead>
                      <TableHead>You should see</TableHead>
                      <TableHead className="w-24 text-center">Checked</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {current.steps.map((st, i) => (
                      <TableRow key={i}>
                        <TableCell className="align-top text-muted-foreground">{i + 1}</TableCell>
                        <TableCell className="whitespace-pre-line align-top">
                          {/* where the step sits: before / Create / after Create / Pull now / after Pull */}
                          <div className="mb-1">
                            <PhaseChip phase={stepPhases(current)[i]} />
                            {/* the Create step says whether it's already done (also a Pull step that creates first) */}
                            {(stepPhases(current)[i] === "create" || (stepPhases(current)[i] === "pull" && stepCreates(st.do))) &&
                              (dataState.allCreated ? (
                                <span className="ml-1">
                                  <CreatedChip at={dataState.createdAt} />
                                </span>
                              ) : (
                                <span className="ml-1 text-xs text-muted-foreground">not created yet</span>
                              ))}
                            {/* the Pull step says whether that feed was pulled since the test data was created */}
                            {stepPhases(current)[i] === "pull" &&
                              dataState.allCreated &&
                              (() => {
                                const named = stepFeeds(st.do);
                                const feeds = named.length ? named : dataState.feeds;
                                const done = feeds.map((f) => dataState.pulled.find((p) => p.feed === f)).filter(Boolean) as { feed: FeedId; at: string; by: string | null }[];
                                return done.length === feeds.length && feeds.length ? (
                                  <span className="ml-1">
                                    <span className="inline-block whitespace-nowrap rounded-full border border-blue-600 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                                      Pulled ✓ {when(done.map((d) => d.at).sort().slice(-1)[0])}
                                      {done.every((d) => d.by === "schedule") ? " (automatic)" : ""}
                                    </span>
                                  </span>
                                ) : (
                                  <span className="ml-1 text-xs text-muted-foreground">not pulled yet</span>
                                );
                              })()}
                          </div>
                          <StepText text={st.do} />
                        </TableCell>
                        <TableCell className="whitespace-pre-line align-top"><ExpectText text={st.expect} /></TableCell>
                        <TableCell className="align-top">
                          <div className="flex justify-center gap-1">
                            <button
                              type="button"
                              disabled={!runId}
                              title={runId ? "This step worked (click again to undo)" : "Start a run to tick steps"}
                              aria-pressed={tickOf(current, i) === "ok"}
                              onClick={() => setTick(current, i, "ok")}
                              className={`h-8 w-8 rounded-md border text-base font-bold ${tickOf(current, i) === "ok" ? "border-green-700 bg-green-700 text-white" : "text-green-700 hover:bg-green-50 dark:hover:bg-green-950"}`}
                            >
                              ✓
                            </button>
                            <button
                              type="button"
                              disabled={!runId}
                              title={runId ? "This step failed (click again to undo)" : "Start a run to tick steps"}
                              aria-pressed={tickOf(current, i) === "fail"}
                              onClick={() => setTick(current, i, "fail")}
                              className={`h-8 w-8 rounded-md border text-base font-bold ${tickOf(current, i) === "fail" ? "border-red-700 bg-red-700 text-white" : "text-red-700 hover:bg-red-50 dark:hover:bg-red-950"}`}
                            >
                              ✗
                            </button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Result</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {results.get(current.id) && (
                  <div className="text-sm">
                    Recorded: <Badge status={results.get(current.id)!.status} /> {when(results.get(current.id)!.at)}
                    {results.get(current.id)!.tester_email ? ` by ${results.get(current.id)!.tester_email}` : ""}
                  </div>
                )}
                <Textarea placeholder="Note (what you saw, if anything was off)" value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" className="bg-green-700 text-white hover:bg-green-800" disabled={!!busy || !runId} onClick={() => record("pass")}>
                    Pass
                  </Button>
                  <Button size="sm" variant="destructive" disabled={!!busy || !runId} onClick={() => record("fail")}>
                    Fail
                  </Button>
                  <Button size="sm" variant="secondary" disabled={!!busy || !runId} onClick={() => record("blocked")}>
                    Blocked
                  </Button>
                  <Button size="sm" variant="outline" disabled={!!busy || !runId} onClick={() => record("skipped")}>
                    Skip
                  </Button>
                  <Button
                    size="sm"
                    className="bg-blue-700 text-white hover:bg-blue-800"
                    disabled={!!busy || !runId || !["fail", "blocked"].includes(results.get(current.id)?.status ?? "")}
                    title="For a case that failed or was blocked and has since been fixed. Say what was fixed in the note."
                    onClick={() => record("resolved")}
                  >
                    Resolved
                  </Button>
                  {!runId && <span className="self-center text-sm text-muted-foreground">Start a run at the top to record results.</span>}
                </div>
                {runId && <CaseHistory key={`${runId}|${current.id}|${results.get(current.id)?.at ?? ""}`} runId={runId} caseId={current.id} />}
                {runId && <ScreenshotsBox key={`${runId}|${current.id}`} runId={runId} caseId={current.id} />}
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
