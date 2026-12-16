import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { quickbooksApi, type QbAccount, type QbState } from "@/lib/quickbooksApi";

// Settings > Connections: QuickBooks (read-only). Connect / disconnect, whether its payment dates are written into the
// book, timing, and which QuickBooks accounts mean "we paid a seller for a car".
export default function QuickBooksCard() {
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const [s, setS] = useState<QbState | null>(null);
  const [busy, setBusy] = useState(false);
  const [minutes, setMinutes] = useState("");
  const [days, setDays] = useState("");
  const [accounts, setAccounts] = useState<QbAccount[] | null>(null);
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [filter, setFilter] = useState("");

  const load = useCallback(() => {
    quickbooksApi
      .status()
      .then((x) => {
        setS(x);
        setMinutes(String(x.pullMinutes));
        setDays(String(x.lookbackDays));
        setPicked(new Map(x.sellerAccounts.map((a) => [a.id, a.name])));
      })
      .catch((e) => toast({ variant: "destructive", title: "Failed to load QuickBooks", description: e.message }));
  }, [toast]);
  useEffect(load, [load]);

  // back from Intuit's Connect
  useEffect(() => {
    const qb = params.get("qb");
    if (!qb) return;
    if (qb === "connected") toast({ title: "QuickBooks connected", description: "Its payments are being read now; nothing is written until Write payment dates is on." });
    else toast({ variant: "destructive", title: "QuickBooks was not connected", description: params.get("message") || undefined });
    const next = new URLSearchParams(params);
    next.delete("qb");
    next.delete("message");
    setParams(next, { replace: true });
  }, [params, setParams, toast]);

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await fn();
      toast({ title: "Saved", description: done });
      load();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not save", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    setBusy(true);
    try {
      const { url } = await quickbooksApi.connect();
      window.location.href = url;
    } catch (e) {
      toast({ variant: "destructive", title: "Could not connect", description: e instanceof Error ? e.message : undefined });
      setBusy(false);
    }
  }

  async function loadAccounts() {
    setBusy(true);
    try {
      setAccounts(await quickbooksApi.accounts());
    } catch (e) {
      toast({ variant: "destructive", title: "Could not read the accounts", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return (accounts ?? []).filter((a) => !f || a.name.toLowerCase().includes(f) || a.type.toLowerCase().includes(f));
  }, [accounts, filter]);

  if (!s) return null;
  const conn = s.connection;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">QuickBooks</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <p className="text-muted-foreground">
          Reads payments from QuickBooks Online and fills in the date we paid for a car and the date the dealer paid us. Read only: Stock Data never changes anything in
          QuickBooks. What it finds is on the{" "}
          <Link to="/quickbooks" className="underline">
            QuickBooks
          </Link>{" "}
          page.
        </p>

        <div className="rounded-md border p-4">
          <div className="font-medium">Connection</div>
          {!s.keysSet ? (
            <p className="mt-1 text-muted-foreground">The QuickBooks app keys are not set on this server (QBO_CLIENT_ID / QBO_CLIENT_SECRET), so it can't connect yet.</p>
          ) : conn ? (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
              <span>
                Connected to <b>{conn.company || "the company"}</b>
                {conn.environment === "sandbox" ? " (sandbox test company)" : ""} by {conn.connectedBy || "—"}, {new Date(conn.connectedAt).toLocaleString()}.
                {conn.lastError && <span className="block text-destructive">{conn.lastError}: press Connect again.</span>}
              </span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={connect}>
                  Connect again
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => window.confirm("Disconnect QuickBooks? The payments already read stay listed; dates already written stay.") && run(() => quickbooksApi.disconnect(), "QuickBooks disconnected")}
                >
                  Disconnect
                </Button>
              </span>
            </div>
          ) : (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground">
                Not connected. Connect opens QuickBooks to sign in and pick the company ({s.environment === "sandbox" ? "sandbox test companies on this server" : "the real company"}).
              </span>
              <Button size="sm" disabled={busy} onClick={connect}>
                Connect QuickBooks
              </Button>
            </div>
          )}
        </div>

        <div className="flex items-start justify-between gap-4 rounded-md border p-4">
          <div>
            <div className="font-medium">Write payment dates from QuickBooks</div>
            <p className="mt-1 text-muted-foreground">
              On: a payment that counts fills a blank date we paid for the car / date the dealer paid us, and keeps a date it set up to date (taking it off if the
              payment is voided). A date set by hand, by the spreadsheet or another app is never replaced; those are listed To check. Off: nothing is written, the
              QuickBooks page shows what would happen.
            </p>
          </div>
          <Button
            size="sm"
            variant={s.writeDates ? "outline" : "default"}
            disabled={busy}
            onClick={() => run(() => quickbooksApi.save({ writeDates: !s.writeDates }), s.writeDates ? "QuickBooks dates are no longer written (dates already written stay)" : "QuickBooks payment dates are written")}
          >
            {s.writeDates ? "Turn off" : "Turn on"}
          </Button>
        </div>

        <div className="flex flex-wrap items-end gap-3 rounded-md border p-4">
          <label className="flex flex-col gap-1">
            <span className="font-medium">Pull every (minutes, 0 = off)</span>
            <Input className="h-8 w-28" type="number" min={0} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">Look back (days)</span>
            <Input className="h-8 w-28" type="number" min={7} max={730} value={days} onChange={(e) => setDays(e.target.value)} />
          </label>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || (Number(minutes) === s.pullMinutes && Number(days) === s.lookbackDays)}
            onClick={() => run(() => quickbooksApi.save({ pullMinutes: Number(minutes), lookbackDays: Number(days) }), "QuickBooks timing saved")}
          >
            Save
          </Button>
          <span className="text-xs text-muted-foreground">Each pull reads the payments dated in the last {s.lookbackDays} days.</span>
        </div>

        <div className="rounded-md border p-4">
          <div className="font-medium">Accounts that mean "we paid a seller for a car"</div>
          <p className="mt-1 text-muted-foreground">
            Pick the account the car itself is booked to when it is bought (usually vehicle inventory, e.g. "Inventory - Vehicles", or a vehicle cost of goods sold account); not the bank or card it is paid from. Money out on one of these accounts that names a car counts as paying its seller. With none picked, a payment counts only when its amount is the car's
            purchase price. Money out on any other account (recon, transport, fees) is left alone. Now:{" "}
            {s.sellerAccounts.length ? s.sellerAccounts.map((a) => a.name).join(", ") : "none picked"}.
          </p>
          {conn && accounts === null && (
            <Button size="sm" variant="outline" className="mt-2" disabled={busy} onClick={loadAccounts}>
              Choose accounts
            </Button>
          )}
          {accounts !== null && (
            <div className="mt-3 flex flex-col gap-2">
              <Input className="h-8 w-64" placeholder="Filter by name or type" value={filter} onChange={(e) => setFilter(e.target.value)} />
              <div className="max-h-72 overflow-y-auto rounded border p-2">
                {shown.map((a) => (
                  <label key={a.id} className="flex items-center gap-2 py-0.5">
                    <input
                      type="checkbox"
                      checked={picked.has(a.id)}
                      onChange={(e) => {
                        const next = new Map(picked);
                        if (e.target.checked) next.set(a.id, a.name);
                        else next.delete(a.id);
                        setPicked(next);
                      }}
                    />
                    <span>{a.name}</span>
                    <span className="text-xs text-muted-foreground">{a.type}</span>
                  </label>
                ))}
                {shown.length === 0 && <p className="text-muted-foreground">No account matches.</p>}
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await quickbooksApi.save({ sellerAccounts: [...picked].map(([id, name]) => ({ id, name })) });
                      setAccounts(null);
                    }, `Seller-payment accounts: ${picked.size || "none"}`)
                  }
                >
                  Save accounts ({picked.size})
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAccounts(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">Callback address to enter on the Intuit app: {s.redirectUri}</p>
      </CardContent>
    </Card>
  );
}
