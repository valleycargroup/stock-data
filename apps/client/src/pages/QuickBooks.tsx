import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Paged } from "@/components/layout/usePaged";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";
import { qbLink, quickbooksApi, type QbPayment, type QbState, type QbStatus } from "@/lib/quickbooksApi";

// QuickBooks (read-only): the payments QuickBooks has that name a car, and what each means for the date we paid for the
// car (Seller Payments) and the date the dealer paid us (Dealers). Connecting and the switches are in Settings.
const TABS: { id: QbStatus; label: string; note: string }[] = [
  { id: "check", label: "To check", note: "Payments that name a car but need a person: a date already set another way, an amount that isn't the price, more than one car, money still owing. Use it writes it for that car; Ignore leaves the book alone." },
  { id: "counts", label: "Counted", note: "Payments that set (or already agree with) a car's date. The latest one per car is the date written." },
  { id: "not_matched", label: "Not matched", note: "Money in, or money out on a seller-payment account, that names no car in the book. Type the car's VIN or stock number and press Use it." },
  { id: "skipped", label: "Other payments", note: "Not a seller or dealer payment by the rules (another account, an amount that isn't the price, voided). Listed so nothing is hidden." },
  { id: "ignored", label: "Ignored", note: "Payments someone chose to leave out. Put back lets the rules decide again." },
  { id: "gone", label: "Gone", note: "No longer in QuickBooks (deleted, or voided). A date QuickBooks set from one of these is taken off the car." },
];

const FIELD: Record<string, string> = { paid_for_at: "We paid the seller", dealer_paid_at: "Dealer paid us" };
const OWNER: Record<string, string> = { hand: "set by hand", csv: "from the spreadsheet", crm: "from the CRM", auction: "from the Auction", fleet_command: "from Fleet Command", quickbooks: "from QuickBooks" };

const money = (v: string | number | null) => (v === null || v === "" ? "—" : `$${Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString() : "never");

function Row({ p, env, busy, act }: { p: QbPayment; env: "sandbox" | "production"; busy: boolean; act: (what: "use" | "ignore" | "reset", p: QbPayment, car?: string) => void }) {
  const [car, setCar] = useState("");
  const link = qbLink(p, env);
  const now = p.field === "paid_for_at" ? p.car_paid_for_at : p.field === "dealer_paid_at" ? p.car_dealer_paid_at : null;
  const canUse = p.status === "check" || p.status === "not_matched" || p.status === "skipped";
  return (
    <TableRow>
      <TableCell className="whitespace-nowrap align-top">{p.txn_date || "—"}</TableCell>
      <TableCell className="min-w-[11rem] align-top">
        <div className="font-medium">
          {p.kind}
          {p.doc_number ? ` #${p.doc_number}` : ""}
        </div>
        <div className="text-xs text-muted-foreground">
          {p.direction === "out" ? "to" : "from"} {p.party || "—"}
        </div>
        {link && (
          <a href={link} target="_blank" rel="noreferrer" className="text-xs underline">
            Open in QuickBooks
          </a>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap text-right align-top tabular-nums">{money(p.amount)}</TableCell>
      <TableCell className="max-w-[18rem] whitespace-normal break-words align-top text-xs" title={p.memo || ""}>
        {p.memo ? (p.memo.length > 160 ? p.memo.slice(0, 160) + "…" : p.memo) : "—"}
        {p.accounts && p.accounts.length > 0 && <div className="mt-1 text-muted-foreground">Account: {[...new Set(p.accounts.map((a) => a.name))].join(", ")}</div>}
      </TableCell>
      <TableCell className="align-top">
        {p.vehicle_id ? (
          <>
            <Link to={`/vehicles/${p.vehicle_id}`} className="font-mono text-xs underline">
              {p.vin}
            </Link>
            <div className="text-xs text-muted-foreground">
              {p.stock_number ? `${p.stock_number} · ` : ""}by {p.matched_by}
            </div>
          </>
        ) : (
          "—"
        )}
      </TableCell>
      <TableCell className="align-top text-xs">
        {p.field ? (
          <>
            <div className="font-medium">{FIELD[p.field]}</div>
            <div>
              Book: {now || "blank"}
              {p.field_owner ? ` (${OWNER[p.field_owner] ?? p.field_owner})` : ""}
            </div>
          </>
        ) : (
          "—"
        )}
      </TableCell>
      <TableCell className="max-w-[16rem] whitespace-normal break-words align-top text-xs">{p.reason || "—"}</TableCell>
      <TableCell className="min-w-[13rem] align-top">
        <div className="flex flex-col gap-1">
          {canUse && (
            <div className="flex gap-1">
              {(p.status !== "check" || !p.vehicle_id || /cars \(/.test(p.reason || "")) && (
                <Input className="h-8 w-32 text-xs" placeholder="VIN or stock #" value={car} onChange={(e) => setCar(e.target.value)} />
              )}
              <Button size="sm" variant="outline" disabled={busy || (!p.vehicle_id && !car.trim())} onClick={() => act("use", p, car.trim() || undefined)}>
                Use it
              </Button>
            </div>
          )}
          {canUse && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => act("ignore", p)}>
              Ignore
            </Button>
          )}
          {(p.status === "ignored" || (p.status === "counts" && p.picked_by_hand)) && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act("reset", p)}>
              Put back
            </Button>
          )}
          {p.decided_by && <span className="text-xs text-muted-foreground">{p.status === "ignored" ? "Ignored" : "Used"} by {p.decided_by}</span>}
        </div>
      </TableCell>
    </TableRow>
  );
}

