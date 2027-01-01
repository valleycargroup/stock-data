import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useKept } from "@/lib/listMemory";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EnterPaymentsButton, EnterPaymentsNote, useEnteringPayments, type PaymentArea } from "@/components/EnterPayments";
import { SortHead } from "@/components/SortHead";
import ReasonDialog from "@/components/ReasonDialog";
import { useToast } from "@/hooks/use-toast";
import { NeedsReason } from "@/lib/api";
import { DATE_REASONS, PAYMENT_REASONS } from "@/components/QuickReasons";
import type { Payment, SheetApi, SheetPage, SheetRow } from "@/lib/paymentSheetApi";

// A page's Sheet view for payments: a list with search, filters and sorting, where a paid date (and a check number where
// the sheet has one) is typed on one line or on every line ticked. Payroll and Dealers; nothing else on a line can change.

const PAGE = 100;
const MAX_TICKED = 500;
const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const cents = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export interface Column<R> {
  key: string; // what the server sorts by
  label: string;
  cell: (row: R, replace: (rows: R[]) => void, entering: boolean) => ReactNode;
  right?: boolean;
}
interface Props<R extends SheetRow> {
  name: PaymentArea; // what its filters, and Enter payments, are remembered by
  api: SheetApi<R>;
  canPay: boolean;
  hasCheck: boolean;
  columns: Column<R>[];
  one: string; // "line" or "car"
  find: string;
  choice: { param: string; all: string }; // the people or dealers, from the list itself
  selects: { param: string; label: string; start: string; options: { value: string; label: string }[] }[];
  paidLabel: string;
  tickHint: string;
  foot: string;
  onSaved: () => void;
}

