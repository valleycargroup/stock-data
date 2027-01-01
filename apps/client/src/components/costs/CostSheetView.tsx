import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BarChart3, Table2 } from "lucide-react";
import { EnterPaymentsButton, EnterPaymentsNote, useEnteringPayments } from "@/components/EnterPayments";
import { PageTabs } from "@/components/PageTabs";
import { useKept } from "@/lib/listMemory";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { SortHead } from "@/components/SortHead";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";
import { costSheetApi, NeedsReason, type CostLine, type CostLinePage, type LineFilters, type Market } from "@/lib/costReportsApi";

// Recon / Transport > Sheet view: the spreadsheet's PDI, RETAIL_PDI, IN_TRANS, OUT_TRANS and KICKED_TRANS tabs, where
// accounts payable types the check number and paid date, on one line or on every line a check paid. What is typed stays
// through the next upload and the next Fleet Command update (server: lib/costPayments.ts).

const SHEETS: Record<"recon" | "transport", { key: string; tab: string; filter: LineFilters }[]> = {
  recon: [
    { key: "pdi", tab: "PDI", filter: { book: "ws" } },
    { key: "retail_pdi", tab: "RETAIL_PDI", filter: { book: "retail" } },
  ],
  transport: [
    { key: "in", tab: "IN_TRANS", filter: { leg: "in" } },
    { key: "out", tab: "OUT_TRANS", filter: { leg: "out" } },
    { key: "kick", tab: "KICKED_TRANS", filter: { leg: "kick" } },
  ],
};
const PAGE = 100;
const MAX_TICKED = 500;
const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const cents = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const FROM = { sheet: "Sheet", fc: "Fleet Command", hand: "Typed in" } as const;

export const useSheetTab = () => useSearchParams()[0].get("view") === "sheet";

const TABS = [
  { key: "report" as const, label: "Report", icon: BarChart3 },
  { key: "sheet" as const, label: "Sheet view", icon: Table2 },
];
export function CostTabs() {
  const [, setParams] = useSearchParams();
  return <PageTabs tabs={TABS} open={useSheetTab() ? "sheet" : "report"} onOpen={(k) => setParams(k === "sheet" ? { view: "sheet" } : {})} />;
}

type Payment = { check_number?: string | null; paid_date?: string | null };
type SortKey = "date" | "stock" | "vendor" | "what" | "amount" | "check" | "invoice" | "paid";