const QuickBooks = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [state, setState] = useState<QbState | null>(null);
  const [tab, setTab] = useState<QbStatus>("check");
  const [rows, setRows] = useState<QbPayment[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    quickbooksApi.status().then(setState).catch((e) => toast({ variant: "destructive", title: "Failed to load QuickBooks", description: e.message }));
  }, [toast]);
  const loadRows = useCallback(() => {
    setRows(null);
    quickbooksApi.payments(tab).then(setRows).catch((e) => toast({ variant: "destructive", title: "Failed to load the payments", description: e.message }));
  }, [tab, toast]);
  useEffect(load, [load]);
  useEffect(loadRows, [loadRows]);

  async function pull() {
    setBusy(true);
    try {
      const r = await quickbooksApi.pull();
      toast({
        title: "QuickBooks read",
        description: `${r.found} payment parts; ${r.counts} counted, ${r.toCheck} to check, ${r.notMatched} not matched. ${r.writing ? `${r.written} dates written.` : "Nothing written: Write payment dates is off in Settings."}`,
      });
    } catch (e) {
      toast({ variant: "destructive", title: "QuickBooks pull failed", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
      load();
      loadRows();
    }
  }

  async function act(what: "use" | "ignore" | "reset", p: QbPayment, car?: string) {
    setBusy(true);
    try {
      const r = what === "use" ? await quickbooksApi.use(p.key, car) : what === "ignore" ? await quickbooksApi.ignore(p.key) : await quickbooksApi.reset(p.key);
      const written = "written" in r ? r.written : 0;
      toast({
        title: what === "use" ? "Used for the car" : what === "ignore" ? "Ignored" : "Back to the rules",
        description: state?.writeDates ? `${written} ${written === 1 ? "date" : "dates"} written in the book.` : "Nothing is written until Write payment dates is on in Settings.",
      });
    } catch (e) {
      toast({ variant: "destructive", title: "Could not do that", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
      load();
      loadRows();
    }
  }

  if (!state) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const conn = state.connection;
  const last = state.runs[0];
  const current = TABS.find((t) => t.id === tab)!;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">QuickBooks</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Payments in QuickBooks that name a car (its VIN, stock number or last 8 of the VIN; or its last 6 or 7 when the car was bought or sold within 30
            days of the payment) fill in the date we paid for the car and the date the dealer paid us. Stock
            Data only reads QuickBooks; nothing here changes it. A date set by hand, by the spreadsheet or another app is never replaced unless someone presses Use it.
          </p>
        </div>
        {can(user, "feeds.pull") && conn && (
          <Button variant="outline" disabled={busy || state.running} onClick={pull}>
            <RefreshCw className={`mr-2 h-4 w-4 ${busy || state.running ? "animate-spin" : ""}`} /> Pull now
          </Button>
        )}
      </div>

      <Card>
        <CardContent className="flex flex-col gap-1 pt-6 text-sm">
          {conn ? (
            <span>
              Connected to <b>{conn.company || "the company"}</b>
              {conn.environment === "sandbox" ? " (sandbox test company)" : ""} by {conn.connectedBy || "—"} on {when(conn.connectedAt)}.
              {conn.lastError && <span className="text-destructive"> {conn.lastError}</span>}
            </span>
          ) : (
            <span>
              Not connected.{" "}
              {can(user, "settings.view") ? (
                <Link to="/settings?tab=connections" className="underline">
                  Connect in Settings &gt; Connections
                </Link>
              ) : (
                "Tech Support connects it in Settings."
              )}
            </span>
          )}
          <span>
            Write payment dates into the book: <b>{state.writeDates ? "on" : "off"}</b>
            {!state.writeDates && " (the lists show what would happen; nothing is written)"}. Seller-payment accounts:{" "}
            {state.sellerAccounts.length ? state.sellerAccounts.map((a) => a.name).join(", ") : "none picked (a payment counts when its amount is the purchase price)"}.
          </span>
          <span className="text-muted-foreground">
            Last pull: {last ? `${when(last.started_at)} by ${last.run_by || "—"}, ${last.ok ? `${last.found ?? 0} payment parts, ${last.written ?? 0} dates written` : `failed: ${last.error || "unknown"}`}` : "never"}.
            {" "}Reads the last {state.lookbackDays} days{state.pullMinutes ? `, every ${state.pullMinutes} minutes` : ", automatic pulls off"}.
          </span>
        </CardContent>
      </Card>

      <div role="tablist" aria-label="Payments" className="-mb-2 flex flex-wrap gap-1 border-b">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors ${tab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {t.label} ({state.counts[t.id] ?? 0})
          </button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">{current.label}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">{current.note}</p>
          {rows === null ? (
            <Skeleton className="h-24 w-full" />
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <Paged rows={rows} resetKey={tab}>
              {(page) => (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>What QuickBooks says</TableHead>
                      <TableHead>Car</TableHead>
                      <TableHead>Date it sets</TableHead>
                      <TableHead>Why</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.map((p) => (
                      <Row key={p.key} p={p} env={conn?.environment ?? state.environment} busy={busy} act={act} />
                    ))}
                  </TableBody>
                </Table>
              )}
            </Paged>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default QuickBooks;
