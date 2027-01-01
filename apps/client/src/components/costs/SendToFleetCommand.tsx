import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SortHead, useSort } from "@/components/SortHead";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { paymentReviewApi, type PaidJob, type PaymentReview } from "@/lib/paymentReviewApi";

// Payment Review > Send to Fleet Command: jobs paid here that Fleet Command still shows as not paid

const PAGE = 100;
const cents = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const plural = (n: number) => `${n.toLocaleString()} job${n === 1 ? "" : "s"}`;
const SORT: Record<string, (j: PaidJob) => string | number | null> = {
  stock: (j) => j.stock_number || j.vin,
  job: (j) => j.job,
  vendor: (j) => j.vendor,
  amount: (j) => j.amount,
  check: (j) => j.check_number,
  paid: (j) => j.paid_date,
  sent: (j) => j.sent_at ?? null,
};

export function SendToFleetCommand({ fleet, reload }: { fleet: NonNullable<PaymentReview["fleet"]>; reload: () => Promise<unknown> }) {
  const { toast } = useToast();
  const [show, setShow] = useState<"ready" | "sent">("ready");
  const [q, setQ] = useState("");
  const [wanted, setPage] = useState(0);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const sent = show === "sent";

  const rows = useMemo(() => {
    const find = q.trim().toLowerCase();
    return fleet[show].filter((j) => !find || [j.stock_number, j.vin, j.vendor, j.job, j.check_number, j.amount.toFixed(2)].some((v) => v?.toLowerCase().includes(find)));
  }, [fleet, show, q]);
  const { sorted, sort, toggle } = useSort(rows, SORT);
  const page = Math.min(wanted, Math.max(0, Math.ceil(sorted.length / PAGE) - 1));
  const pageRows = sorted.slice(page * PAGE, (page + 1) * PAGE);
  const picked = sorted.filter((j) => ticked.has(j.id));
  const total = cents(picked.reduce((a, j) => a + Math.round(j.amount * 100), 0) / 100);
  const tick = (list: PaidJob[], on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      for (const j of list) if (on) next.add(j.id); else next.delete(j.id);
      return next;
    });
  const change = (set: () => void) => {
    set();
    setPage(0);
    setTicked(new Set());
    setSkipped([]);
  };
  const head = (k: string, label: string) => <SortHead k={k} label={label} sort={sort} onSort={toggle} />;

  async function send() {
    setAsking(false);
    setBusy("Sending…");
    setSkipped([]);
    try {
      const r = await paymentReviewApi.fleet(picked.map((j) => j.id), sent ? "undo" : "paid", (n) => setBusy(`${n.toLocaleString()} done…`));
      toast({ title: sent ? "Taken back in Fleet Command" : "Marked paid in Fleet Command", description: plural(r.count) });
      setSkipped(r.skipped);
      setTicked(new Set());
    } catch (e) {
      toast({ variant: "destructive", title: "Not finished", description: e instanceof Error ? e.message : undefined });
    }
    await reload();
    setBusy(null);
  }

  return (
    <>
      <p className="text-sm">
        Jobs that are paid here and that Fleet Command still shows as not paid. Sending them puts the check number and paid date on the same jobs in Fleet Command, so they leave its Payment Queue. Vendors are not emailed.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-9 w-64" aria-label="Find a job" placeholder="Stock #, VIN, vendor, check #…" value={q} onChange={(e) => change(() => setQ(e.target.value))} />
        <select aria-label="Show" className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" value={show} onChange={(e) => change(() => setShow(e.target.value as "ready" | "sent"))}>
          <option value="ready">Ready to send ({fleet.ready.length.toLocaleString()})</option>
          <option value="sent">Sent ({fleet.sent.length.toLocaleString()})</option>
        </select>
        {q && <Button size="sm" variant="ghost" onClick={() => change(() => setQ(""))}>Clear filter</Button>}
      </div>

      {(sorted.length > 0 || busy) && (
        <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-md border bg-background p-3 text-sm shadow-sm">
          {busy ? (
            <span role="status">{busy}</span>
          ) : picked.length === 0 ? (
            <>
              <span className="text-muted-foreground">Tick the jobs you want.</span>
              <Button size="sm" variant="outline" onClick={() => tick(sorted, true)}>Tick all {sorted.length.toLocaleString()} shown</Button>
            </>
          ) : (
            <>
              <span><b>{picked.length.toLocaleString()}</b> ticked · <b className="tabular-nums">{total}</b></span>
              <Button size="sm" variant={sent ? "outline" : "default"} onClick={() => setAsking(true)}>{sent ? "Take back" : "Mark paid in Fleet Command"}</Button>
              <Button size="sm" variant="ghost" onClick={() => setTicked(new Set())}>Clear ticks</Button>
            </>
          )}
        </div>
      )}
      {skipped.length > 0 && (
        <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
          <p className="font-medium">Fleet Command left some jobs as they were:</p>
          <ul className="list-disc pl-5">{skipped.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </div>
      )}

      <div className="rounded-md border [&_td]:px-2 [&_td]:py-1.5 [&_th]:h-10 [&_th]:px-2">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <input type="checkbox" aria-label="Tick every job on this page" disabled={!!busy || !pageRows.length} checked={pageRows.length > 0 && pageRows.every((j) => ticked.has(j.id))} onChange={(e) => tick(pageRows, e.target.checked)} />
              </TableHead>
              {head("stock", "Stock")}
              {head("job", "Job")}
              {head("vendor", "Vendor")}
              {head("amount", "Amount")}
              {head("check", "Check #")}
              {head("paid", "Paid date")}
              {sent && head("sent", "Sent")}
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageRows.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="py-6 text-center text-muted-foreground">{q ? "No job matches." : sent ? "Nothing sent yet." : "Nothing to send."}</TableCell>
              </TableRow>
            )}
            {pageRows.map((j) => (
              <TableRow key={j.id} data-state={ticked.has(j.id) ? "selected" : undefined}>
                <TableCell><input type="checkbox" disabled={!!busy} aria-label={`Tick ${j.stock_number || j.vin} ${j.job}`} checked={ticked.has(j.id)} onChange={(e) => tick([j], e.target.checked)} /></TableCell>
                <TableCell className="whitespace-nowrap">{j.vehicle_id ? <Link to={`/vehicles/${j.vehicle_id}`} className="underline" title={j.vin ?? undefined}>{j.stock_number || j.vin}</Link> : j.stock_number || j.vin}</TableCell>
                <TableCell>{j.job}</TableCell>
                <TableCell>{j.vendor || "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{cents(j.amount)}</TableCell>
                <TableCell>{j.check_number || "—"}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{j.paid_date}</TableCell>
                {sent && <TableCell>{j.sent_at && new Date(j.sent_at).toLocaleDateString()}<div className="text-xs text-muted-foreground">{j.sent_by}</div></TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {sorted.length > PAGE && (
        <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
          <span>{(page * PAGE + 1).toLocaleString()}–{Math.min((page + 1) * PAGE, sorted.length).toLocaleString()} of {sorted.length.toLocaleString()}</span>
          <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button variant="outline" size="sm" disabled={(page + 1) * PAGE >= sorted.length} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}

      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{sent ? `Take back ${plural(picked.length)}?` : `Mark ${plural(picked.length)} paid in Fleet Command?`}</DialogTitle>
            <DialogDescription>
              {sent
                ? `${total} goes back to not paid in Fleet Command's Payment Queue. Payments changed there since are left alone. Nothing changes in Stock Data.`
                : `${total}, with the check numbers and paid dates shown. Vendors are not emailed. You can take them back under Sent.`}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
            <Button onClick={() => void send()}>{sent ? "Take back" : "Mark paid"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
