import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { payrollRunsApi, LANE_LABEL, type Lane } from "@/lib/payrollRunsApi";

// A bonus for someone with no car on this run (Michael 2026-12-09): a pay sheet only appears for people with cars due,
// so without this a person owed only a bonus could not be paid. Anyone current on People can be picked; they need no
// login. Once added, their pay sheet appears on the run with the bonus, like any other.
export default function BonusForSomeoneElse({ lane, onSheet, onAdded }: { lane: Lane; onSheet: Set<string>; onAdded: () => void }) {
  const { toast } = useToast();
  const [people, setPeople] = useState<{ name: string; key: string }[] | null>(null);
  const [who, setWho] = useState("");
  const [amt, setAmt] = useState("");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    payrollRunsApi
      .people()
      .then(setPeople)
      .catch(() => setPeople([]));
  }, []);

  const choices = useMemo(() => (people ?? []).filter((p) => !onSheet.has(p.key)), [people, onSheet]);

  async function add() {
    const amount = Number(amt.replace(/[$,]/g, ""));
    if (!who) return toast({ variant: "destructive", title: "Pick who the bonus is for" });
    if (!(amount > 0)) return toast({ variant: "destructive", title: "Enter the bonus amount" });
    if (!why.trim()) return toast({ variant: "destructive", title: "Say what the bonus is for — it prints on the sheet" });
    setBusy(true);
    try {
      await payrollRunsApi.addAdjustment({ lane, staff_id: who, kind: "bonus", amount, reason: why.trim() });
      toast({ title: "Bonus added", description: `${who} now has a pay sheet on this run.` });
      setWho("");
      setAmt("");
      setWhy("");
      onAdded();
    } catch (e) {
      toast({ variant: "destructive", title: "Bonus not added", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-semibold">Add a bonus for someone not on this run</CardTitle>
        <p className="text-xs text-muted-foreground">
          For someone with no car due on this {LANE_LABEL[lane].toLowerCase()} run who is owed a bonus. Pick them from People (they don't need a Stock Data login). Their
          pay sheet then appears above with the bonus, and needs payment details like any other. Someone not on the list is added on People first.
        </p>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-2">
        <select className="h-9 min-w-56 rounded-md border bg-background px-2 text-sm" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Who">
          <option value="">{people === null ? "Loading…" : "Pick a person"}</option>
          {choices.map((p) => (
            <option key={p.key} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
        <Input className="h-9 w-28" placeholder="$ amount" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label="Amount" />
        <Input className="h-9 w-72" placeholder="What it is for (prints on the sheet)" value={why} onChange={(e) => setWhy(e.target.value)} aria-label="What it is for" />
        <Button size="sm" className="h-9" disabled={busy} onClick={add}>
          Add bonus
        </Button>
      </CardContent>
    </Card>
  );
}