export default function CostSheetView({ area, market, onSaved }: { area: "recon" | "transport"; market: Market; onSaved: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const api = useMemo(() => costSheetApi(area), [area]);
  const mayPay = can(user, `${area}.payments`);
  const entering = useEnteringPayments(area, mayPay);
  const canPay = entering.on;
  const isRecon = area === "recon";

  const [sheet, setSheet] = useKept(`${area}.sheet`, SHEETS[area][0]);
  const [find, setFind] = useKept(`${area}.find`, "");
  const [q, setQ] = useState(find);
  const [vendor, setVendor] = useKept(`${area}.vendor`, "");
  const [paid, setPaid] = useKept(`${area}.paid`, "");
  const [source, setSource] = useKept(`${area}.source`, "");
  const [month, setMonth] = useKept(`${area}.month`, "");
  const [sort, setSort] = useKept<{ key: SortKey; dir: 1 | -1 } | null>(`${area}.sort`, null);
  const [page, setPage] = useKept(`${area}.page`, 0);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<CostLinePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vendors, setVendors] = useState<{ vendor: string; lines: number }[]>([]);

  const [ticked, setTicked] = useState<Map<string, CostLine>>(new Map());
  const [drafts, setDrafts] = useState<Record<string, { check: string; date: string }>>({});
  const [check, setCheck] = useState("");
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<{ ids: string[]; payment: Payment; message: string } | null>(null);
  const [reason, setReason] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setFind(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const filters: LineFilters = {
    ...sheet.filter, market, q: find || undefined, vendor: vendor || undefined, paid: paid || undefined, source: source || undefined, month: month || undefined,
    sort: sort?.key, dir: sort ? (sort.dir === 1 ? "asc" : "desc") : undefined,
  };
  const key = JSON.stringify(filters);
  const lastKey = useRef(key);

  useEffect(() => {
    if (lastKey.current !== key) {
      lastKey.current = key;
      if (page !== 0) {
        setPage(0);
        return;
      }
    }
    let live = true;
    setError(null);
    api
      .lines(JSON.parse(key) as LineFilters, PAGE, page * PAGE)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Failed to load the lines"));
    return () => {
      live = false;
    };
  }, [api, key, page, reload]);

  useEffect(() => {
    let live = true;
    api.vendors({ ...sheet.filter, market }).then((v) => live && setVendors(v)).catch(() => live && setVendors([]));
    return () => {
      live = false;
    };
  }, [api, sheet, market]);

  const clearTicks = () => setTicked(new Map());
  const pickSheet = (s: (typeof SHEETS)["recon"][number]) => {
    setSheet(s);
    setVendor("");
    setData(null);
    clearTicks();
    setDrafts({});
  };
  const toggleSort = (k: SortKey) => setSort((s) => (s?.key !== k ? { key: k, dir: 1 } : s.dir === 1 ? { key: k, dir: -1 } : null));
  const tick = (lines: CostLine[], on: boolean) =>
    setTicked((t) => {
      const next = new Map(t);
      for (const l of lines) if (on) next.set(l.id, l); else next.delete(l.id);
      return next;
    });

  async function save(ids: string[], payment: Payment, why?: string) {
    setBusy(true);
    try {
      const saved = await api.pay(ids, payment, why);
      const by = new Map(saved.map((s) => [s.id, s]));
      // the lines stay where they are on the page, with what was saved, so a slip can be put right at once
      setData((d) => d && { ...d, lines: d.lines.map((l) => (by.has(l.id) ? { ...l, ...by.get(l.id)!, paid_note: null } : l)) });
      setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !by.has(id))));
      if (ids.some((id) => ticked.has(id))) clearTicks();
      if (ids.length > 1 || ticked.has(ids[0])) setCheck("");
      setAsking(null);
      toast({ title: "Saved", description: `${ids.length} line${ids.length === 1 ? "" : "s"}` });
      onSaved();
    } catch (e) {
      if (e instanceof NeedsReason) {
        setReason("");
        setAsking({ ids, payment, message: e.message });
      } else {
        toast({ variant: "destructive", title: "Not saved", description: e instanceof Error ? e.message : undefined });
      }
    } finally {
      setBusy(false);
    }
  }

  const lines = data?.lines ?? [];
  const tickedList = [...ticked.values()];
  const tickedTotal = tickedList.reduce((a, l) => a + Math.round(l.amount * 100), 0) / 100;
  const alreadyPaid = tickedList.filter((l) => l.paid_date).length;
  const allTicked = lines.length > 0 && lines.every((l) => ticked.has(l.id));
  const anyFilter = !!(q || vendor || paid || source || month);
  const head = (k: SortKey, label: string) => <SortHead k={k} label={label} sort={sort} onSort={toggleSort} />;

  function saveRow(e: FormEvent, l: CostLine) {
    e.preventDefault();
    const d = drafts[l.id];
    if (!d) return;
    const payment: Payment = {};
    if (d.check.trim() !== (l.check_number ?? "")) payment.check_number = d.check.trim() || null;
    if (d.date !== (l.paid_date ?? "")) payment.paid_date = d.date || null;
    if (!Object.keys(payment).length) return setDrafts(({ [l.id]: _same, ...rest }) => rest);
    void save([l.id], payment);
  }

  const unsaved =
    (ticked.size > 0 && !!check.trim()) ||
    Object.entries(drafts).some(([id, d]) => {
      const l = lines.find((x) => x.id === id);
      return d.check.trim() !== (l?.check_number ?? "") || d.date !== (l?.paid_date ?? "");
    });
  function changeEntering(next: boolean) {
    entering.change(next);
    clearTicks();
    setDrafts({});
    setCheck("");
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-input p-0.5" role="group" aria-label="Sheet">
          {SHEETS[area].map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={s.key === sheet.key}
              onClick={() => pickSheet(s)}
              className={`rounded px-3 py-1 text-sm ${s.key === sheet.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              {s.tab}
            </button>
          ))}
        </div>
        <Input className="h-9 w-64" aria-label="Find a line" placeholder="Stock #, VIN, vendor, check, invoice…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Vendor" className={`${selectClass} max-w-56`} value={vendor} onChange={(e) => setVendor(e.target.value)}>
          <option value="">Every {isRecon ? "vendor" : "hauler"}</option>
          {vendors.map((v) => (
            <option key={v.vendor} value={v.vendor}>
              {v.vendor} ({v.lines})
            </option>
          ))}
        </select>
        <select aria-label="Paid" className={selectClass} value={paid} onChange={(e) => setPaid(e.target.value)}>
          <option value="">Paid and not paid</option>
          <option value="blank">No paid date</option>
          <option value="yes">Has a paid date</option>
        </select>
        <select aria-label="Came from" className={selectClass} value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">From anywhere</option>
          <option value="sheet">From the sheet</option>
          <option value="fc">From Fleet Command</option>
          <option value="hand">Typed in</option>
        </select>
        <Input type="month" aria-label="Month" className="h-9 w-40" value={month} onChange={(e) => setMonth(e.target.value)} />
        {anyFilter && (
          <Button size="sm" variant="ghost" onClick={() => { setQ(""); setVendor(""); setPaid(""); setSource(""); setMonth(""); }}>
            Clear filters
          </Button>
        )}
        {mayPay && <EnterPaymentsButton on={canPay} ready={entering.ready} unsaved={unsaved} onChange={changeEntering} />}
      </div>

      {canPay && <EnterPaymentsNote what="the check number and paid date on a line" />}
      {canPay && (
        <form
          className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-md border bg-background p-3 text-sm shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (ticked.size && date) void save([...ticked.keys()], { ...(check.trim() ? { check_number: check.trim() } : {}), paid_date: date });
          }}
        >
          {ticked.size === 0 ? (
            <span className="text-muted-foreground">One check for several lines? Tick them, then type the check number once.</span>
          ) : (
            <>
              <span>
                <b>{ticked.size}</b> line{ticked.size === 1 ? "" : "s"} ticked · <b className="tabular-nums">{cents(tickedTotal)}</b>
                {alreadyPaid > 0 && <span className="text-destructive"> · {alreadyPaid} already paid</span>}
              </span>
              <label className="flex items-center gap-1">
                Check #
                <Input className="h-8 w-32" value={check} onChange={(e) => setCheck(e.target.value)} placeholder="or ACH" autoComplete="off" />
              </label>
              <label className="flex items-center gap-1">
                Paid date
                <Input type="date" className="h-8 w-40" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              <Button type="submit" size="sm" disabled={busy || !date || ticked.size > MAX_TICKED}>
                Save on {ticked.size === 1 ? "this line" : `all ${ticked.size}`}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={clearTicks}>
                Clear ticks
              </Button>
              {ticked.size > MAX_TICKED && <span className="text-destructive">At most {MAX_TICKED} at once.</span>}
            </>
          )}
        </form>
      )}

      {error && (
        <p className="text-sm text-destructive">
          {error}{" "}
          <button type="button" className="underline" onClick={() => setReload((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}
      {(!data || !entering.ready) && !error && <Skeleton className="h-64 w-full" />}
      {data && entering.ready && (
        <>
          <p className="text-sm text-muted-foreground">
            <b className="text-foreground">{data.total.lines.toLocaleString()}</b> line{data.total.lines === 1 ? "" : "s"}, <b className="text-foreground">{cents(data.total.amount)}</b>
          </p>
          <div className="rounded-md border [&_td]:px-2 [&_td]:py-1.5 [&_th]:h-10 [&_th]:px-2">
            <Table>
              <TableHeader>
                <TableRow>
                  {canPay && (
                    <TableHead className="w-8">
                      <input type="checkbox" aria-label="Tick every line on this page" checked={allTicked} onChange={(e) => tick(lines, e.target.checked)} />
                    </TableHead>
                  )}
                  {head("stock", "Stock")}
                  {head("date", "Date")}
                  {head("vendor", isRecon ? "Vendor" : "Hauler")}
                  {head("invoice", "Invoice #")}
                  {head("what", isRecon ? "Recon" : "Transport")}
                  {head("amount", "Amount")}
                  {head("check", "Check #")}
                  {head("paid", "Paid date")}
                  <TableHead>From</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center text-muted-foreground">
                      No line matches.
                    </TableCell>
                  </TableRow>
                )}
                {lines.map((l) => {
                  const d = drafts[l.id];
                  const editing = canPay && (!l.paid_date || !!d);
                  const now = d ?? { check: l.check_number ?? "", date: l.paid_date ?? "" };
                  const edit = (patch: Partial<{ check: string; date: string }>) => setDrafts((x) => ({ ...x, [l.id]: { ...now, ...patch } }));
                  return (
                    <TableRow key={l.id} data-state={ticked.has(l.id) ? "selected" : undefined}>
                      {canPay && (
                        <TableCell>
                          <input type="checkbox" aria-label={`Tick ${l.stock_number || l.vin} ${cents(l.amount)}`} checked={ticked.has(l.id)} onChange={(e) => tick([l], e.target.checked)} />
                        </TableCell>
                      )}
                      <TableCell className="whitespace-nowrap">
                        <Link to={`/vehicles/${l.vehicle_id}`} className="underline" title={[l.vehicle, l.vin].filter(Boolean).join(" · ")}>
                          {l.stock_number || l.vin}
                        </Link>
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">{l.date || "—"}</TableCell>
                      <TableCell>{l.vendor}</TableCell>
                      <TableCell>{l.invoice_number || "—"}</TableCell>
                      <TableCell>{l.what}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{cents(l.amount)}</TableCell>
                      {editing ? (
                        <TableCell colSpan={2}>
                          <form className="flex items-center gap-2" onSubmit={(e) => saveRow(e, l)}>
                            <Input className="h-8 w-28" aria-label={`Check number for ${l.stock_number || l.vin}`} value={now.check} onChange={(e) => edit({ check: e.target.value })} autoComplete="off" />
                            <Input type="date" className="h-8 w-36" aria-label={`Paid date for ${l.stock_number || l.vin}`} value={now.date} onChange={(e) => edit({ date: e.target.value })} />
                            {d && (
                              <>
                                <Button type="submit" size="sm" className="h-8" disabled={busy}>
                                  Save
                                </Button>
                                <Button type="button" size="sm" variant="ghost" className="h-8 px-2" onClick={() => setDrafts(({ [l.id]: _gone, ...rest }) => rest)}>
                                  Cancel
                                </Button>
                              </>
                            )}
                          </form>
                        </TableCell>
                      ) : (
                        <>
                          <TableCell className="tabular-nums">{l.check_number || "—"}</TableCell>
                          <TableCell className="whitespace-nowrap tabular-nums">
                            {l.paid_date || <span className="text-muted-foreground">—</span>}
                            {canPay && (
                              <Button size="sm" variant="ghost" className="ml-1 h-7 px-2" onClick={() => edit({})}>
                                Change
                              </Button>
                            )}
                          </TableCell>
                        </>
                      )}
                      <TableCell className="text-xs text-muted-foreground">
                        {FROM[l.source]}
                        {l.typed_by && <div>payment entered by {l.typed_by}</div>}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {data.total.lines > PAGE && (
            <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
              <span>
                {(page * PAGE + 1).toLocaleString()}–{Math.min((page + 1) * PAGE, data.total.lines).toLocaleString()} of {data.total.lines.toLocaleString()}
              </span>
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button variant="outline" size="sm" disabled={(page + 1) * PAGE >= data.total.lines} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            What you type here stays when the sheet is imported again or Fleet Command updates. It is not sent to Fleet Command or QuickBooks. To add a line that is missing, open the car and use its Costs tab.
          </p>
        </>
      )}

      {asking && (
        <Dialog open onOpenChange={(o) => !o && setAsking(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Why is it changing?</DialogTitle>
              <DialogDescription>{asking.message} The reason is kept in the car&apos;s History.</DialogDescription>
            </DialogHeader>
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (reason.trim().length >= 3) void save(asking.ids, asking.payment, reason.trim());
              }}
            >
              <Input autoFocus aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. the check was voided and written again" autoComplete="off" />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setAsking(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || reason.trim().length < 3}>
                  Save
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
