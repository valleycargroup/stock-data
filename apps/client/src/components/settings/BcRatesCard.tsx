import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";

// Settings > Book setup > Buy Center commission: the amount each role on a Buy Center car is paid, per kind of car,
// the override paid on every car, and who is never paid (server lib/bcRates.ts). Used only while Book Rules "Buy
// Center commission lines from the CRM" is on.

type Role = "buyer" | "booker" | "searcher" | "agent" | "override";
type Kind = "regular" | "fleet" | "driveway";
interface Rate {
  role: Role;
  kind: Kind;
  amount: number;
  changedBy: string | null;
  changedAt: string | null;
}
interface View {
  rates: Rate[];
  starting: Record<Role, number>;
  override: { name: string | null; changedBy: string | null; changedAt: string | null };
  notPaid: { id: string; name: string }[];
  suggestNotPaid: { id: string; name: string; cars: number }[];
}
const ROLES: { role: Role; label: string; note: string }[] = [
  { role: "buyer", label: "Buyer", note: "the CRM's buyer on the purchase" },
  { role: "booker", label: "Booker", note: "who booked the appointment" },
  { role: "searcher", label: "Searcher", note: "who found the car (usually the booker)" },
  { role: "agent", label: "Agent", note: "the CRM's agent on the purchase" },
  { role: "override", label: "Override", note: "a manager's cut on every car, to the person named below" },
];
const KINDS: { kind: Kind; label: string }[] = [
  { kind: "regular", label: "BC regular" },
  { kind: "fleet", label: "BC fleet" },
  { kind: "driveway", label: "BC driveway" },
];
const key = (role: Role, kind: Kind) => `${role}:${kind}`;

