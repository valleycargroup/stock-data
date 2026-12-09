import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { payrollRunsApi, cents, fmtDate, weekday, LANE_LABEL, PayrollError, type BuybackSuggestion, type Lane, type PayAccount, type PayRun as PayRunData, type Sweep } from "@/lib/payrollRunsApi";
import PaySheetCard from "./PaySheetCard";
import PastRuns from "./PastRuns";
import PayPacket from "./PayPacket";
import BonusForSomeoneElse from "./BonusForSomeoneElse";

const WAITING_PAGE = 250;
import { printRun, runCsv, runText } from "./payrollText";

const pill = (on: boolean) => `rounded-full border px-3 py-1 text-sm ${on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted"}`;

// Darren's pay run (17 Sept face, Payroll tab): lane, pay date, everything outstanding or this
// period only, one pay sheet per person, buyback chargebacks, the waiting list, close the run,
// and runs already paid.
const PayRun = () => {
  const { toast } = useToast();
  const [lane, setLane] = useState<Lane>("wholesale");
  const [sweep, setSweep] = useState<Sweep>("all");
  const [payDate, setPayDate] = useState<string | null>(null);
  const [run, setRun] = useState<PayRunData | null>(null);
  const [accounts, setAccounts] = useState<PayAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [showWaiting, setShowWaiting] = useState(false);
  const [waitingFind, setWaitingFind] = useState("");
  const [waitingAll, setWaitingAll] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closing, setClosing] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);

  const load = useCallback(
    (quiet = false) => {
      if (!quiet) setLoading(true);
      return payrollRunsApi
        .run(lane, sweep, payDate)
        .then((r) => {
          setRun(r);
          if (!payDate) setPayDate(r.pay_date);
        })
        .catch((e) => toast({ variant: "destructive", title: "Pay run not loaded", description: e instanceof Error ? e.message : undefined }))
        .finally(() => setLoading(false));
    },
    [lane, sweep, payDate, toast],
  );

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    payrollRunsApi.accounts().then(setAccounts).catch(() => setAccounts([]));
  }, []);

  function switchLane(l: Lane) {
    setLane(l);
    setPayDate(null); // each lane has its own calendar: start on its next payday
    setProblems([]);
  }

  async function copyText(kind: "csv" | "text") {
    if (!run) return;
    try {
      await navigator.clipboard.writeText(kind === "csv" ? runCsv(run, accounts) : runText(run));
      toast({ title: "Copied", description: kind === "csv" ? "The run is on the clipboard as CSV." : "The run is on the clipboard as text." });
    } catch {
      toast({ variant: "destructive", title: "Could not copy to the clipboard" });
    }
  }

  async function close() {
    if (!run) return;
    setClosing(true);
    setProblems([]);
    try {
      const r = await payrollRunsApi.close(run.lane, run.pay_date, run.sweep, run.total);
      toast({ title: "Run closed", description: `${r.sheets} pay sheets, ${cents(r.total)}. ${r.stamped} commission lines stamped paid ${fmtDate(run.pay_date)}.` });
      setConfirmClose(false);
      setRefreshKey((k) => k + 1);
      await load();
    } catch (e) {
      setProblems(e instanceof PayrollError ? e.problems : []);
      toast({ variant: "destructive", title: "The run did not close", description: e instanceof Error ? e.message : undefined });
      setConfirmClose(false);
    } finally {
      setClosing(false);
    }
  }

  async function buyback(action: "apply" | "waive" | "unwaive" | "unapply", b: BuybackSuggestion) {
    try {
      if (action === "apply") await payrollRunsApi.applyBuyback(lane, b);
      else if (action === "unapply" && b.adjustment_id) await payrollRunsApi.removeAdjustment(b.adjustment_id);
      else if (action === "waive") {
        const reason = window.prompt(`Waive the ${cents(b.amount)} buyback chargeback on ${b.bb_stock} for ${b.staff_id}? Say why (optional):`, "");
        if (reason === null) return;
        await payrollRunsApi.waiveBuyback(lane, b, reason);
      } else if (action === "unwaive" && b.waive_id) await payrollRunsApi.unwaiveBuyback(b.waive_id);
      await load(true);
    } catch (e) {
      toast({ variant: "destructive", title: "Not changed", description: e instanceof Error ? e.message : undefined });
    }
  }

  const bbOpen = run?.buybacks.filter((b) => b.status !== "collected") ?? [];
  const bbCollected = run?.buybacks.filter((b) => b.status === "collected") ?? [];
  const noMethod = run?.sheets.filter((s) => !s.detail.method).length ?? 0;
  const otherMissing = (run?.missing_count ?? 0) - noMethod;

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">Pay run</h2>
      <div className="flex flex-wrap items-center gap-2">
        {(["wholesale", "bc", "retail"] as Lane[]).map((l) => (
          <button key={l} className={pill(lane === l)} onClick={() => switchLane(l)}>
            {LANE_LABEL[l]}
          </button>
        ))}
        {run && <span className="ml-2 text-xs text-muted-foreground">Gate: {run.gate_rule}</span>}
      </div>

      <Card>
        <CardContent className="grid gap-4 p-4 md:grid-cols-4">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Pay date
            <Input type="date" className="h-9" value={payDate ?? ""} onChange={(e) => setPayDate(e.target.value || null)} />
            {run?.upcoming && (
              <span className="flex flex-wrap gap-1">
                {run.upcoming.slice(0, 4).map((u) => (
                  <button key={u.pay_date} className="text-primary hover:underline" title={u.moved ? `Moved off ${u.moved} ${fmtDate(u.scheduled)}` : undefined} onClick={() => setPayDate(u.pay_date)}>
                    {fmtDate(u.pay_date)}
                  </button>
                ))}
              </span>
            )}
          </label>
          <div className="flex flex-col gap-1 text-xs text-muted-foreground">
            Include
            <div className="flex flex-wrap gap-2">
              <button className={pill(sweep === "all")} onClick={() => setSweep("all")}>
                Everything outstanding
              </button>
              <button className={pill(sweep === "period")} onClick={() => setSweep("period")}>
                This period only
              </button>
            </div>
          </div>
          <div className="flex flex-col gap-1 text-xs text-muted-foreground md:col-span-2">
            Cycle
            {run && (
              <span className="text-sm text-foreground">
                {lane === "wholesale" ? "Semi-monthly, the 1st and the 15th" : "Biweekly, Wednesday to Tuesday, paid the Friday"} · this run covers {fmtDate(run.window.start)} to {fmtDate(run.window.end)}
                {run.moved_off_weekend && ` · scheduled ${weekday(run.scheduled_date)} ${fmtDate(run.scheduled_date)}${run.moved_reason && run.moved_reason !== weekday(run.scheduled_date) ? ` (${run.moved_reason})` : ""}, paid ${weekday(run.pay_date)} ${fmtDate(run.pay_date)}`}
                {!run.on_schedule && ` · ${fmtDate(run.pay_date)} is not a scheduled payday (window of ${fmtDate(run.scheduled_date)})`}
              </span>
            )}
            {run && (
              <span>
                {run.calendar_note} <b>Working assumption</b> until Darren decides; Tech Support can change it in Settings &gt; Decisions (Payroll).
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {loading && <Skeleton className="h-40 w-full" />}

      {!loading && run?.note && (
        <Card>
          <CardContent className="p-4 text-sm text-muted-foreground">{run.note}</CardContent>
        </Card>
      )}

      {!loading && run && !run.note && (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              ["Pay sheets", String(run.sheets.length), "people on this run"],
              ["Cars on the run", String(run.car_count), "cleared the gate, not yet paid"],
              ["Run total", cents(run.total), run.sheets.some((s) => s.bonus_total) ? "includes bonus" : ""],
              ["Waiting", String(run.waiting.length), `gate not met · ${cents(run.waiting_total)}`],
            ].map(([t, v, s]) => (
              <Card key={t}>
                <CardContent className="p-4">
                  <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t}</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{v}</div>
                  <div className="text-xs text-muted-foreground">{s}</div>
                </CardContent>
              </Card>
            ))}
          </div>

          {(bbOpen.length > 0 || bbCollected.length > 0) && (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-semibold text-muted-foreground">
                  $100 buyback chargebacks — suggested
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <p className="text-xs text-muted-foreground">
                  Darren, 9 Sept: a seller paid his flat on a car we then bought back owes it back on his next cheque. Worked out from the book's BB rows: the seller must have been paid, an Overstock pull is not a buyback, and a kick never is. Buybacks will later come from Fleet Command; until then
                  nothing comes off a sheet until you press <b>Take it</b>. <b>Waive</b> if it was settled another way.
                </p>
                {bbOpen.length > 0 && (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Seller</TableHead>
                        <TableHead>Buyback</TableHead>
                        <TableHead>Original</TableHead>
                        <TableHead>Back from</TableHead>
                        <TableHead>Bought back</TableHead>
                        <TableHead>Resold</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {bbOpen.map((b) => (
                        <TableRow key={`${b.bb_vehicle_id}-${b.staff_id}`}>
                          <TableCell className="font-medium">{b.staff_id}</TableCell>
                          <TableCell>
                            <Link to={`/vehicles/${b.bb_vehicle_id}`} className="hover:underline">
                              {b.bb_stock}
                            </Link>
                          </TableCell>
                          <TableCell>
                            <Link to={`/vehicles/${b.orig_vehicle_id}`} className="hover:underline">
                              {b.orig_stock}
                            </Link>{" "}
                            <span className="text-xs text-muted-foreground">flat paid {fmtDate(b.seller_paid_on)}</span>
                          </TableCell>
                          <TableCell>{b.back_from || "not recorded"}</TableCell>
                          <TableCell className="tabular-nums">{fmtDate(b.bought_back)}</TableCell>
                          <TableCell>{b.resold_to ? `${b.resold_to} ${fmtDate(b.resold_on)}` : "not resold yet"}</TableCell>
                          <TableCell className="text-right tabular-nums text-destructive">{cents(b.amount)}</TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {b.status === "suggested" && (
                              <>
                                <button className="mr-3 text-primary hover:underline" onClick={() => buyback("apply", b)}>
                                  Take it
                                </button>
                                <button className="text-primary hover:underline" onClick={() => buyback("waive", b)}>
                                  Waive
                                </button>
                              </>
                            )}
                            {b.status === "applied" && (
                              <>
                                <span className="mr-2 text-muted-foreground">on the sheet</span>
                                <button className="text-primary hover:underline" onClick={() => buyback("unapply", b)}>
                                  undo
                                </button>
                              </>
                            )}
                            {b.status === "waived" && (
                              <>
                                <span className="mr-2 text-muted-foreground" title={b.waive_reason ?? ""}>
                                  waived
                                </span>
                                <button className="text-primary hover:underline" onClick={() => buyback("unwaive", b)}>
                                  undo
                                </button>
                              </>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                {bbCollected.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {bbCollected.length} more buyback{bbCollected.length === 1 ? "" : "s"} ({cents(bbCollected.reduce((s, b) => s + b.amount, 0))}) are counted as already collected, so they are not offered again.{" "}
                    {Array.from(new Set(bbCollected.map((b) => b.collected_note).filter(Boolean))).slice(0, 3).map((n) => (
                      <span key={n} className="block">
                        {n}
                      </span>
                    ))}
                    The register is the CHG_COLLECTED sheet in the payroll packet below.
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {run.sheets.length === 0 && (
            <Card>
              <CardContent className="p-4 text-sm text-muted-foreground">
                <b>Nothing eligible.</b> No {LANE_LABEL[run.lane].toLowerCase()} units have met the gate ({run.gate_rule}){run.sweep === "period" ? " inside this period" : ""}.
              </CardContent>
            </Card>
          )}

          {run.sheets.map((s) => (
            <PaySheetCard key={s.staff_id} sheet={s} lane={run.lane} accounts={accounts} onChanged={() => load(true)} />
          ))}

          <BonusForSomeoneElse lane={run.lane} onSheet={new Set(run.sheets.map((s) => s.staff_id))} onAdded={() => load(true)} />

          {run.not_taken.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-semibold text-muted-foreground">
                  Negative buyer commission not taken off pay · {run.not_taken.length} · {cents(run.not_taken_total)}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                <p className="text-xs text-muted-foreground">
                  These cars lost money, so the buyer's commission is negative. Settings &gt; Decisions (Payroll) says not to take it off pay, so each shows as $0 on the run and is not in any total. They stay unpaid, so turning the setting back on puts them on the next run.
                </p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Buyer</TableHead>
                      <TableHead>Stock</TableHead>
                      <TableHead>VIN</TableHead>
                      <TableHead>Sold to</TableHead>
                      <TableHead className="text-right">Commission</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {run.not_taken.map((n) => (
                      <TableRow key={`${n.vehicle_id}-${n.staff_id}`}>
                        <TableCell className="font-medium">{n.staff_id}</TableCell>
                        <TableCell>{n.stock_number || "—"}</TableCell>
                        <TableCell>
                          <Link to={`/vehicles/${n.vehicle_id}`} className="hover:underline">
                            {n.vin}
                          </Link>
                        </TableCell>
                        <TableCell>{n.sold_to || "—"}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">
                          {cents(n.amount)} <span className="text-xs">(paid as $0)</span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {run.sheets.length} pay sheet{run.sheets.length === 1 ? "" : "s"} · {run.line_count} lines · <b className="tabular-nums">{cents(run.total)}</b>
                  {noMethod > 0 && <b className="text-destructive"> · {noMethod} without a method</b>}
                  {otherMissing > 0 && <b className="text-destructive"> · {otherMissing} missing a number, date or account</b>}
                </span>
                <span className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={!run.sheets.length} onClick={() => printRun(run, accounts) || toast({ variant: "destructive", title: "The print window was blocked" })}>
                    Print / save all sheets
                  </Button>
                  <Button size="sm" variant="outline" disabled={!run.sheets.length} onClick={() => copyText("csv")}>
                    Export CSV
                  </Button>
                  <Button size="sm" variant="outline" disabled={!run.sheets.length} onClick={() => copyText("text")}>
                    Copy as text
                  </Button>
                  <Button
                    size="sm"
                    disabled={!run.sheets.length}
                    onClick={() => {
                      const missing = run.sheets.filter((s) => s.missing.length).map((s) => `${s.staff_id}: ${s.missing.join(", ")}`);
                      setProblems(missing);
                      if (missing.length) toast({ variant: "destructive", title: "The run can't close yet", description: `${missing.length} pay sheet${missing.length === 1 ? " is" : "s are"} missing payment details.` });
                      else setConfirmClose(true);
                    }}
                  >
                    Close the run
                  </Button>
                </span>
              </div>
              {problems.length > 0 && (
                <ul className="list-disc pl-5 text-xs text-destructive">
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">
                Closing the run stamps every car line above paid on {fmtDate(run.pay_date)}, takes the bonuses and chargebacks off the next run, and saves the run with each person's payment details. It refuses while any sheet is missing how they're paid, the date, or (check / ACH) the number
                and account. Export CSV and Copy as text put the run on the clipboard.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-semibold text-muted-foreground">
                Waiting — earned, gate not met · {run.waiting.length} sides · {cents(run.waiting_total)}
              </CardTitle>
              <Button size="sm" variant="ghost" onClick={() => setShowWaiting((v) => !v)}>
                {showWaiting ? "Hide" : "Show"}
              </Button>
            </CardHeader>
            {showWaiting && (() => {
              // biggest first; a find box searches every line, so a car past the first 250 can still be found
              const q = waitingFind.trim().toUpperCase();
              const found = q
                ? run.waiting.filter((w) => [w.stock_number, w.vin, w.staff_id].some((x) => String(x || "").toUpperCase().includes(q)))
                : run.waiting;
              const shown = waitingAll ? found : found.slice(0, WAITING_PAGE);
              return (
              <CardContent>
                <div className="mb-3 flex items-center gap-3">
                  <Input
                    className="max-w-xs"
                    placeholder="Find a stock #, VIN or person"
                    value={waitingFind}
                    onChange={(e) => setWaitingFind(e.target.value)}
                    autoComplete="off"
                    data-1p-ignore
                    data-lpignore="true"
                  />
                  {q && <span className="text-xs text-muted-foreground">{found.length} of {run.waiting.length} match</span>}
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Stock</TableHead>
                      <TableHead>VIN</TableHead>
                      <TableHead>Person</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Waiting on</TableHead>
                      <TableHead className="text-right">Commission</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((w, i) => (
                      <TableRow key={i}>
                        <TableCell className="font-medium">{w.stock_number || "—"}</TableCell>
                        <TableCell>
                          <Link to={`/vehicles/${w.vehicle_id}`} className="hover:underline">
                            {w.vin}
                          </Link>
                        </TableCell>
                        <TableCell>{w.staff_id}</TableCell>
                        <TableCell>{w.role}</TableCell>
                        <TableCell>
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">{w.why}</span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{cents(w.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {found.length > WAITING_PAGE && (
                  <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                    {waitingAll ? `Showing all ${found.length}.` : `Showing ${WAITING_PAGE} of ${found.length}.`}
                    <Button size="sm" variant="link" className="h-auto p-0 text-xs" onClick={() => setWaitingAll((v) => !v)}>
                      {waitingAll ? `Show the first ${WAITING_PAGE}` : `Show all ${found.length}`}
                    </Button>
                  </p>
                )}
              </CardContent>
              );
            })()}
          </Card>
        </>
      )}

      <PastRuns refreshKey={refreshKey} />

      <PayPacket onUploaded={() => load(true)} />

      <Dialog open={confirmClose} onOpenChange={setConfirmClose}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Close the {run ? LANE_LABEL[run.lane].toLowerCase() : ""} run?</DialogTitle>
            <DialogDescription>
              {run && `${run.sheets.length} pay sheets, ${cents(run.total)}. Every car line on them is stamped paid ${fmtDate(run.pay_date)} and drops off the next sheet. This can't be undone from the page.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmClose(false)}>
              Cancel
            </Button>
            <Button disabled={closing} onClick={close}>
              {closing ? "Closing…" : "Close the run"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default PayRun;
