import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCheck, CircleDollarSign, History, Search, Send } from "lucide-react";
import { CostsToCheck } from "@/components/costs/CostsToCheck";
import { SendToFleetCommand } from "@/components/costs/SendToFleetCommand";
import { PageTabs } from "@/components/PageTabs";
import { useKept } from "@/lib/listMemory";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { SortHead, useSort } from "@/components/SortHead";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";
import { NeedsReason } from "@/lib/costReportsApi";
import { paymentReviewApi, type DoneJob, type PaymentFields, type PaymentReview as Data, type ReviewJob, type ReviewLine } from "@/lib/paymentReviewApi";

// Payment Review: recon jobs Fleet Command still shows as not paid, beside the car's recon lines here.
// Clear matches are confirmed in bulk; Needs a look is answered one by one or several at a time; Done can be undone.

const PAGE = 100;
const MAX = 500;
const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const cents = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const total = (rows: { amount: number }[]) => rows.reduce((a, r) => a + Math.round(r.amount * 100), 0) / 100;
const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const lineWords = (l: ReviewLine) => [l.vendor, l.what].filter(Boolean).join(" · ") || "Recon line";
const paidWords = (l: ReviewLine) => (l.paid_date ? `Paid ${l.paid_date}${l.check_number ? `, check ${l.check_number}` : ""}` : l.check_number ? `Check ${l.check_number}, no paid date` : "Not paid");

const WHY: Record<NonNullable<ReviewJob["why"]>, { short: string; todo: string; long: string }> = {
  nodate: { short: "Check number, no paid date", todo: "Tick it and pick the date it was paid", long: "The line already has a check number. If that check went out, only the paid date is missing." },
  unpaid: { short: "Line is not paid", todo: "Tick it and type the check and date, or still to pay", long: "The car has a line with this amount, with no check number and no paid date." },
  near: { short: "Same vendor, different amount", todo: "If this line covers the job, tick it and click Right line", long: "This vendor has a line on the car, for a different amount. One bill often covers several jobs, or has something added." },
  vendor: { short: "Same amount, different vendor", todo: "Probably a different bill. Click Answer and pick the right line", long: "The only line with this amount is from another vendor." },
  amount: { short: "No line with this amount", todo: "Click Answer and pick the right line", long: "The car has recon lines, but none with this amount." },
  shared: { short: "More jobs than paid lines", todo: "Click Answer and pick the right line", long: "Several jobs on this car have this amount, and there are not enough paid lines for all of them." },
  nocar: { short: "Car not in Stock Data", todo: "Add the car, or click Answer", long: "Add the car first, or say there is nothing to pay." },
  sent: { short: "Sent for a look", todo: "Click Answer and check the line", long: "This one was sent here to be checked by a person." },
};
const ANSWER = { line: "Matched to a line", added: "Added to the car", nothing: "Nothing to pay" } as const;

type Tab = "clear" | "look" | "costs" | "done" | "fleet";
const jobSort = {
  stock: (j: ReviewJob | DoneJob) => j.stock_number || j.vin,
  date: (j: ReviewJob | DoneJob) => j.date,
  job: (j: ReviewJob | DoneJob) => j.job,
  vendor: (j: ReviewJob | DoneJob) => j.vendor,
  amount: (j: ReviewJob | DoneJob) => j.amount,
};
const OPEN_SORT = { ...jobSort, paid: (j: ReviewJob) => j.match?.paid_date ?? null, why: (j: ReviewJob) => (j.why ? WHY[j.why].short : null) } as Record<string, (j: ReviewJob) => string | number | null>;
const DONE_SORT = { ...jobSort, answer: (j: DoneJob) => ANSWER[j.answer], by: (j: DoneJob) => j.by, at: (j: DoneJob) => j.at } as Record<string, (j: DoneJob) => string | number | null>;
const NONE: never[] = [];

