import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, Banknote, CheckCheck, Receipt, UserPen, Wallet } from "lucide-react";
import { PageTabs } from "@/components/PageTabs";
import { SortHead, useSort } from "@/components/SortHead";
import { Paged } from "@/components/layout/usePaged";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { api, can } from "@/lib/api";

// Accounts Payable Report (server: lib/apReport.ts): what there is to pay, and what is new or changed since this person
// last pressed "Mark as seen"
interface CarRow {
  vehicle_id: string;
  vin: string;
  stock_number: string | null;
}
interface Seller extends CarRow { seller: string | null; amount: number | null; date: string; days: number; isNew: boolean }
interface Bill extends CarRow { id: string; what: string; vendor: string | null; invoice: string | null; check_number: string | null; date: string | null; amount: number; from: string; at: string }
interface Changed extends CarRow { id: string; what: string; old: string | null; new: string | null; paid_date: string; check_number: string | null; by: string; reason: string | null; at: string }
interface Ready extends CarRow { id: string; person: string; amount: number; date: string | null; isNew: boolean }
interface ByPerson extends CarRow { id: string; what: string; old: string | null; new: string | null; by: string; reason: string | null; at: string }
interface Report {
  asOf: string;
  seen: string | null;
  since: string;
  started: string;
  sellers: Seller[];
  bills: Bill[];
  backlog: { recon: { lines: number; amount: number }; transport: { lines: number; amount: number } };
  changed: Changed[];
  ready: Ready[] | null; // null: may not see what people are paid
  people: ByPerson[];
}
type Tab = "sellers" | "bills" | "changed" | "ready" | "people";

const money = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD" }));
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const total = (rows: { amount: number | null }[]) => rows.reduce((a, r) => a + Math.round((r.amount ?? 0) * 100), 0) / 100;
const New = () => <span className="ml-2 rounded bg-primary px-1.5 py-0.5 text-xs font-semibold text-primary-foreground">NEW</span>;

