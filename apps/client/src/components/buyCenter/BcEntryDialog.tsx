import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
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
  // the amount follows the rate table until someone types one
  const amountTyped = useRef(false);
  // picking a car fills in the buyer the CRM names on it, unless a person is already typed
  const pick = (c: EntryCar) => {
    setCar(c);
    if (c.crm_buyer) setPerson((p) => (p.trim() ? p : (c.crm_buyer as string)));
  };
  const shownNames = names.filter((n) => !person.trim() || n.toLowerCase().includes(person.trim().toLowerCase())).slice(0, 8);
  const exact = names.some((n) => n.toLowerCase() === person.trim().toLowerCase());
  // what the rate table (Settings > Book setup > Buy Center commission) pays this person on this car
  const rateLines = car?.rate_lines ?? [];
  const rateLine = rateLines.find((l) => l.person.toLowerCase() === person.trim().toLowerCase()) ?? null;
  const already = (car?.existing_lines ?? []).filter((l) => l.person.toLowerCase() === person.trim().toLowerCase());
  // the person's unpaid line typed in by hand: saving updates it, unless "add another" is ticked
  const toUpdate = already.find((l) => l.typed && !l.paid) ?? null;
  const [addAnother, setAddAnother] = useState(false);
  useEffect(() => {
    if (amountTyped.current || !car) return;
    setAmount(rateLine ? String(rateLine.amount) : "");
  }, [car, rateLine]);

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
          if (m.length === 1) pick(m[0]);
        })
        .catch(() => undefined);
    }
    setPerson(presetPerson || "");
    setAmount("");
    setAddAnother(false);
    amountTyped.current = false;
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
      if (m.length === 1) pick(m[0]);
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
      const r = await bcBoardApi.addEntry({ vehicleId: car.id, person: person.trim(), amount: n, paidAt: paidAt || null, note: note.trim() || null, addAnother });
      toast({
        title: r.updated ? "Commission updated" : "Commission saved",
        description: r.updated
          ? `${r.person} on ${car.stock_number || car.vin}: ${r.updated.from.toLocaleString()} → ${n.toLocaleString()}.`
          : `${n.toLocaleString()} for ${r.person} on ${car.stock_number || car.vin}.`,
      });
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  // every line the rate table gives the car, in one go (each saved as its own typed line)
  async function saveAll() {
    setError(null);
    if (!car || !rateLines.length) return;
    setSaving(true);
    let done = 0;
    try {
      for (const l of rateLines) {
        await bcBoardApi.addEntry({ vehicleId: car.id, person: l.person, amount: l.amount, paidAt: paidAt || null, note: note.trim() || `${l.parts.join(" + ")} (rate table)` });
        done += 1;
      }
      toast({
        title: `${done} commission line${done === 1 ? "" : "s"} saved`,
        description: rateLines.map((l) => `${l.person} ${l.amount.toLocaleString()}`).join(", ") + ` on ${car.stock_number || car.vin}.`,
      });
      onSaved();
      onClose();
    } catch (e) {
      setError(`${done ? `${done} of ${rateLines.length} saved, then: ` : ""}${e instanceof Error ? e.message : "Failed to save"}`);
      if (done) onSaved();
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
                  <button key={m.id} type="button" onClick={() => pick(m)} className={`rounded border px-2 py-1 text-left text-xs ${car?.id === m.id ? "border-primary" : ""}`}>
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
            <Label htmlFor="bc-person">Person (who gets this line)</Label>
            <Input id="bc-person" placeholder="Type to search names" autoComplete="off" value={person} onChange={(e) => setPerson(e.target.value)} />
            {!exact && shownNames.length > 0 && (
              <div className="flex max-h-40 flex-col overflow-y-auto rounded-md border">
                {shownNames.map((n) => (
                  <button key={n} type="button" onClick={() => setPerson(n)} className="px-3 py-1.5 text-left text-sm hover:bg-muted">
                    {n}
                  </button>
                ))}
              </div>
            )}
            {car && (car.crm_people?.length ?? 0) > 0 && (
              <p className="text-xs text-muted-foreground">
                In the CRM on this car:{" "}
                {Object.entries(
                  (car.crm_people ?? []).reduce<Record<string, string[]>>((acc, p) => {
                    (acc[p.name] ??= []).push(p.role.charAt(0).toUpperCase() + p.role.slice(1));
                    return acc;
                  }, {}),
                )
                  .map(([name, roles]) => `${name} (${roles.join(", ")})`)
                  .join(" · ")}
              </p>
            )}
            {person.trim().length > 1 && !exact && shownNames.length === 0 && (
              <p className="text-xs text-amber-600">Not a name we know yet: check the spelling, or it is saved as a new name.</p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="bc-amount">Amount</Label>
              <Input
                id="bc-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => {
                  amountTyped.current = true;
                  setAmount(e.target.value);
                }}
              />
              {car && rateLines.length > 0 && !rateLine && person.trim().length > 1 && (
                <p className="text-xs text-amber-600">The rate table pays {person.trim()} nothing on this car.</p>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="bc-paid">Paid on (leave blank if not paid yet)</Label>
              <Input id="bc-paid" type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
            </div>
          </div>
          {already.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <p>
                {person.trim()} already has {already.length === 1 ? "a Buy Center line" : `${already.length} Buy Center lines`} on this car:{" "}
                {already.map((l) => `$${l.amount.toLocaleString()}${l.paid ? " (paid)" : l.typed ? "" : " (from the upload)"}`).join(", ")}.{" "}
                {toUpdate && !addAnother
                  ? `Saving changes that line ($${toUpdate.amount.toLocaleString()}) to the amount below; it does not add another.`
                  : "Saving adds another line on top."}{" "}
                See them on{" "}
                <Link to={`/vehicles/${car!.id}`} onClick={onClose} className="underline">
                  the car's page
                </Link>{" "}
                or{" "}
                <Link to={`/buy-center/${encodeURIComponent(person.trim())}`} onClick={onClose} className="underline">
                  {person.trim()}'s Buy Center page
                </Link>
                .
              </p>
              {toUpdate && (
                <label className="mt-1 flex items-center gap-2">
                  <input type="checkbox" checked={addAnother} onChange={(e) => setAddAnother(e.target.checked)} />
                  Add it as an extra line on top instead (e.g. a bonus on this car)
                </label>
              )}
            </div>
          )}
          {car && rateLines.length > 0 && (
            <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
              <p className="mb-1 font-medium">What the rate table pays on this car ({car.channel})</p>
              <ul className="flex flex-col gap-0.5">
                {rateLines.map((l) => (
                  <li key={l.person}>
                    <button
                      type="button"
                      className="underline-offset-2 hover:underline"
                      onClick={() => {
                        amountTyped.current = false;
                        setPerson(l.person);
                      }}
                    >
                      {l.person}: ${l.amount.toLocaleString()}
                    </button>{" "}
                    <span className="text-muted-foreground">({l.parts.join(" + ")})</span>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-muted-foreground">
                Everyone the rate table pays on this car. Click a name to fill in that line (the amount can be changed).
              </p>
              {rateLines.length > 1 && (
                <Button type="button" size="sm" variant="outline" className="mt-2" onClick={saveAll} disabled={saving}>
                Save all {rateLines.length} line{rateLines.length === 1 ? "" : "s"} ($
                {rateLines.reduce((a, l) => a + l.amount, 0).toLocaleString()})
              </Button>
              )}
            </div>
          )}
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
            {saving ? "Saving…" : toUpdate && !addAnother ? "Update commission" : "Save commission"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default BcEntryDialog;
