import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { bcBoardApi, type EntryCar } from "@/lib/buyCenterApi";
import { bookConfigNow, isBuyCenter } from "@/lib/bookConfig";

// Typing in a single Buy Center commission (Darren's 4 Sept prototype had this in the browser only; VB-817).
// Saved as an ordinary Buy Center commission line, so Payroll counts it, with who added it. The
// BUY_CENTER_COMM upload leaves it alone.
// carQuery: opened from a car's page, the car is looked up straight away (Darren's "add a Buy Center
// commission" on the car card).
const BcEntryDialog = ({ open, onClose, onSaved, person: presetPerson, carQuery }: { open: boolean; onClose: () => void; onSaved: () => void; person?: string; carQuery?: string }) => {
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [matches, setMatches] = useState<EntryCar[] | null>(null);
  const [car, setCar] = useState<EntryCar | null>(null);
  const [person, setPerson] = useState(presetPerson || "");
  const [amount, setAmount] = useState("");
  const [paidAt, setPaidAt] = useState("");
  const [note, setNote] = useState("");
  const [names, setNames] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setQ(carQuery || "");
    setMatches(null);
    setCar(null);
    if (carQuery) {
      bcBoardApi
        .findCar(carQuery)
        .then((m) => {
          setMatches(m);
          if (m.length === 1) setCar(m[0]);
        })
        .catch(() => undefined);
    }
    setPerson(presetPerson || "");
    setAmount("");
    setPaidAt("");
    setNote("");
    setError(null);
    bcBoardApi.names().then(setNames).catch(() => setNames([]));
  }, [open, presetPerson, carQuery]);

  async function find() {
    setError(null);
    setCar(null);
    try {
      const m = await bcBoardApi.findCar(q);
      setMatches(m);
      if (m.length === 1) setCar(m[0]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to find the car");
    }
  }

  async function save() {
    setError(null);
    const n = Number(amount.replace(/[$,]/g, ""));
    if (!car) return setError("Find and pick the car first.");
    if (person.trim().length < 2) return setError("Enter the person's name.");
    if (!Number.isFinite(n) || n === 0) return setError("Enter an amount other than zero.");
    setSaving(true);
    try {
      const r = await bcBoardApi.addEntry({ vehicleId: car.id, person: person.trim(), amount: n, paidAt: paidAt || null, note: note.trim() || null });
      toast({ title: "Commission saved", description: `$${n.toLocaleString()} for ${r.person} on ${car.stock_number || car.vin}.` });
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a Buy Center commission</DialogTitle>
          <DialogDescription>One line, typed in by hand. It is saved with your name and counted in Payroll (due once we have paid for the car).</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="bc-car">Car: VIN, stock # or last six</Label>
            <div className="flex gap-2">
              <Input id="bc-car" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && find()} />
              <Button type="button" variant="outline" onClick={find} disabled={!q.trim()}>
                Find
              </Button>
            </div>
            {matches && matches.length === 0 && <p className="text-xs text-destructive">No car in the book matches that.</p>}
            {matches && matches.length > 1 && (
              <div className="flex flex-col gap-1">
                {matches.map((m) => (
                  <button key={m.id} type="button" onClick={() => setCar(m)} className={`rounded border px-2 py-1 text-left text-xs ${car?.id === m.id ? "border-primary" : ""}`}>
                    {m.vin} · {m.stock_number || "—"} · {m.channel || "—"}
                  </button>
                ))}
              </div>
            )}
            {car && (
              <p className="text-xs text-muted-foreground">
                {car.vin} · stock {car.stock_number || "—"} · {car.channel || "no channel"} · bought {car.purchase_date || "—"}
                {car.channel && !isBuyCenter(bookConfigNow(), car.channel) ? " · not a Buy Center channel car" : ""}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="bc-person">Person</Label>
            <Input id="bc-person" list="bc-names" value={person} onChange={(e) => setPerson(e.target.value)} />
            <datalist id="bc-names">
              {names.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="bc-amount">Amount</Label>
              <Input id="bc-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="bc-paid">Paid on (leave blank if not paid yet)</Label>
              <Input id="bc-paid" type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="bc-note">Note (optional)</Label>
            <Textarea id="bc-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save commission"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default BcEntryDialog;
