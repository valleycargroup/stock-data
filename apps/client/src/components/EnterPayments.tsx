import { useEffect, useState } from "react";
import { Check, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { KeptReason } from "@/components/QuickReasons";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";

// "Enter payments" on the payment Sheet views (Recon, Transport, Payroll, Dealers): off, the page is a plain list; on,
// the tick boxes and payment boxes show. Whoever may enter payments finds it the way they left it, on any computer.
export type PaymentArea = "recon" | "transport" | "payroll" | "dealers";

let known: { userId: string; on: Promise<Set<PaymentArea>> } | null = null; // read once per person, for all four pages
let saving: Promise<unknown> = Promise.resolve(); // one at a time, so the last press is the one kept

export function useEnteringPayments(area: PaymentArea, mayPay: boolean) {
  const { user } = useAuth();
  const { toast } = useToast();
  const userId = user?.id;
  const [on, setOn] = useState<boolean | null>(null);

  useEffect(() => {
    if (!mayPay || !userId) return;
    if (known?.userId !== userId) {
      const mine = { userId, on: api.get<{ data: PaymentArea[] }>("/api/my-settings/entering-payments").then((r) => new Set(r.data.data)) };
      known = mine;
      mine.on.catch(() => {
        if (known === mine) known = null; // ask again next time
      });
    }
    let live = true;
    known.on.then((s) => live && setOn(s.has(area)), () => live && setOn(false));
    return () => {
      live = false;
    };
  }, [area, mayPay, userId]);

  function change(next: boolean) {
    setOn(next);
    void known?.on.then((s) => (next ? s.add(area) : s.delete(area)), () => undefined);
    saving = saving
      .then(() => api.put(`/api/my-settings/entering-payments/${area}`, { on: next }))
      .catch(() => toast({ variant: "destructive", title: "Your setting was not saved", description: "Payments are not affected. This page may open differently next time." }));
  }
  return { ready: !mayPay || on !== null, on: mayPay && on === true, change };
}

export function EnterPaymentsButton({ on, ready, unsaved, onChange }: { on: boolean; ready: boolean; unsaved: boolean; onChange: (on: boolean) => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button type="button" size="sm" className="ml-auto" variant={on ? "default" : "outline"} aria-pressed={on} disabled={!ready} onClick={() => (on && unsaved ? setAsking(true) : onChange(!on))}>
        {on ? <Check className="h-4 w-4" /> : <Pencil className="h-4 w-4" />} {on ? "Done" : "Enter payments"}
      </Button>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Some of what you typed is not saved</DialogTitle>
            <DialogDescription>Go back and press Save on it, or leave it out.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => (setAsking(false), onChange(false))}>
              Leave it out
            </Button>
            <Button onClick={() => setAsking(false)}>Go back</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function EnterPaymentsNote({ what, reason, onStopReason }: { what: string; reason: string | null; onStopReason: () => void }) {
  return (
    <p className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
      <strong>Entering payments is on.</strong> Type {what} and press Save. Amounts and names can't be changed here.
      {reason && <KeptReason reason={reason} onStop={onStopReason} />}
    </p>
  );
}
