import { useEffect, useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

// The one confirmation used before anything that removes, unlinks or renames something cars depend on
// (dealers, dealer names, channels, markets, channel rules, fleet accounts). Deliberately slow: it says
// exactly what will happen to which cars, the person must type the exact word shown, and give a reason,
// which is kept in the change log. Nothing like this ever happens without it.

export interface DangerImpact {
  cars?: number; // cars affected
  owed?: number; // money owed on those cars
  lines?: string[]; // anything else that changes, in plain words
}

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;

export default function DangerConfirm({
  open,
  title,
  action,
  confirmWord,
  impact,
  children,
  busy,
  onConfirm,
  onCancel,
  description = "This changes cars that are already linked. Read what will happen before you go on.",
  reasonPlaceholder = "e.g. Linked to the wrong store by mistake",
}: {
  open: boolean;
  title: string; // e.g. 'Unlink "JAY HATFIELD CHEV GMC PITTS"'
  action: string; // the button text, e.g. "Unlink"
  confirmWord: string; // what must be typed, e.g. the name being removed
  impact: DangerImpact;
  children?: ReactNode; // extra explanation
  busy?: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
  // the line under the title and the reason box's example; the defaults are for changes to cars (Settings > Access
  // and Users pass their own)
  description?: string;
  reasonPlaceholder?: string;
}) {
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (open) {
      setTyped("");
      setReason("");
    }
  }, [open]);
  const ok = typed.trim().toUpperCase() === confirmWord.trim().toUpperCase() && reason.trim().length >= 5;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-red-700 dark:text-red-400">⚠ {title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-sm">
          <div className="rounded-md border border-red-300 bg-red-50 p-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
            {impact.cars !== undefined && (
              <div className="font-semibold">
                {impact.cars.toLocaleString()} car{impact.cars === 1 ? "" : "s"} affected{impact.owed ? `, ${money(impact.owed)} still owed on them` : ""}.
              </div>
            )}
            {impact.lines?.map((l, i) => (
              <div key={i}>{l}</div>
            ))}
            {children}
          </div>
          <label className="flex flex-col gap-1">
            <span>
              Type <b className="font-mono">{confirmWord}</b> to confirm
            </span>
            <Input id="danger-confirm-word" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </label>
          <label className="flex flex-col gap-1">
            <span>Why (kept in the change log)</span>
            <Textarea id="danger-confirm-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder={reasonPlaceholder} />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={!ok || busy} onClick={() => onConfirm(reason.trim())}>
              {action}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
