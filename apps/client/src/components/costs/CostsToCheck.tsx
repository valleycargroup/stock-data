import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SortHead, useSort } from "@/components/SortHead";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useKept } from "@/lib/listMemory";
import { paymentReviewApi, type CostToCheck, type PaymentReview } from "@/lib/paymentReviewApi";

// Payment Review > Costs to check: Fleet Command costs that look counted twice, are $1 placeholders or have a wrong date

const PAGE = 100;
const WHY: Record<CostToCheck["why"], { short: string; todo: string }> = {
  double: { short: "May be counted twice", todo: "Same bill? Leave it out. Two trips? Keep it." },
  date: { short: "Date is in the future", todo: "Correct the date in Fleet Command" },
  placeholder: { short: "$1 or less", todo: "Leave it out, or enter the real price in Fleet Command" },
};
const ANSWER = { keep: "Kept", out: "Left out" } as const;
const cents = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const SORT: Record<string, (c: CostToCheck) => string | number | null> = {
  stock: (c) => c.stock_number || c.vin,
  date: (c) => c.date,
  kind: (c) => c.kind,
  vendor: (c) => c.vendor,
  amount: (c) => c.amount,
  why: (c) => WHY[c.why].short,
  answer: (c) => c.answer ?? null,
  by: (c) => c.by ?? null,
};