export default function BcRatesCard() {
  const { toast } = useToast();
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [overrideName, setOverrideName] = useState("");
  const [busy, setBusy] = useState(false);
  // roles paid $0 on every kind of car are hidden until asked for (Michael 2026-12-15)
  const [showZero, setShowZero] = useState(false);

  const show = useCallback((v: View) => {
    setView(v);
    setDraft(Object.fromEntries(v.rates.map((x) => [key(x.role, x.kind), String(x.amount)])));
    setOverrideName(v.override.name ?? "");
  }, []);
  const load = useCallback(() => {
    api
      .get<{ success: boolean; data: View }>("/api/settings/bc-rates")
      .then((r) => show(r.data.data))
      .catch(() => toast({ variant: "destructive", title: "Failed to load the Buy Center commission amounts" }));
  }, [toast, show]);
  useEffect(load, [load]);

  if (!view) return <Skeleton className="h-48 w-full" />;
  const { rates, starting } = view;
  const saved = new Map(rates.map((r) => [key(r.role, r.kind), r.amount]));
  const changes = Object.entries(draft).filter(([k, v]) => v.trim() !== "" && Number(v) !== saved.get(k));
  const overrideChanged = overrideName.trim().toUpperCase() !== (view.override.name ?? "");
  const count = changes.length + (overrideChanged ? 1 : 0);
  const bad = Object.values(draft).some((v) => v.trim() === "" || !Number.isFinite(Number(v)) || Number(v) < 0);
  const zeroRoles = ROLES.filter((r) => KINDS.every((k) => saved.get(key(r.role, k.kind)) === 0)).map((r) => r.role);
  const shownRoles = ROLES.filter((r) => showZero || !zeroRoles.includes(r.role));
  const last = [...rates, { changedBy: view.override.changedBy, changedAt: view.override.changedAt }]
    .filter((r) => r.changedAt)
    .sort((a, b) => (b.changedAt ?? "").localeCompare(a.changedAt ?? ""))[0];

  const save = async () => {
    setBusy(true);
    try {
      const r = await api.put<{ success: boolean; data: View }>("/api/settings/bc-rates", {
        rates: changes.map(([k, v]) => {
          const [role, kind] = k.split(":") as [Role, Kind];
          return { role, kind, amount: Number(v) };
        }),
        ...(overrideChanged ? { override: overrideName.trim() || null } : {}),
      });
      toast({ title: "Saved", description: `${count} change${count === 1 ? "" : "s"}. Cars that already have their lines keep them.` });
      show(r.data.data);
    } catch (e) {
      toast({ variant: "destructive", title: "Could not save", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };
  const markNotPaid = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ success: boolean; data: View }>("/api/settings/bc-rates/not-paid", { personIds: view.suggestNotPaid.map((p) => p.id) });
      toast({ title: "Saved", description: `${view.suggestNotPaid.length} people are now not paid Buy Center commission (People shows it on each).` });
      show(r.data.data);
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
          What each person on a Buy Center car (buying a car from the public) is paid, by their role on the CRM purchase. Wholesale buyer and seller
          commissions on Auction sales are worked out separately and are not set here. Used while{" "}
          <Link to="/settings?tab=decisions" className="underline">Book Rules &gt; Payroll</Link> "Buy Center commission lines from the CRM" is on: each
          car the CRM adds then gets its lines once. A change applies to cars added from then on; lines already made keep their amount, and any line can
          still be removed or typed by hand on Buy Center.
        </p>
        <ul className="ml-5 list-disc text-sm text-muted-foreground">
          <li>One person in two roles (a buyer who also booked) gets both amounts added up, or the larger only, as Book Rules &gt; Payroll says.</li>
          <li>
            Someone not paid Buy Center commission (the tick on their{" "}
            <Link to="/people" className="underline">People</Link> page) gets no line; a booker's amount then goes to the buyer.
          </li>
          <li>
            The override is a manager's cut: one person paid on every car, whoever bought it. It is paid on top and takes nothing
            from the buyer or the booker; it overrides nothing. Leave the name empty for no override line.
          </li>
          <li>
            The starting amounts are how the spreadsheet's typed lines were paid: buyer ${starting.buyer} and booker ${starting.booker} ($
            {starting.buyer + starting.booker} to a buyer who booked it or whose booker is not paid), searcher and agent ${starting.searcher}, override $
            {starting.override}. Extras typed in the sheet on some cars (an extra $25, a second $100) are still typed by hand.
          </li>
        </ul>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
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
            {shownRoles.map((r) => (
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
        {zeroRoles.length > 0 && (
          <div>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setShowZero((v) => !v)}>
              {showZero
                ? `Hide the roles paid $0 (${ROLES.filter((r) => zeroRoles.includes(r.role)).map((r) => r.label).join(", ")})`
                : `Show the ${zeroRoles.length} role${zeroRoles.length === 1 ? "" : "s"} paid $0 (${ROLES.filter((r) => zeroRoles.includes(r.role)).map((r) => r.label).join(", ")})`}
            </Button>
          </div>
        )}
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">Override paid to</span>
          <Input
            aria-label="Override paid to"
            className={`h-8 w-64 ${overrideChanged ? "border-orange-400" : ""}`}
            placeholder="Nobody"
            value={overrideName}
            onChange={(e) => setOverrideName(e.target.value)}
          />
          <span className="text-xs text-muted-foreground">the name as on People; empty = no override line</span>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={busy || bad || !count} onClick={save}>
            Save{count ? ` (${count})` : ""}
          </Button>
          {count > 0 && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => show(view)}>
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

        <div className="rounded-md border p-3 text-sm">
          <div className="font-medium">Not paid Buy Center commission ({view.notPaid.length})</div>
          {view.notPaid.length ? (
            <p className="text-muted-foreground">{view.notPaid.map((p) => p.name).join(", ")}</p>
          ) : (
            <p className="text-muted-foreground">Nobody yet: everyone on People is paid. Untick someone on their People page.</p>
          )}
          {view.suggestNotPaid.length > 0 && (
            <div className="mt-2 flex flex-col gap-2">
              <p>
                The book's typed lines never paid these people on the cars the CRM names them as buyer or booker (3 or more cars each):{" "}
                {view.suggestNotPaid.map((p) => `${p.name} (${p.cars})`).join(", ")}.
              </p>
              <div>
                <Button size="sm" variant="outline" disabled={busy} onClick={markNotPaid}>
                  Mark these {view.suggestNotPaid.length} as not paid
                </Button>
              </div>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
