import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { payrollRunsApi, cents, fmtDate, LANE_LABEL, METHOD_LABEL, type PastRun, type PastRunSummary, type PayMethod } from "@/lib/payrollRunsApi";
import { pastRunText } from "./payrollText";

const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

// Runs already paid (Darren, 9 Sept: "build it"). A live run only shows what is still owed, so
// once a cycle is paid it empties; this is how you look back at what went out. Read-only.
const PastRuns = ({ refreshKey }: { refreshKey: number }) => {
  const { toast } = useToast();
  const [limit, setLimit] = useState(24);
  const [list, setList] = useState<PastRunSummary[] | null>(null);
  const [date, setDate] = useState<string>("");
  const [run, setRun] = useState<PastRun | null>(null);
  const [loadingRun, setLoadingRun] = useState(false);

  useEffect(() => {
    setList(null);
    payrollRunsApi
      .pastRuns(limit)
      .then(setList)
      .catch((e) => toast({ variant: "destructive", title: "Runs already paid not loaded", description: e instanceof Error ? e.message : undefined }));
  }, [limit, refreshKey, toast]);

  useEffect(() => {
    if (!date) {
      setRun(null);
      return;
    }
    setLoadingRun(true);
    payrollRunsApi
      .pastRun(date)
      .then(setRun)
      .catch((e) => toast({ variant: "destructive", title: "Run not loaded", description: e instanceof Error ? e.message : undefined }))
      .finally(() => setLoadingRun(false));
  }, [date, refreshKey, toast]);

  async function copy() {
    if (!run) return;
    try {
      await navigator.clipboard.writeText(pastRunText(run));
      toast({ title: "Copied", description: `The ${fmtDate(run.date)} run is on the clipboard as text.` });
    } catch {
      toast({ variant: "destructive", title: "Could not copy to the clipboard" });
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-sm font-semibold text-muted-foreground">Runs already paid</CardTitle>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select aria-label="Look back at a run already paid" className={selectClass} value={date} onChange={(e) => setDate(e.target.value)}>
            <option value="">Look back at a run already paid…</option>
            {(list ?? []).map((r) => (
              <option key={r.date} value={r.date}>
                {fmtDate(r.date)} · {r.lines} lines · {cents(r.total)}
                {r.closed_runs.length ? " · closed here" : ""}
              </option>
            ))}
          </select>
          <select aria-label="How far back" className={selectClass} value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
            <option value={24}>Last 24 paid dates</option>
            <option value={60}>Last 60</option>
            <option value={500}>All</option>
          </select>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!date && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Paid</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Paid out</TableHead>
                <TableHead>Closed in Stock Data</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!list && (
                <TableRow>
                  <TableCell colSpan={4}>
                    <Skeleton className="h-4 w-full" />
                  </TableCell>
                </TableRow>
              )}
              {list?.map((r) => (
                <TableRow key={r.date} className="cursor-pointer hover:bg-muted/50" onClick={() => setDate(r.date)}>
                  <TableCell className="font-medium text-primary">{fmtDate(r.date)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.lines}</TableCell>
                  <TableCell className={`text-right tabular-nums ${r.total < 0 ? "text-destructive" : ""}`}>{cents(r.total)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {r.closed_runs.map((c) => `${LANE_LABEL[c.lane]} ${cents(c.total)} by ${c.closed_by ?? "—"}`).join("; ") || "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {date && loadingRun && <Skeleton className="h-32 w-full" />}
        {date && run && !loadingRun && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                Paid {fmtDate(run.date)} · {run.sheets.length} pay sheets · {run.lines} lines · <b>{cents(run.total)}</b> — read-only, this one has been out the door
              </span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={copy}>
                  Copy this run as text
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDate("")}>
                  Back to the list
                </Button>
              </span>
            </div>
            {run.sheets.map((p) => (
              <div key={p.staff_id} className="rounded-md border">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-3 py-2">
                  <b>{p.staff_id}</b>
                  <span className="text-xs text-muted-foreground">
                    {p.lines.length} lines · {cents(p.total)}
                    {p.payment && ` · ${METHOD_LABEL[p.payment.method as PayMethod] ?? p.payment.method}${p.payment.reference ? ` ${p.payment.reference}` : ""}${p.payment.paid_date ? ` · ${fmtDate(p.payment.paid_date)}` : ""}${p.payment.account ? ` · ${p.payment.account}` : ""}`}
                  </span>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Stock</TableHead>
                      <TableHead>VIN</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Sold to / bought from</TableHead>
                      <TableHead>Delivered</TableHead>
                      <TableHead>Collected</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {p.lines.map((l, i) => (
                      <TableRow key={i}>
                        <TableCell className="font-medium">{l.stock_number || "—"}</TableCell>
                        <TableCell>{l.vehicle_id ? <Link to={`/vehicles/${l.vehicle_id}`} className="hover:underline">{l.vin}</Link> : l.vin || "—"}</TableCell>
                        <TableCell>{l.role}</TableCell>
                        <TableCell>{l.kind === "commission" ? l.sold_to || "—" : l.reason}</TableCell>
                        <TableCell className="tabular-nums">{fmtDate(l.delivered_at)}</TableCell>
                        <TableCell className="tabular-nums">{fmtDate(l.dealer_paid_at)}</TableCell>
                        <TableCell className={`text-right tabular-nums ${l.amount < 0 ? "text-destructive" : ""}`}>{cents(l.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">
              {run.closed_here
                ? "Car lines come from the commission paid dates; bonuses, chargebacks and payment details come from the run closed in Stock Data."
                : "Rebuilt from the commission paid dates, which are the only record a run happened before Stock Data could close one. Bonuses and chargebacks paid outside Stock Data are not in the book, so if a cheque was bigger than this, that is the difference. Spreadsheet adjustment rows (DUMMY) are not loaded into the book, so they are not shown."}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default PastRuns;