export default function PaymentSheet<R extends SheetRow>({ name, api, canPay: mayPay, hasCheck, columns, one, find, choice, selects, paidLabel, tickHint, foot, onSaved }: Props<R>) {
  const { toast } = useToast();
  const entering = useEnteringPayments(name, mayPay);
  const canPay = entering.on;
  const start = Object.fromEntries(selects.map((s) => [s.param, s.start]));
  const [filters, setFilters] = useKept<Record<string, string>>(`${name}.filters`, start);
  const [q, setQ] = useState(filters.q ?? "");
  const [sort, setSort] = useKept<{ key: string; dir: 1 | -1 } | null>(`${name}.sort`, null);
  const [page, setPage] = useKept(`${name}.page`, 0);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<SheetPage<R> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [ticked, setTicked] = useState<Map<string, R>>(new Map());
  const [drafts, setDrafts] = useState<Record<string, { check: string; date: string }>>({});
  const [check, setCheck] = useState("");
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<{ ids: string[]; payment: Payment; message: string; warning: boolean } | null>(null);
  const [kept, setKept] = useState<string | null>(null); // "use this reason until I press Done"

  const set = (param: string, value: string) => {
    setFilters((f) => ({ ...f, [param]: value }));
    setPage(0);
  };
  useEffect(() => {
    if (q.trim() === (filters.q ?? "")) return;
    const t = setTimeout(() => set("q", q.trim()), 300);
    return () => clearTimeout(t);
  });

  const key = JSON.stringify({ ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), ...(sort ? { sort: sort.key, dir: sort.dir === 1 ? "asc" : "desc" } : {}), limit: PAGE, offset: page * PAGE });
  const list = useRef(api.list);
  useEffect(() => {
    let live = true;
    setError(null);
    list
      .current(JSON.parse(key))
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Failed to load the list"));
    return () => {
      live = false;
    };
  }, [key, reload]);

  const clearTicks = () => setTicked(new Map());
  const toggleSort = (k: string) => {
    setSort((s) => (s?.key !== k ? { key: k, dir: 1 } : s.dir === 1 ? { key: k, dir: -1 } : null));
    setPage(0);
  };
  const tick = (rows: R[], on: boolean) =>
    setTicked((t) => {
      const next = new Map(t);
      for (const r of rows) if (on && !r.locked) next.set(r.id, r); else next.delete(r.id);
      return next;
    });
  // the lines stay where they are on the page, with what was saved, so a slip can be put right at once
  const replace = (rows: R[]) => {
    const by = new Map(rows.map((r) => [r.id, r]));
    setData((d) => d && { ...d, lines: d.lines.map((l) => by.get(l.id) ?? l) });
  };

  async function save(ids: string[], payment: Payment, why?: string) {
    let again = false;
    setBusy(true);
    try {
      replace(await api.pay(ids, payment, why));
      setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !ids.includes(id))));
      if (ids.some((id) => ticked.has(id))) {
        clearTicks();
        setCheck("");
      }
      setAsking(null);
      toast({ title: "Saved", description: `${ids.length} ${one}${ids.length === 1 ? "" : "s"}` });
      onSaved();
    } catch (e) {
      if (e instanceof NeedsReason && !why && kept && !e.warning) again = true;
      else if (e instanceof NeedsReason) setAsking({ ids, payment, message: e.message, warning: e.warning });
      else toast({ variant: "destructive", title: "Not saved", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
    if (again) await save(ids, payment, kept!);
  }
  function saveRow(e: FormEvent, l: R) {
    e.preventDefault();
    const d = drafts[l.id];
    if (!d) return;
    const payment: Payment = {};
    if (hasCheck && d.check.trim() !== (l.check_number ?? "")) payment.check_number = d.check.trim() || null;
    if (d.date !== (l.paid_date ?? "")) payment.paid_date = d.date || null;
    if (!Object.keys(payment).length) return setDrafts(({ [l.id]: _same, ...rest }) => rest);
    void save([l.id], payment);
  }

  const lines = data?.lines ?? [];
  const open = lines.filter((l) => !l.locked);
  const tickedList = [...ticked.values()];
  const tickedTotal = tickedList.reduce((a, l) => a + Math.round(l.amount * 100), 0) / 100;
  const alreadyPaid = tickedList.filter((l) => l.paid_date).length;
  const anyFilter = !!q || Object.entries(filters).some(([k, v]) => (v || "") !== (start[k] ?? ""));
  const width = columns.length + 3 + (hasCheck ? 1 : 0) + (canPay ? 1 : 0);

  const unsaved =
    (ticked.size > 0 && !!check.trim()) ||
    Object.entries(drafts).some(([id, d]) => {
      const l = lines.find((x) => x.id === id);
      return (hasCheck && d.check.trim() !== (l?.check_number ?? "")) || d.date !== (l?.paid_date ?? "");
    });
  function changeEntering(next: boolean) {
    entering.change(next);
    clearTicks();
    setDrafts({});
    setCheck("");
    setKept(null);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-9 w-64" aria-label={`Find a ${one}`} placeholder={find} value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label={choice.all} className={`${selectClass} max-w-64`} value={filters[choice.param] ?? ""} onChange={(e) => set(choice.param, e.target.value)}>
          <option value="">{choice.all}</option>
          {(data?.choices ?? []).map((c) => (
            <option key={c.value} value={c.value}>
              {c.value} ({c.lines})
            </option>
          ))}
        </select>
        {selects.map((s) => (
          <select key={s.param} aria-label={s.label} className={selectClass} value={filters[s.param] ?? ""} onChange={(e) => set(s.param, e.target.value)}>
            {s.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ))}
        <label className="flex items-center gap-1 text-sm text-muted-foreground">
          Sold in
          <Input type="month" aria-label="Month sold" className="h-9 w-40" value={filters.month ?? ""} onChange={(e) => set("month", e.target.value)} />
        </label>
        {anyFilter && (
          <Button size="sm" variant="ghost" onClick={() => { setQ(""); setFilters(start); setPage(0); }}>
            Clear filters
          </Button>
        )}
        {mayPay && <EnterPaymentsButton on={canPay} ready={entering.ready} unsaved={unsaved} onChange={changeEntering} />}
      </div>

      {canPay && <EnterPaymentsNote what={hasCheck ? `the check number and paid date on a ${one}` : `the day the dealer paid us on a ${one}`} reason={kept} onStopReason={() => setKept(null)} />}
      {canPay && (
        <form
          className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-md border bg-background p-3 text-sm shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (ticked.size && date) void save([...ticked.keys()], { ...(hasCheck && check.trim() ? { check_number: check.trim() } : {}), paid_date: date });
          }}
        >
          {ticked.size === 0 ? (
            <span className="text-muted-foreground">{tickHint}</span>
          ) : (
            <>
              <span>
                <b>{ticked.size}</b> {one}
                {ticked.size === 1 ? "" : "s"} ticked · <b className="tabular-nums">{cents(tickedTotal)}</b>
                {alreadyPaid > 0 && <span className="text-destructive"> · {alreadyPaid} already paid</span>}
              </span>
              {hasCheck && (
                <label className="flex items-center gap-1">
                  Check #
                  <Input className="h-8 w-32" value={check} onChange={(e) => setCheck(e.target.value)} placeholder="or ACH" autoComplete="off" />
                </label>
              )}
              <label className="flex items-center gap-1">
                {paidLabel}
                <Input type="date" className="h-8 w-40" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              <Button type="submit" size="sm" disabled={busy || !date || ticked.size > MAX_TICKED}>
                Save on {ticked.size === 1 ? `this ${one}` : `all ${ticked.size}`}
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
            <b className="text-foreground">{data.total.lines.toLocaleString()}</b> {one}
            {data.total.lines === 1 ? "" : "s"}, <b className="text-foreground">{cents(data.total.amount)}</b>
          </p>
          <div className="rounded-md border [&_td]:px-2 [&_td]:py-1.5 [&_th]:h-10 [&_th]:px-2">
            <Table>
              <TableHeader>
                <TableRow>
                  {canPay && (
                    <TableHead className="w-8">
                      <input type="checkbox" aria-label="Tick everything on this page" checked={open.length > 0 && open.every((l) => ticked.has(l.id))} onChange={(e) => tick(open, e.target.checked)} />
                    </TableHead>
                  )}
                  <SortHead k="stock" label="Stock" sort={sort} onSort={toggleSort} />
                  {columns.map((c) => (
                    <SortHead key={c.key} k={c.key} label={c.label} sort={sort} onSort={toggleSort} />
                  ))}
                  {hasCheck && <SortHead k="check" label="Check #" sort={sort} onSort={toggleSort} />}
                  <SortHead k="paid" label={paidLabel} sort={sort} onSort={toggleSort} />
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={width} className="text-center text-muted-foreground">
                      Nothing matches.
                    </TableCell>
                  </TableRow>
                )}
                {lines.map((l) => {
                  const car = l.stock_number || l.vin;
                  const d = drafts[l.id];
                  const may = canPay && !l.locked;
                  const editing = may && (!l.paid_date || !!d);
                  const now = d ?? { check: l.check_number ?? "", date: l.paid_date ?? "" };
                  const edit = (patch: Partial<{ check: string; date: string }>) => setDrafts((x) => ({ ...x, [l.id]: { ...now, ...patch } }));
                  return (
                    <TableRow key={l.id} data-state={ticked.has(l.id) ? "selected" : undefined}>
                      {canPay && (
                        <TableCell>
                          <input type="checkbox" aria-label={`Tick ${car} ${cents(l.amount)}`} disabled={!may} title={l.locked ?? undefined} checked={ticked.has(l.id)} onChange={(e) => tick([l], e.target.checked)} />
                        </TableCell>
                      )}
                      <TableCell className="whitespace-nowrap">
                        <Link to={`/vehicles/${l.vehicle_id}`} className="underline" title={[l.vehicle, l.vin].filter(Boolean).join(" · ")}>
                          {car}
                        </Link>
                      </TableCell>
                      {columns.map((c) => (
                        <TableCell key={c.key} className={c.right ? "whitespace-nowrap text-right tabular-nums" : undefined}>
                          {c.cell(l, replace, canPay)}
                        </TableCell>
                      ))}
                      {editing ? (
                        <TableCell colSpan={hasCheck ? 2 : 1}>
                          <form className="flex items-center gap-2" onSubmit={(e) => saveRow(e, l)}>
                            {hasCheck && <Input className="h-8 w-28" aria-label={`Check number for ${car}`} value={now.check} onChange={(e) => edit({ check: e.target.value })} autoComplete="off" />}
                            <Input type="date" className="h-8 w-36" aria-label={`${paidLabel} for ${car}`} value={now.date} onChange={(e) => edit({ date: e.target.value })} />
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
                          {hasCheck && <TableCell className="tabular-nums">{l.check_number || "—"}</TableCell>}
                          <TableCell className="whitespace-nowrap tabular-nums">
                            {l.paid_date || <span className="text-muted-foreground">—</span>}
                            {may && (
                              <Button size="sm" variant="ghost" className="ml-1 h-7 px-2" onClick={() => edit({})}>
                                Change
                              </Button>
                            )}
                            {l.locked && <div className="text-xs text-muted-foreground">{l.locked}</div>}
                            {l.typed_by && <div className="text-xs text-muted-foreground">entered by {l.typed_by}</div>}
                          </TableCell>
                        </>
                      )}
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
          <p className="text-xs text-muted-foreground">{foot}</p>
        </>
      )}

      {asking && (
        <ReasonDialog title="Please say why" message={asking.message} placeholder="e.g. the check was voided and written again" busy={busy} onCancel={() => setAsking(null)} quick={asking.warning ? undefined : hasCheck ? PAYMENT_REASONS : DATE_REASONS} mayKeep={!asking.warning} onSave={(why, keep) => (keep && setKept(why), void save(asking.ids, asking.payment, why))} />
      )}
    </div>
  );
}
