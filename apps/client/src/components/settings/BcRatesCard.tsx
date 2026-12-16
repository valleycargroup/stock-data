import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";

// Settings > Book setup > Buy Center commission: the amount each role on a Buy Center car is paid, per kind of car
// (server lib/bcRates.ts). Used only while Book Rules "Buy Center commission lines from the CRM" is on.

type Role = "buyer" | "booker" | "searcher" | "agent";
type Kind = "regular" | "fleet" | "driveway";
interface Rate {
  role: Role;
  kind: Kind;
  amount: number;
  changedBy: string | null;
  changedAt: string | null;
}
const ROLES: { role: Role; label: string; note: string }[] = [
  { role: "buyer", label: "Buyer", note: "the CRM's buyer on the purchase" },
  { role: "booker", label: "Booker", note: "who booked the appointment" },
  { role: "searcher", label: "Searcher", note: "who found the car" },
  { role: "agent", label: "Agent", note: "the CRM's agent on the purchase" },
];
const KINDS: { kind: Kind; label: string }[] = [
  { kind: "regular", label: "BC regular" },
  { kind: "fleet", label: "BC fleet" },
  { kind: "driveway", label: "BC driveway" },
];
const key = (role: Role, kind: Kind) => `${role}:${kind}`;

export default function BcRatesCard() {
  const { toast } = useToast();
  const [rates, setRates] = useState<Rate[] | null>(null);
  const [starting, setStarting] = useState<Record<Role, number> | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .get<{ success: boolean; data: { rates: Rate[]; starting: Record<Role, number> } }>("/api/settings/bc-rates")
      .then((r) => {
        setRates(r.data.data.rates);
        setStarting(r.data.data.starting);
        setDraft(Object.fromEntries(r.data.data.rates.map((x) => [key(x.role, x.kind), String(x.amount)])));
      })
      .catch(() => toast({ variant: "destructive", title: "Failed to load the Buy Center commission amounts" }));
  }, [toast]);
  useEffect(load, [load]);

  if (!rates || !starting) return <Skeleton className="h-48 w-full" />;
  const saved = new Map(rates.map((r) => [key(r.role, r.kind), r.amount]));
  const changes = Object.entries(draft).filter(([k, v]) => v.trim() !== "" && Number(v) !== saved.get(k));
  const bad = Object.values(draft).some((v) => v.trim() === "" || !Number.isFinite(Number(v)) || Number(v) < 0);
  const last = rates.filter((r) => r.changedAt).sort((a, b) => (b.changedAt ?? "").localeCompare(a.changedAt ?? ""))[0];

  const save = async () => {
    setBusy(true);
    try {
      await api.put("/api/settings/bc-rates", {
        rates: changes.map(([k, v]) => {
          const [role, kind] = k.split(":") as [Role, Kind];
          return { role, kind, amount: Number(v) };
        }),
      });
      toast({ title: "Saved", description: `${changes.length} amount${changes.length === 1 ? "" : "s"} changed. Cars that already have their lines keep them.` });
      load();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not save", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">Buy Center commission</CardTitle>
        <p className="text-sm text-muted-foreground">
          What each person on a Buy Center car is paid, by their role on the CRM purchase. Used while{" "}
          <Link to="/settings?tab=decisions" className="underline">Book Rules &gt; Payroll</Link> "Buy Center commission lines from the CRM" is on: each
          car the CRM adds then gets one line per person at these amounts (one person in two roles as that page says). A change applies to cars added
          from then on; lines already made keep their amount, and any line can still be removed or typed by hand on Buy Center. The starting amounts
          follow the lines typed in the spreadsheet: buyer ${starting.buyer}, booker ${starting.booker}, searcher ${starting.searcher}, agent ${starting.agent}.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Role</TableHead>
              {KINDS.map((k) => (
                <TableHead key={k.kind} className="text-right">
                  {k.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {ROLES.map((r) => (
              <TableRow key={r.role}>
                <TableCell>
                  <div className="font-medium">{r.label}</div>
                  <div className="text-xs text-muted-foreground">{r.note}</div>
                </TableCell>
                {KINDS.map((k) => {
                  const kk = key(r.role, k.kind);
                  const changed = draft[kk] !== undefined && Number(draft[kk]) !== saved.get(kk);
                  return (
                    <TableCell key={k.kind} className="text-right">
                      <div className="ml-auto flex w-28 items-center gap-1">
                        <span className="text-muted-foreground">$</span>
                        <Input
                          aria-label={`${r.label}, ${k.label}`}
                          inputMode="decimal"
                          className={`h-8 text-right tabular-nums ${changed ? "border-orange-400" : ""}`}
                          value={draft[kk] ?? ""}
                          onChange={(e) => setDraft((d) => ({ ...d, [kk]: e.target.value }))}
                        />
                      </div>
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={busy || bad || !changes.length} onClick={save}>
            Save{changes.length ? ` (${changes.length})` : ""}
          </Button>
          {changes.length > 0 && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setDraft(Object.fromEntries(rates.map((x) => [key(x.role, x.kind), String(x.amount)])))}>
              Undo
            </Button>
          )}
          {bad && <span className="text-sm text-destructive">Every amount needs a number, $0 or more.</span>}
          {last && (
            <span className="text-xs text-muted-foreground">
              Last changed by {last.changedBy} on {new Date(last.changedAt as string).toLocaleDateString()}; every change is in the Change log tab.
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
