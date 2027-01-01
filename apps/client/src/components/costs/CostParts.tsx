import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { CostLine, CostLinePage, Group, LineFilters, Market, PayRuns } from "@/lib/costReportsApi";
import { activeMarkets, marketWord, useBookConfig } from "@/lib/bookConfig";

// Pieces shared by the Recon and Transport tabs (Darren's part4d_recon.js / part4e_trans.js).

export const money = (n: number | null | undefined) => {
  if (n === null || n === undefined) return "—";
  const r = Math.round(n);
  return `${r < 0 ? "-" : ""}$${Math.abs(r).toLocaleString()}`;
};
export const count = (n: number) => Math.round(n).toLocaleString();

// the markets come from Settings > Book setup; the value sent is the market's name in lower case
export function MarketPicker({ value, onChange }: { value: Market; onChange: (m: Market) => void }) {
  const book = useBookConfig();
  const MARKETS: { value: Market; label: string }[] = [
    { value: "", label: "All markets" },
    ...activeMarkets(book).map((m) => ({ value: m.name.toLowerCase(), label: marketWord(m) })),
    { value: "other", label: "Other" },
  ];
  return (
    <div className="inline-flex rounded-md border border-input p-0.5" role="group" aria-label="Market">
      {MARKETS.map((m) => (
        <button
          key={m.value || "all"}
          type="button"
          onClick={() => onChange(m.value)}
          className={`rounded px-3 py-1 text-sm ${value === m.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

// a section that opens and closes, like Darren's folds
export function Fold({ title, hint, defaultOpen, children }: { title: string; hint?: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <Card>
      <CardHeader className="p-0">
        <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-6 py-4 text-left">
          {open ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
          <CardTitle className="text-sm font-semibold text-muted-foreground">{title}</CardTitle>
          {hint && <span className="ml-auto text-xs text-muted-foreground">{hint}</span>}
        </button>
      </CardHeader>
      {open && <CardContent>{children}</CardContent>}
    </Card>
  );
}

export function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full rounded bg-muted">
      <div className="h-2 rounded bg-primary/70" style={{ width: `${pct}%` }} />
    </div>
  );
}

const num = "text-right tabular-nums";

// Darren's reconGroup / grp: label, lines, bar, spent, average. Clicking a row shows its lines.
// showPaid adds Paid / Not paid columns (the Recon page's Vendors card).
export function GroupTable({
  label,
  countLabel,
  groups,
  total,
  onPick,
  showPaid = false,
}: {
  label: string;
  countLabel: string;
  groups: Group[];
  total: number;
  onPick: (key: string) => void;
  showPaid?: boolean;
}) {
  const max = groups.length ? groups[0].amount : 0;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{label}</TableHead>
            <TableHead className="text-right">{countLabel}</TableHead>
            <TableHead className="w-32" />
            <TableHead className="text-right">Spent</TableHead>
            {showPaid && <TableHead className="text-right">Paid</TableHead>}
            {showPaid && <TableHead className="text-right">Not paid</TableHead>}
            <TableHead className="text-right">Average {countLabel === "Loads" ? "load" : "line"}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map((g) => (
            <TableRow key={g.key} className="cursor-pointer" onClick={() => onPick(g.key)}>
              <TableCell className="font-medium">{g.key}</TableCell>
              <TableCell className={num}>{count(g.lines)}</TableCell>
              <TableCell>
                <Bar value={g.amount} max={max} />
              </TableCell>
              <TableCell className={num}>{money(g.amount)}</TableCell>
              {showPaid && <TableCell className={num}>{g.paid ? money(g.paid) : "—"}</TableCell>}
              {showPaid && <TableCell className={`${num} ${g.unpaid ? "text-destructive" : ""}`}>{g.unpaid ? money(g.unpaid) : "—"}</TableCell>}
              <TableCell className={num}>{money(g.average)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {total > groups.length && (
        <p className="mt-2 text-xs text-muted-foreground">
          Top {groups.length} of {count(total)} by spend. Click a row for its lines.
        </p>
      )}
    </>
  );
}

// Darren's payRunTable: the vendor payment runs (a batch, on the 1st and the 16th), newest 16, and
// the lines with no payment date
export function PayRunTable({ pay, onRun, onUnpaid, onNoDate }: { pay: PayRuns; onRun: (date: string) => void; onUnpaid: () => void; onNoDate?: () => void }) {
  const max = pay.runs.reduce((m, r) => Math.max(m, r.amount), 0);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        The payment run is a batch, not a per-line event: the date beside a line is when the work was done; this is when the money
        left. From the sheet's payment-run column, or Fleet Command's paid date.
      </p>
      {pay.unpaid.lines > 0 && (
        <button type="button" onClick={onUnpaid} className="flex items-center gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-left text-sm dark:border-amber-700 dark:bg-amber-950">
          <span className="font-semibold tabular-nums text-amber-700 dark:text-amber-300">{count(pay.unpaid.lines)}</span>
          <span>
            <b>Lines with no vendor payment date</b>
            <span className="block text-xs text-muted-foreground">{money(pay.unpaid.amount)} billed and not shown as paid. Click to see them.</span>
          </span>
        </button>
      )}
      {pay.noPaidDateOnSheet && pay.noPaidDateOnSheet.lines > 0 && (
        <button type="button" onClick={onNoDate} className="flex items-center gap-3 rounded-md border px-3 py-2 text-left text-sm">
          <span className="font-semibold tabular-nums text-muted-foreground">{count(pay.noPaidDateOnSheet.lines)}</span>
          <span>
            <b>RETAIL PDI lines: paid date not on the sheet</b>
            <span className="block text-xs text-muted-foreground">
              {money(pay.noPaidDateOnSheet.amount)}. The RETAIL PDI sheet does not carry a paid date, so these are not counted as unpaid (Tech Support can change this in Settings &gt; Book Rules). Click to see them.
            </span>
          </span>
        </button>
      )}
      {pay.runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payment dates in the book yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vendor run</TableHead>
              <TableHead className="text-right">Lines</TableHead>
              <TableHead className="w-32" />
              <TableHead className="text-right">Paid out</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pay.runs.map((r) => (
              <TableRow key={r.date} className="cursor-pointer" onClick={() => onRun(r.date)}>
                <TableCell className="font-medium tabular-nums">{r.date}</TableCell>
                <TableCell className={num}>{count(r.lines)}</TableCell>
                <TableCell>
                  <Bar value={r.amount} max={max} />
                </TableCell>
                <TableCell className={num}>{money(r.amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

const LEG_NAME: Record<string, string> = { in: "Inbound", out: "Outbound", kick: "Kicked" };
const FILTER_NAME: Record<string, string> = {
  month: "Month",
  vendor: "Vendor",
  what: "What",
  paidRun: "Paid on",
  vehicleId: "Car",
};
const PAGE = 100;

const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

// The full line table (Darren's reconTable / transTable), with its filters. The parent owns the
// filters so a click on a month, vendor or payment run elsewhere on the page lands here.
export function LineTable({
  area,
  market,
  filters,
  setFilters,
  load,
  carLabel,
}: {
  area: "recon" | "transport";
  market: Market;
  filters: LineFilters;
  setFilters: (f: LineFilters) => void;
  load: (f: LineFilters, limit: number, offset: number) => Promise<CostLinePage>;
  carLabel?: string;
}) {
  const [page, setPage] = useState(0);
  const [data, setData] = useState<CostLinePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(filters.q || "");
  const key = JSON.stringify({ ...filters, market });
  const lastKey = useRef(key);

  useEffect(() => {
    const t = setTimeout(() => {
      if ((filters.q || "") !== search) setFilters({ ...filters, q: search || undefined });
    }, 350);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setSearch(filters.q || "");
  }, [filters.q]);

  useEffect(() => {
    let page0 = page;
    if (lastKey.current !== key) {
      lastKey.current = key;
      page0 = 0;
      if (page !== 0) {
        setPage(0);
        return;
      }
    }
    let live = true;
    setError(null);
    load({ ...filters, market }, PAGE, page0 * PAGE)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Failed to load the lines"));
    return () => {
      live = false;
    };
  }, [key, page]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof LineFilters, v: string) => setFilters({ ...filters, [k]: v || undefined });
  const chips = (Object.keys(FILTER_NAME) as (keyof LineFilters)[]).filter((k) => filters[k]);
  const hasAny = Object.values(filters).some(Boolean);
  const isRecon = area === "recon";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-9 w-64" placeholder="Stock #, VIN, vendor, check, invoice…" value={search} onChange={(e) => setSearch(e.target.value)} />
        {isRecon ? (
          <select aria-label="Book" className={selectClass} value={filters.book || ""} onChange={(e) => set("book", e.target.value)}>
            <option value="">Wholesale and retail</option>
            <option value="ws">Wholesale PDI</option>
            <option value="retail">Retail PDI</option>
          </select>
        ) : (
          <select aria-label="Leg" className={selectClass} value={filters.leg || ""} onChange={(e) => set("leg", e.target.value)}>
            <option value="">Every leg</option>
            <option value="in">Inbound</option>
            <option value="out">Outbound</option>
            <option value="kick">Kicked</option>
          </select>
        )}
        <select aria-label="Paid" className={selectClass} value={filters.paid || ""} onChange={(e) => set("paid", e.target.value)}>
          <option value="">Paid and not paid</option>
          <option value="yes">Vendor paid</option>
          <option value="no">Not paid</option>
          {isRecon && <option value="nodate">Paid date not on the sheet</option>}
        </select>
        <select aria-label="Source" className={selectClass} value={filters.source || ""} onChange={(e) => set("source", e.target.value)}>
          <option value="">Sheet and Fleet Command</option>
          <option value="sheet">Sheet only</option>
          <option value="fc">Fleet Command only</option>
          <option value="hand">Typed in only</option>
        </select>
        {chips.map((k) => (
          <span key={k} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs">
            {FILTER_NAME[k]}: {k === "vehicleId" ? carLabel || "this car" : filters[k]}
            <button type="button" aria-label={`Clear ${FILTER_NAME[k]}`} onClick={() => set(k, "")}>
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        {hasAny && (
          <Button variant="ghost" size="sm" onClick={() => setFilters({})}>
            Clear filters
          </Button>
        )}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {!data && !error && <Skeleton className="h-40 w-full" />}
      {data && (
        <>
          <p className="text-sm text-muted-foreground">
            <b className="text-foreground">{count(data.total.lines)}</b> {isRecon ? "lines" : "loads"} on <b className="text-foreground">{count(data.total.cars)}</b> cars,{" "}
            <b className="text-foreground">{money(data.total.amount)}</b>
          </p>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {!isRecon && <TableHead>Leg</TableHead>}
                  <TableHead>Date</TableHead>
                  <TableHead>Stock</TableHead>
                  <TableHead>Vehicle</TableHead>
                  <TableHead>{isRecon ? "What" : "Lane"}</TableHead>
                  <TableHead>{isRecon ? "Vendor" : "Hauler"}</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Check</TableHead>
                  {isRecon && <TableHead>Invoice</TableHead>}
                  <TableHead>Vendor paid</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.lines.map((l: CostLine) => (
                  <TableRow key={l.id}>
                    {!isRecon && <TableCell className={l.leg === "kick" ? "text-destructive" : ""}>{LEG_NAME[l.leg || ""] || "—"}</TableCell>}
                    <TableCell className="whitespace-nowrap tabular-nums">{l.date || "—"}</TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs">
                      <Link to={`/vehicles/${l.vehicle_id}`} className="hover:underline">
                        {l.stock_number || l.vin}
                      </Link>
                      {l.book === "retail" && <span className="ml-1 rounded bg-muted px-1 font-sans text-[10px] uppercase">retail</span>}
                      {l.source === "fc" && <span className="ml-1 rounded bg-muted px-1 font-sans text-[10px] uppercase">FC</span>}
                    </TableCell>
                    <TableCell>{l.vehicle || <span className="text-muted-foreground">{l.vin}</span>}</TableCell>
                    <TableCell>{l.what}</TableCell>
                    <TableCell>{l.vendor}</TableCell>
                    <TableCell className={num}>{money(l.amount)}</TableCell>
                    <TableCell className="font-mono text-xs">{l.check_number || "—"}</TableCell>
                    {isRecon && <TableCell className="font-mono text-xs">{l.invoice_number || "—"}</TableCell>}
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {l.paid_date || (l.paid_note === "not_on_sheet" ? <span className="text-muted-foreground">paid date not on the sheet</span> : <span className="text-destructive">not paid</span>)}
                      {l.source === "fc" && l.approved === false && !l.paid_date && <span className="ml-1 text-xs text-muted-foreground">(not approved)</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {data.total.lines > PAGE && (
            <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
              <span>
                {count(page * PAGE + 1)}–{count(Math.min((page + 1) * PAGE, data.total.lines))} of {count(data.total.lines)}, newest first
              </span>
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button variant="outline" size="sm" disabled={(page + 1) * PAGE >= data.total.lines} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// scroll the line table into view after a click elsewhere set its filters
export function useScrollTo() {
  const ref = useRef<HTMLDivElement | null>(null);
  const go = () => setTimeout(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  return { ref, go };
}
