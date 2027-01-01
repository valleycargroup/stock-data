import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { QuickReasons } from "@/components/QuickReasons";

interface Props {
  title: string;
  message: string;
  placeholder: string;
  busy: boolean;
  onCancel: () => void;
  onSave: (reason: string, keep: boolean) => void;
  quick?: readonly string[]; // reasons to pick with one click
  mayKeep?: boolean; // offer to use it for the next changes too, until editing is turned off
}

// Asks for the reason a change needs; it goes in the car's History with the change
export default function ReasonDialog({ title, message, placeholder, busy, onCancel, onSave, quick, mayKeep }: Props) {
  const [reason, setReason] = useState("");
  const [keep, setKeep] = useState(false);
  const ready = reason.trim().length >= 3;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{message} The reason is kept in the car&apos;s History.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !busy) onSave(reason.trim(), !!mayKeep && keep);
          }}
        >
          {quick && <QuickReasons reasons={quick} value={reason} onPick={setReason} />}
          <Input autoFocus aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={placeholder} autoComplete="off" />
          {mayKeep && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
              Use this reason until I press Done
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !ready}>
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