interface Col<T> {
  key: string;
  label: string;
  value: (row: T) => string | number | null;
  cell?: (row: T) => ReactNode;
  right?: boolean;
}
function List<T extends CarRow>({ rows, cols, rowKey, find, empty }: { rows: T[]; cols: Col<T>[]; rowKey: (row: T) => string; find: string; empty: string }) {
  const all: Col<T>[] = useMemo(() => [{ key: "stock", label: "Stock", value: (r) => r.stock_number || r.vin }, ...cols], [cols]);
  const q = find.trim().toLowerCase();
  const found = useMemo(() => (q ? rows.filter((r) => r.vin.toLowerCase().includes(q) || all.some((c) => String(c.value(r) ?? "").toLowerCase().includes(q))) : rows), [rows, all, q]);
  const values = useMemo(() => Object.fromEntries(all.map((c) => [c.key, c.value])) as Record<string, (row: T) => string | number | null>, [all]);
  const { sorted, sort, toggle } = useSort(found, values);
  if (!found.length) return <p className="rounded-md border p-6 text-center text-sm text-muted-foreground">{rows.length ? "Nothing matches." : empty}</p>;
  return (
    <Paged rows={sorted} size={50} resetKey={`${q}|${sort?.key}|${sort?.dir}`}>
      {(page) => (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                {all.map((c) => (
                  <SortHead key={c.key} k={c.key} label={c.label} sort={sort} onSort={toggle} />
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.map((r) => (
                <TableRow key={rowKey(r)}>
                  <TableCell className="whitespace-nowrap">
                    <Link to={`/vehicles/${r.vehicle_id}`} className="underline" title={r.vin}>
                      {r.stock_number || r.vin}
                    </Link>
                    {"isNew" in r && !!r.isNew && <New />}
                  </TableCell>
                  {cols.map((c) => (
                    <TableCell key={c.key} className={c.right ? "whitespace-nowrap text-right tabular-nums" : undefined}>
                      {c.cell ? c.cell(r) : (c.value(r) ?? "—")}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Paged>
  );
}

const SELLERS: Col<Seller>[] = [
  { key: "seller", label: "Bought from", value: (r) => r.seller },
  { key: "date", label: "Bought", value: (r) => r.date },
  { key: "days", label: "Days waiting", right: true, value: (r) => r.days, cell: (r) => <span className={r.days > 14 ? "font-semibold text-destructive" : undefined}>{r.days}</span> },
  { key: "amount", label: "Price", right: true, value: (r) => r.amount, cell: (r) => money(r.amount) },
];
const BILLS: Col<Bill>[] = [
  { key: "what", label: "For", value: (r) => r.what },
  { key: "vendor", label: "Vendor", value: (r) => r.vendor },
  { key: "invoice", label: "Invoice #", value: (r) => r.invoice },
  { key: "date", label: "Date", value: (r) => r.date },
  { key: "amount", label: "Amount", right: true, value: (r) => r.amount, cell: (r) => money(r.amount) },
  { key: "check", label: "Check #", value: (r) => r.check_number },
  { key: "from", label: "Came from", value: (r) => r.from },
  { key: "at", label: "Came in", value: (r) => r.at, cell: (r) => when(r.at) },
];
const tail = [
  { key: "old", label: "Was", value: (r: Changed | ByPerson) => r.old },
  { key: "new", label: "Now", value: (r: Changed | ByPerson) => r.new, cell: (r: Changed | ByPerson) => <b>{r.new ?? "—"}</b> },
  { key: "by", label: "Changed by", value: (r: Changed | ByPerson) => r.by },
  { key: "reason", label: "Reason", value: (r: Changed | ByPerson) => r.reason },
  { key: "at", label: "When", value: (r: Changed | ByPerson) => r.at, cell: (r: Changed | ByPerson) => <span className="whitespace-nowrap">{when(r.at)}</span> },
];
const CHANGED: Col<Changed>[] = [
  { key: "what", label: "What", value: (r) => r.what },
  { key: "paid", label: "Paid", value: (r) => [r.paid_date, r.check_number && `check ${r.check_number}`].filter(Boolean).join(", ") },
  ...tail,
];
const READY: Col<Ready>[] = [
  { key: "person", label: "Person", value: (r) => r.person },
  { key: "date", label: "Ready since", value: (r) => r.date },
  { key: "amount", label: "Amount", right: true, value: (r) => r.amount, cell: (r) => money(r.amount) },
];
const PEOPLE: Col<ByPerson>[] = [{ key: "what", label: "What", value: (r) => r.what }, ...tail];

export default function ApReport() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const [period, setPeriod] = useState<"" | "7" | "30">("");
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData((await api.get<{ data: Report }>("/api/ap-report", { params: period ? { days: period } : {} })).data.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load the report");
    }
  }, [period]);
  useEffect(() => void load(), [load]);

  async function seen() {
    if (!data) return;
    setBusy(true);
    try {
      await api.post("/api/ap-report/seen", { upTo: data.asOf });
      toast({ title: "Marked as seen", description: "From now on, new means after this. Nothing was paid or changed." });
      if (period) setPeriod("");
      else await load();
    } catch (e) {
      toast({ variant: "destructive", title: "Not marked", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  const newSellers = data?.sellers.filter((s) => s.isNew).length ?? 0;
  const tabs = data
    ? [
        { key: "sellers" as Tab, label: "Sellers to pay", icon: Banknote, count: data.sellers.length },
        { key: "bills" as Tab, label: "New bills", icon: Receipt, count: data.bills.length },
        { key: "changed" as Tab, label: "Changed after it was paid", icon: AlertTriangle, count: data.changed.length },
        ...(data.ready ? [{ key: "ready" as Tab, label: "Commission ready", icon: Wallet, count: data.ready.length }] : []),
        { key: "people" as Tab, label: "Changed by someone else", icon: UserPen, count: data.people.length },
      ]
    : [];
  const open: Tab = tabs.find((t) => t.key === params.get("tab"))?.key ?? "sellers";
  const go = (to: string, permission: string, label: string) =>
    can(user, permission) ? (
      <Link to={to} className="font-medium underline">
        {label}
      </Link>
    ) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Accounts Payable Report</h1>
          <p className="text-sm text-muted-foreground">
            What there is to pay, and what is new or changed
            {data ? (period ? ` in the last ${period} days` : data.seen ? ` since you marked it as seen on ${when(data.seen)}` : " in the last 7 days") : ""}. Nothing is paid or changed from this page.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Show what is new" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={period} onChange={(e) => setPeriod(e.target.value as "" | "7" | "30")}>
            <option value="">{data && !data.seen ? "Since I last looked (7 days to start)" : "Since I marked it as seen"}</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
          </select>
          <Button size="sm" disabled={!data || busy} onClick={() => void seen()}>
            <CheckCheck className="h-4 w-4" /> Mark as seen
          </Button>
        </div>
      </div>

      {error && (
        <p className="text-sm text-destructive">
          {error}{" "}
          <button type="button" className="underline" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!data && !error && <Skeleton className="h-64 w-full" />}
      {data && (
        <>
          <PageTabs tabs={tabs} open={open} onOpen={(k) => setParams(k === "sellers" ? {} : { tab: k })} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {open === "sellers" && (
                <>
                  <b className="text-foreground">{money(total(data.sellers))}</b> for cars with no date we paid, oldest first{newSellers ? `, ${newSellers} new` : ""}. {go("/payables", "paid_for.view", "Open Seller Payments")}
                </>
              )}
              {open === "bills" && (
                <>
                  <b className="text-foreground">{money(total(data.bills))}</b> in recon and transport that came in and has no paid date. {go("/recon?view=sheet", "recon.view", "Open Recon")} {go("/transport?view=sheet", "transport.view", "Open Transport")}
                </>
              )}
              {open === "changed" && "A car or bill that was already paid, and then its price, amount, seller or vendor changed. Check whether more is owed or too much was paid."}
              {open === "ready" && data.ready && (
                <>
                  <b className="text-foreground">{money(total(data.ready))}</b> in commission that can go on a pay run. {go("/payroll", "payroll.view", "Open Payroll")}
                </>
              )}
              {open === "people" && "Prices, fees and payments another person typed or changed."}
            </p>
            <Input className="h-9 w-64" aria-label="Find on this tab" placeholder="Stock #, VIN, name…" value={find} onChange={(e) => setFind(e.target.value)} />
          </div>

          {open === "sellers" && <List rows={data.sellers} cols={SELLERS} rowKey={(r) => r.vehicle_id} find={find} empty="Every car has the date we paid for it." />}
          {open === "bills" && (
            <>
              <List rows={data.bills} cols={BILLS} rowKey={(r) => r.id} find={find} empty="No new bills." />
              <p className="text-xs text-muted-foreground">
                Counting older ones, {data.backlog.recon.lines.toLocaleString()} recon lines ({money(data.backlog.recon.amount)}) and {data.backlog.transport.lines.toLocaleString()} transport lines ({money(data.backlog.transport.amount)}) have no paid date.
                Some of those may have been paid without the date being typed. Lines already here on {when(data.started)}, when this report started, are not shown as new, and neither are lines of $1 or less.
              </p>
            </>
          )}
          {open === "changed" && <List rows={data.changed} cols={CHANGED} rowKey={(r) => r.id} find={find} empty="Nothing that was paid has changed." />}
          {open === "ready" && data.ready && <List rows={data.ready} cols={READY} rowKey={(r) => r.id} find={find} empty="No commission is ready to pay." />}
          {open === "people" && <List rows={data.people} cols={PEOPLE} rowKey={(r) => r.id} find={find} empty="Nobody else has changed a price, fee or payment." />}
        </>
      )}
    </div>
  );
}
