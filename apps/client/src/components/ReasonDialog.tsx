import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// Asks for the reason a change needs; it goes in the car's History with the change
export default function ReasonDialog({ title, message, placeholder, busy, onCancel, onSave }: { title: string; message: string; placeholder: string; busy: boolean; onCancel: () => void; onSave: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  const ready = reason.trim().length >= 3;
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{message} The reason is kept in the car&apos;s History.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) onSave(reason.trim());
          }}
        >
          <Input autoFocus aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={placeholder} autoComplete="off" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onCancel}>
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