export default function PaymentReview() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canFix = can(user, "payment_review.fix");
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const tab: Tab = asked === "done" || asked === "costs" || (asked === "fleet" && canFix) ? asked : asked === "look" || !canFix ? "look" : "clear";

  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useKept("review.q", "");
  const [vendor, setVendor] = useKept("review.vendor", "");
  const [kind, setKind] = useKept("review.kind", "");
  const [wanted, setPage] = useKept("review.page", 0);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<ReviewJob | null>(null);
  const [check, setCheck] = useState("");
  const [date, setDate] = useState(today);

  const load = useCallback(() => {
    setError(null);
    return paymentReviewApi.load().then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to load the list"));
  }, []);
  useEffect(() => void load(), [load]);
  const listKey = [tab, q, vendor, kind].join("|");
  const lastKey = useRef(listKey);
  useEffect(() => {
    if (lastKey.current === listKey) return;
    lastKey.current = listKey;
    setPage(0);
  }, [listKey, setPage]);

  const go = (t: Tab) => {
    setParams({ tab: t });
    setTicked(new Set());
    setVendor("");
    setKind("");
  };

  const jobs: ReviewJob[] = (tab === "clear" ? data?.clear : data?.review) ?? NONE;
  const rows: (ReviewJob | DoneJob)[] = tab === "done" ? (data?.done ?? NONE) : jobs;
  const vendors = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of rows) if (r.vendor) n.set(r.vendor, (n.get(r.vendor) ?? 0) + 1);
    return [...n].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows]);
  const passes = useCallback(
    (r: ReviewJob | DoneJob) => {
      const find = q.trim().toLowerCase();
      if (vendor && r.vendor !== vendor) return false;
      if (find && ![r.stock_number, r.vin, r.vendor, r.job, r.amount.toFixed(2)].some((v) => v?.toLowerCase().includes(find))) return false;
      if (!kind) return true;
      if ("answer" in r) return r.answer === kind;
      return tab === "clear" ? r.sameVendor === (kind === "same") : r.why === kind;
    },
    [q, vendor, kind, tab],
  );
  const openShown = useMemo(() => jobs.filter(passes), [jobs, passes]);
  const doneShown = useMemo(() => (data?.done ?? NONE).filter(passes), [data, passes]);
  const openList = useSort(openShown, OPEN_SORT);
  const doneList = useSort(doneShown, DONE_SORT);
  const shown: (ReviewJob | DoneJob)[] = tab === "done" ? doneList.sorted : openList.sorted;
  // after a save the list is shorter: stay on a page that exists
  const page = Math.min(wanted, Math.max(0, Math.ceil(shown.length / PAGE) - 1));
  const pageRows = shown.slice(page * PAGE, (page + 1) * PAGE);
  const list = tab === "done" ? doneList : openList;
  const head = (k: string, label: string) => <SortHead k={k} label={label} sort={list.sort} onSort={list.toggle} />;

  const tickedRows = shown.filter((r) => ticked.has(r.id));
  const tickedIds = tickedRows.map((r) => r.id);
  const tick = (ids: string[], on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      for (const id of ids) if (on) next.add(id); else next.delete(id);
      return next;
    });
  const noLine = tab === "look" ? (tickedRows as ReviewJob[]).filter((r) => !r.match || r.why === "vendor" || (r.why === "sent" && !r.sameVendor)).length : 0;
  const paidLines = tab === "look" ? (tickedRows as ReviewJob[]).filter((r) => r.match?.paid_date).length : 0;
  const ownChecks = tab === "look" ? (tickedRows as ReviewJob[]).filter((r) => r.match?.check_number && !r.match.paid_date).length : 0;
  const undoable = (r: ReviewJob | DoneJob) => !("answer" in r) || !r.clear || canFix;

  async function run(work: (onPart: (n: number) => void) => Promise<number>, said: string): Promise<boolean> {
    setBusy("Saving…");
    let ok = false;
    try {
      const n = await work((done) => setBusy(`${done.toLocaleString()} saved…`));
      toast({ title: said, description: plural(n, "job") });
      setTicked(new Set());
      setCheck("");
      ok = true;
    } catch (e) {
      toast({ variant: "destructive", title: "Not saved", description: e instanceof NeedsReason ? `${e.message} Open each one on its own to do that.` : e instanceof Error ? e.message : undefined });
    }
    await load();
    setBusy(null);
    return ok;
  }

  const tabs = [
    ...(canFix ? [{ key: "clear" as Tab, label: "Clear matches", icon: CheckCheck, count: data?.clear.length }] : []),
    { key: "look" as Tab, label: "Needs a look", icon: Search, count: data?.review.length },
    { key: "costs" as Tab, label: "Costs to check", icon: CircleDollarSign, count: data?.costs.open.length },
    { key: "done" as Tab, label: "Done", icon: History, count: data?.done.length },
    ...(canFix ? [{ key: "fleet" as Tab, label: "Send to Fleet Command", icon: Send, count: data?.fleet?.ready.length }] : []),
  ];
  const kinds: [string, string][] =
    tab === "clear"
      ? [["same", "Same vendor name"], ["other", "Different vendor name"]]
      : tab === "look"
        ? Object.entries(WHY).map(([k, w]) => [k, w.short])
        : Object.entries(ANSWER);
  const allOnPage = pageRows.filter(undoable).map((r) => r.id);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Payment Review</h1>
        <p className="text-sm text-muted-foreground">
          Recon jobs that Fleet Command still shows as not paid, and Fleet Command costs that look wrong. {canFix ? "Only Send to Fleet Command changes anything there." : "Nothing on this page changes Fleet Command."}
        </p>
      </div>

      <PageTabs tabs={tabs} open={tab} onOpen={go} />

      {tab === "costs" && (error ? <p className="text-sm text-destructive">{error}</p> : data ? <CostsToCheck costs={data.costs} reload={load} /> : <Skeleton className="h-64 w-full" />)}
      {tab === "fleet" && (error ? <p className="text-sm text-destructive">{error}</p> : data?.fleet ? <SendToFleetCommand fleet={data.fleet} reload={load} /> : <Skeleton className="h-64 w-full" />)}
      {tab !== "costs" && tab !== "fleet" && (
        <>

      <p className="text-sm">
        {tab === "clear" && "The car already has a paid line for the same amount, or one paid line that several jobs add up to. Confirm them together, or send any you are not sure about to Needs a look."}
        {tab === "look" && "Fleet Command says these recon jobs are not paid, and Stock Data could not tell for sure. Tell it what happened to each one, a few at a time. Each one you answer moves to Done."}
        {tab === "done" && "Every answer, newest first. Undo puts the job back on its list."}
        {tab === "look" && !!data?.clearWaiting && ` Another ${data.clearWaiting.toLocaleString()} already look paid and are not listed here, so you don't need to check them.`}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-9 w-64" aria-label="Find a job" placeholder="Stock #, VIN, vendor, job, amount…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Vendor" className={`${selectClass} max-w-56`} value={vendor} onChange={(e) => setVendor(e.target.value)}>
          <option value="">Every vendor</option>
          {vendors.map(([v, n]) => (
            <option key={v} value={v}>{v} ({n})</option>
          ))}
        </select>
        <select aria-label="Show" className={selectClass} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">{tab === "clear" ? "Any vendor name" : tab === "look" ? "Every reason" : "Every answer"}</option>
          {kinds.map(([k, l]) => (
            <option key={k} value={k}>{l}</option>
          ))}
        </select>
        {(q || vendor || kind) && (
          <Button size="sm" variant="ghost" onClick={() => { setQ(""); setVendor(""); setKind(""); }}>
            Clear filters
          </Button>
        )}
      </div>

      {data && shown.length > 0 && (
        <form
          className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-md border bg-background p-3 text-sm shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (tab === "look" && date && tickedIds.length) void run(() => paymentReviewApi.settle(tickedIds, { paid_date: date, ...(check.trim() ? { check_number: check.trim() } : {}) }), "Saved as paid");
          }}
        >
          {busy ? (
            <span role="status">{busy}</span>
          ) : tickedIds.length === 0 ? (
            <>
              <span className="text-muted-foreground">Tick the jobs you want{tab === "look" ? ", or open one with Answer" : ""}.</span>
              {tab === "clear" && (
                <Button type="button" size="sm" variant="outline" onClick={() => tick(shown.map((r) => r.id), true)}>
                  Tick all {shown.length.toLocaleString()} shown
                </Button>
              )}
            </>
          ) : (
            <>
              <span>
                <b>{tickedIds.length.toLocaleString()}</b> ticked · <b className="tabular-nums">{cents(total(tickedRows))}</b>
              </span>
              {tab === "clear" && (
                <>
                  <Button type="button" size="sm" onClick={() => void run((p) => paymentReviewApi.confirm(tickedIds, p), "Confirmed as already paid")}>
                    Confirm already paid
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => void run((p) => paymentReviewApi.send(tickedIds, p), "Sent to Needs a look")}>
                    Send to Needs a look
                  </Button>
                </>
              )}
              {tab === "look" &&
                (noLine > 0 ? (
                  <span className="text-destructive">{noLine} of these {noLine === 1 ? "needs" : "need"} a line picked by hand. Use Answer on {noLine === 1 ? "it" : "each one"}.</span>
                ) : tickedIds.length > MAX ? (
                  <span className="text-destructive">At most {MAX} at once.</span>
                ) : paidLines > 0 ? (
                  paidLines < tickedIds.length ? (
                    <span className="text-destructive">{paidLines} of these {paidLines === 1 ? "is a line" : "are lines"} already paid. Tick the paid ones and the unpaid ones separately.</span>
                  ) : (
                    <Button type="button" size="sm" onClick={() => void run(() => paymentReviewApi.settle(tickedIds, {}), "Matched, already paid")}>
                      Right line, already paid
                    </Button>
                  )
                ) : (
                  <>
                    <label className="flex items-center gap-1">
                      Check #
                      <Input className="h-8 w-28" value={check} onChange={(e) => setCheck(e.target.value)} placeholder="or ACH" autoComplete="off" />
                    </label>
                    <label className="flex items-center gap-1">
                      Paid date
                      <Input type="date" className="h-8 w-40" value={date} onChange={(e) => setDate(e.target.value)} />
                    </label>
                    <Button type="submit" size="sm" disabled={!date}>Save as paid</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => void run(() => paymentReviewApi.settle(tickedIds, {}), "Matched, still to pay")}>
                      Right line, still to pay
                    </Button>
                    {ownChecks > 0 && <span className="w-full text-xs text-muted-foreground">{ownChecks === tickedIds.length ? "These lines" : `${ownChecks} of these`} already have a check number. Leave Check # empty to keep it and only add the date.</span>}
                  </>
                ))}
              {tab === "done" && (
                <Button type="button" size="sm" variant="outline" onClick={() => void run((p) => paymentReviewApi.undo(tickedIds, p), "Undone")}>
                  Undo
                </Button>
              )}
              <Button type="button" size="sm" variant="ghost" onClick={() => setTicked(new Set())}>Clear ticks</Button>
            </>
          )}
        </form>
      )}

      {error && (
        <p className="text-sm text-destructive">
          {error}{" "}
          <button type="button" className="underline" onClick={() => void load()}>Try again</button>
        </p>
      )}
      {!data && !error && <Skeleton className="h-64 w-full" />}
      {data && (
        <>
          <p className="text-sm text-muted-foreground">
            <b className="text-foreground">{plural(shown.length, "job")}</b>, <b className="text-foreground">{cents(total(shown))}</b>
            {data.updatedAt && <> · from Fleet Command {new Date(data.updatedAt).toLocaleString()}</>}
          </p>
          <div className="rounded-md border [&_td]:px-2 [&_td]:py-1.5 [&_th]:h-10 [&_th]:px-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">
                    <input type="checkbox" aria-label="Tick every job on this page" checked={allOnPage.length > 0 && allOnPage.every((id) => ticked.has(id))} onChange={(e) => tick(allOnPage, e.target.checked)} />
                  </TableHead>
                  {head("stock", "Stock")}
                  {head("date", "Approved")}
                  {head("job", "Job")}
                  {head("vendor", "Vendor")}
                  {head("amount", "Amount")}
                  {tab === "done" ? (
                    <>
                      {head("answer", "Answer")}
                      {head("by", "By")}
                      {head("at", "When")}
                    </>
                  ) : (
                    <>
                      {head("paid", tab === "clear" ? "Paid line in Stock Data" : "Matching line in Stock Data")}
                      {tab === "look" && head("why", "What is missing")}
                      {tab === "look" && <TableHead />}
                    </>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={9} className="py-6 text-center text-muted-foreground">
                      {rows.length ? "No job matches." : !data.updatedAt ? "Nothing yet. The list fills the next time Fleet Command is read." : tab === "done" ? "Nothing answered yet." : "Nothing waiting. All done."}
                    </TableCell>
                  </TableRow>
                )}
                {pageRows.map((r) => (
                  <TableRow key={r.id} data-state={ticked.has(r.id) ? "selected" : undefined}>
                    <TableCell>
                      <input type="checkbox" disabled={!undoable(r)} aria-label={`Tick ${r.stock_number || r.vin} ${r.job}`} checked={ticked.has(r.id)} onChange={(e) => tick([r.id], e.target.checked)} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {r.vehicle_id ? (
                        <Link to={`/vehicles/${r.vehicle_id}`} className="underline" title={r.vin ?? undefined}>{r.stock_number || r.vin}</Link>
                      ) : (
                        r.stock_number || r.vin
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{r.date || "—"}</TableCell>
                    <TableCell>{r.job}</TableCell>
                    <TableCell>{r.vendor || "—"}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{cents(r.amount)}</TableCell>
                    {"answer" in r ? (
                      <>
                        <TableCell>
                          <div>{r.clear ? "Already paid" : ANSWER[r.answer]}</div>
                          <div className="text-xs text-muted-foreground">
                            {r.line_gone ? "Its line is no longer on the car as it was. Undo it to look again." : r.answer === "nothing" ? r.note : r.line_paid ? `Paid ${r.line_paid}${r.line_check ? `, check ${r.line_check}` : ""}` : "Still to pay"}
                          </div>
                        </TableCell>
                        <TableCell>{r.by || "—"}</TableCell>
                        <TableCell className="whitespace-nowrap">{new Date(r.at).toLocaleDateString()}</TableCell>
                      </>
                    ) : (
                      <>
                        <TableCell>
                          {r.match ? (
                            <>
                              <div>
                                {lineWords(r.match)}
                                {Math.round(r.match.amount * 100) !== Math.round(r.amount * 100) && r.together === 1 && <b className="ml-2 tabular-nums">{cents(r.match.amount)}</b>}
                                {!r.sameVendor && <span className="ml-2 whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">Different vendor name</span>}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {paidWords(r.match)}
                                {r.together > 1 && <> · one {cents(r.match.amount)} line for {r.together} jobs</>}
                              </div>
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        {tab === "look" && r.why && (
                          <TableCell>
                            <div>{WHY[r.why].short}</div>
                            <div className="text-xs text-muted-foreground">{WHY[r.why].todo}</div>
                          </TableCell>
                        )}
                        {tab === "look" && (
                          <TableCell className="text-right">
                            <Button size="sm" variant="outline" className="h-8" onClick={() => setOpen(r)}>Answer</Button>
                          </TableCell>
                        )}
                      </>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {shown.length > PAGE && (
            <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
              <span>{(page * PAGE + 1).toLocaleString()}–{Math.min((page + 1) * PAGE, shown.length).toLocaleString()} of {shown.length.toLocaleString()}</span>
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
              <Button variant="outline" size="sm" disabled={(page + 1) * PAGE >= shown.length} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          )}
        </>
      )}

        </>
      )}

      {open && (
        <AnswerBox
          key={open.id}
          job={open}
          canAdd={can(user, "vehicles.cost_lines")}
          onClose={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            toast({ title: "Saved", description: `${open.stock_number || open.vin} · ${open.job}` });
            void load();
          }}
        />
      )}
    </div>
  );
}

function AnswerBox({ job, canAdd, onClose, onSaved }: { job: ReviewJob; canAdd: boolean; onClose: () => void; onSaved: () => void }) {
  const [pick, setPick] = useState(job.match?.id ?? "");
  const [check, setCheck] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [needs, setNeeds] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const line = job.lines.find((l) => l.id === pick);
  const pays = pick === "add" || (!!line && !line.paid_date);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const pay: PaymentFields = pays ? { ...(check.trim() ? { check_number: check.trim() } : {}), ...(date ? { paid_date: date } : {}) } : {};
    try {
      await paymentReviewApi.answer({ id: job.id, choice: line ? "line" : (pick as "add" | "nothing"), lineId: line?.id, note: note.trim() || undefined, ...pay, reason: reason.trim() || undefined });
      onSaved();
    } catch (x) {
      if (x instanceof NeedsReason) setNeeds(x.message);
      else setError(x instanceof Error ? x.message : "Could not save.");
      setBusy(false);
    }
  }
  const option = (value: string, title: ReactNode, under: ReactNode) => (
    <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-md border p-2.5 text-sm ${pick === value ? "border-primary bg-muted/50" : ""}`}>
      <input type="radio" name="pick" className="mt-1" checked={pick === value} onChange={() => { setPick(value); setNeeds(null); }} />
      <span className="min-w-0 flex-1">
        <span className="block">{title}</span>
        <span className="block text-xs text-muted-foreground">{under}</span>
      </span>
    </label>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{job.stock_number || job.vin} · {job.job} · {cents(job.amount)}</DialogTitle>
          <DialogDescription>
            {job.vendor || "No vendor"}
            {job.date ? `, approved ${job.date}` : ""}. {job.why && WHY[job.why].long}
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-3" onSubmit={save}>
          <p className="text-sm font-medium">Which line on the car is this job?</p>
          <div className="flex flex-col gap-2">
            {job.lines.map((l) =>
              option(l.id, <span className="flex justify-between gap-3"><span>{lineWords(l)}</span><span className="tabular-nums">{cents(l.amount)}</span></span>, [l.date, paidWords(l), l.sameVendor && "same vendor", l.taken && "already matched to another job"].filter(Boolean).join(" · ")),
            )}
            {job.vehicle_id && canAdd && option("add", "None of these: add it to the car", `Adds a new ${cents(job.amount)} recon line, so the car's cost goes up.`)}
            {option("nothing", "Nothing to pay", "A duplicate, cancelled, or not ours.")}
          </div>
          {pays && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-1">Check # <Input className="h-8 w-32" value={check} onChange={(e) => setCheck(e.target.value)} placeholder="or ACH" autoComplete="off" /></label>
              <label className="flex items-center gap-1">Paid date <Input type="date" className="h-8 w-40" value={date} onChange={(e) => setDate(e.target.value)} /></label>
              <span className="w-full text-xs text-muted-foreground">{line?.check_number ? `This line already has check ${line.check_number}. Leave Check # empty to keep it, and pick the date it was paid.` : "Not paid yet? Leave both empty. It stays to pay on Recon > Sheet view."}</span>
            </div>
          )}
          {line?.paid_date && <p className="text-sm text-muted-foreground">This line is already paid, so there is nothing to type.</p>}
          {pick === "nothing" && <Input aria-label="Why" placeholder="Why? For example: duplicate of the May detail" value={note} onChange={(e) => setNote(e.target.value)} />}
          {needs && (
            <label className="flex flex-col gap-1 text-sm">
              {needs}
              <Input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
            </label>
          )}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || !pick || (pick === "nothing" && note.trim().length < 3) || (pays && !!check.trim() && !date) || (!!needs && reason.trim().length < 3)}>Save</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
