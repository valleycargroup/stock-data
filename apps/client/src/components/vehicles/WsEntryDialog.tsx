import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";

// Type in a wholesale commission on one car (seller or buyer side). One typed line per side: typing again changes it.

export type WsSide = "seller" | "buyer";

export default function WsEntryDialog({
  open,
  vehicleId,
  current,
  onClose,
  onSaved,
}: {
  open: boolean;
  vehicleId: string;
  // the car's unpaid line on each side now, to show what typing in replaces
  current: Partial<Record<WsSide, { person: string; amount: number; typed: boolean } | null>>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [side, setSide] = useState<WsSide>("seller");
  const [person, setPerson] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSide("seller");
    setNote("");
  }, [open]);

  // start from the line already on that side, if any
  useEffect(() => {
    const c = current[side];
    setPerson(c?.person ?? "");
    setAmount(c ? String(c.amount) : "");
  }, [side, current]);

  const now = current[side];
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ success: boolean; message?: string }>(`/api/vehicles/${vehicleId}/wholesale-commission`, {
        side,
        person,
        amount,
        note: note.trim() || null,
      });
      if (!r.data.success) throw new Error(r.data.message || "Could not save");
      toast({ title: `Wholesale ${side} commission saved` });
      onSaved();
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message || (e instanceof Error ? e.message : "Could not save");
      toast({ variant: "destructive", title: "Not saved", description: msg });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add wholesale commission</DialogTitle>
          <DialogDescription>
            The seller's or the buyer's commission on this car, typed in. It stays as typed: the rule from the apps never
            changes it. A buyer's commission can be negative on a car that lost money.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex gap-2">
            {(["seller", "buyer"] as const).map((s) => (
              <Button key={s} type="button" variant={side === s ? "default" : "outline"} onClick={() => setSide(s)}>
                {s === "seller" ? "Seller (sold it to the dealer)" : "Buyer (bought it for us)"}
              </Button>
            ))}
          </div>
          {now && (
            <p className="text-xs text-muted-foreground">
              This car already has {now.person} at ${now.amount.toLocaleString()} on this side{now.typed ? " (typed in)" : ""}. Saving replaces it.
            </p>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ws-person">Person</Label>
            <Input id="ws-person" value={person} onChange={(e) => setPerson(e.target.value)} placeholder="Name as on Payroll" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ws-amount">Amount ($)</Label>
            <Input id="ws-amount" type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 100" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ws-note">Note (optional)</Label>
            <Textarea id="ws-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why it was typed in" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy || person.trim().length < 2 || !amount || Number(amount) === 0}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