export function CostsToCheck({ costs, reload }: { costs: PaymentReview["costs"]; reload: () => Promise<unknown> }) {
  const { toast } = useToast();
  const [q, setQ] = useKept("review.costs.q", "");
  const [show, setShow] = useKept("review.costs.show", "");
  const [wanted, setPage] = useState(0);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const done = show === "answered";

  const rows = useMemo(() => {
    const find = q.trim().toLowerCase();
    return (done ? costs.answered : costs.open).filter(
      (c) => (done || !show || c.why === show) && (!find || [c.stock_number, c.vin, c.vendor, c.kind, c.amount.toFixed(2)].some((v) => v?.toLowerCase().includes(find))),
    );
  }, [costs, q, show, done]);
  const { sorted, sort, toggle } = useSort(rows, SORT);
  const page = Math.min(wanted, Math.max(0, Math.ceil(sorted.length / PAGE) - 1));
  const pageRows = sorted.slice(page * PAGE, (page + 1) * PAGE);
  const canTick = (c: CostToCheck) => done || c.why !== "date";
  const picked = sorted.filter((c) => canTick(c) && ticked.has(c.id));
  const ids = picked.map((c) => c.id);
  const onPage = pageRows.filter(canTick).map((c) => c.id);
  const tick = (list: string[], on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      for (const id of list) if (on) next.add(id); else next.delete(id);
      return next;
    });
  const change = (set: () => void) => {
    set();
    setPage(0);
    setTicked(new Set());
  };
  const head = (k: string, label: string) => <SortHead k={k} label={label} sort={sort} onSort={toggle} />;

  async function run(work: () => Promise<number>, said: string) {
    setBusy(true);
    try {
      const n = await work();
      toast({ title: said, description: `${n.toLocaleString()} cost${n === 1 ? "" : "s"}` });
      setTicked(new Set());
    } catch (e) {
      toast({ variant: "destructive", title: "Not saved", description: e instanceof Error ? e.message : undefined });
    }
    await reload();
    setBusy(false);
  }

  return (
    <>
      <p className="text-sm">
        Costs that came from Fleet Command and look wrong. Leaving one out takes it off the car&apos;s cost here. If its amount changes in Fleet Command, it comes back. You can undo any answer under Answered.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-9 w-64" aria-label="Find a cost" placeholder="Stock #, VIN, vendor, amount…" value={q} onChange={(e) => change(() => setQ(e.target.value))} />
        <select aria-label="Show" className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" value={show} onChange={(e) => change(() => setShow(e.target.value))}>
          <option value="">Everything to check ({costs.open.length})</option>
          {(Object.keys(WHY) as CostToCheck["why"][]).map((w) => (
            <option key={w} value={w}>{WHY[w].short} ({costs.open.filter((c) => c.why === w).length})</option>
          ))}
          <option value="answered">Answered ({costs.answered.length})</option>
        </select>
        {(q || show) && <Button size="sm" variant="ghost" onClick={() => change(() => { setQ(""); setShow(""); })}>Clear filters</Button>}
      </div>

      {sorted.length > 0 && (
        <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-md border bg-background p-3 text-sm shadow-sm">
          {busy ? (
            <span role="status">Saving…</span>
          ) : ids.length === 0 ? (
            <>
              <span className="text-muted-foreground">Tick the costs you want.</span>
              {show === "placeholder" && <Button size="sm" variant="outline" onClick={() => tick(sorted.map((c) => c.id), true)}>Tick all {sorted.length.toLocaleString()} shown</Button>}
            </>
          ) : (
            <>
              <span><b>{ids.length.toLocaleString()}</b> ticked · <b className="tabular-nums">{cents(picked.reduce((a, c) => a + Math.round(c.amount * 100), 0) / 100)}</b></span>
              {done ? (
                <Button size="sm" variant="outline" onClick={() => void run(() => paymentReviewApi.undoCosts(ids), "Undone")}>Undo</Button>
              ) : (
                <>
                  <Button size="sm" onClick={() => void run(() => paymentReviewApi.answerCosts(ids, "out"), "Left out of the car's cost")}>Leave out</Button>
                  <Button size="sm" variant="outline" onClick={() => void run(() => paymentReviewApi.answerCosts(ids, "keep"), "Kept as its own cost")}>Keep, it&apos;s right</Button>
                </>
              )}
              <Button size="sm" variant="ghost" onClick={() => setTicked(new Set())}>Clear ticks</Button>
            </>
          )}
        </div>
      )}

      <div className="rounded-md border [&_td]:px-2 [&_td]:py-1.5 [&_th]:h-10 [&_th]:px-2">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <input type="checkbox" aria-label="Tick every cost on this page" disabled={busy || !onPage.length} checked={onPage.length > 0 && onPage.every((id) => ticked.has(id))} onChange={(e) => tick(onPage, e.target.checked)} />
              </TableHead>
              {head("stock", "Stock")}
              {head("date", "Date")}
              {head("kind", "Cost")}
              {head("vendor", "Vendor")}
              {head("amount", "Amount")}
              {head("why", "Why it is here")}
              {done ? <>{head("answer", "Answer")}{head("by", "By")}</> : <TableHead>Looks the same as</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageRows.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="py-6 text-center text-muted-foreground">{q || show ? "No cost matches." : "Nothing to check."}</TableCell>
              </TableRow>
            )}
            {pageRows.map((c) => (
              <TableRow key={c.id} data-state={ticked.has(c.id) ? "selected" : undefined}>
                <TableCell>
                  <input type="checkbox" disabled={busy || !canTick(c)} aria-label={`Tick ${c.stock_number || c.vin} ${c.kind}`} checked={ticked.has(c.id)} onChange={(e) => tick([c.id], e.target.checked)} />
                </TableCell>
                <TableCell className="whitespace-nowrap"><Link to={`/vehicles/${c.vehicle_id}`} className="underline" title={c.vin ?? undefined}>{c.stock_number || c.vin}</Link></TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{c.date || "—"}</TableCell>
                <TableCell>{c.kind}</TableCell>
                <TableCell>{c.vendor || "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{cents(c.amount)}</TableCell>
                <TableCell>
                  <div>{WHY[c.why].short}</div>
                  {!done && <div className="text-xs text-muted-foreground">{WHY[c.why].todo}</div>}
                </TableCell>
                {done ? (
                  <>
                    <TableCell>{c.answer && ANSWER[c.answer]}</TableCell>
                    <TableCell>{c.by || "—"}{c.at && <div className="text-xs text-muted-foreground">{new Date(c.at).toLocaleDateString()}</div>}</TableCell>
                  </>
                ) : (
                  <TableCell>{c.other || "—"}</TableCell>
                )}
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
    </>
  );
}
