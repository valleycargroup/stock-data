import { useState } from "react";
import axios from "axios";
import DangerConfirm from "@/components/DangerConfirm";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { accessApi, type AccessAction, type AccessPreview } from "@/lib/api";

// Every change in Settings > Access (and Restore of one from the change log). The server works out who would lose
// what (apps/server/src/lib/accessChanges.ts). A change that takes access away from someone who has it now goes
// through the shared warning (DangerConfirm: type the word, give a reason); any other change asks for the reason
// only. Every change is kept in the change log with who and why.

interface Pending {
  title: string;
  action: string; // the button
  done: string; // the "Saved" message
  preview: AccessPreview;
  send: (extra: { reason: string; confirm?: string }) => Promise<AccessPreview>;
  note?: string; // the small dialog's line in place of "Nobody loses access they have now." (Settings > Users)
  onSaved?: (saved: AccessPreview) => void; // e.g. show the temporary password (Settings > Users)
}

const refusal = (e: unknown): AccessPreview | null => {
  if (!axios.isAxiosError(e) || e.response?.status !== 409) return null;
  const d = e.response.data?.data;
  return d && d.impact && d.word ? (d as AccessPreview) : null;
};

export function useAccessChange(onDone: () => void) {
  const { toast } = useToast();
  const { refresh } = useAuth();
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");

  const failed = (e: unknown) => toast({ variant: "destructive", title: "Could not save", description: e instanceof Error ? e.message : undefined });

  async function start(title: string, action: string, done: string, preview: () => Promise<AccessPreview>, send: Pending["send"], more: Pick<Pending, "note" | "onSaved"> = {}) {
    setBusy(true);
    try {
      const p = await preview();
      setReason("");
      setPending({ title, action, done, preview: p, send, ...more });
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  }

  // a change: { type: "group_perm", ... } etc.
  const change = (a: AccessAction, title: string, action: string, done: string) =>
    start(title, action, done, () => accessApi.change(a, { preview: true }), (x) => accessApi.change(a, x));

  // Restore from the change log
  const restore = (changeId: string, title: string) =>
    start(title, "Restore", "Put back", () => accessApi.restore(changeId, { preview: true }), (x) => accessApi.restore(changeId, x));

  // any other change that goes through the same steps (Settings > Users: add, edit, reset password, turn off / on)
  const custom = (
    title: string,
    action: string,
    done: string,
    preview: () => Promise<AccessPreview>,
    send: Pending["send"],
    more: Pick<Pending, "note" | "onSaved"> = {},
  ) => start(title, action, done, preview, send, more);

  async function confirmed(why: string) {
    if (!pending) return;
    setBusy(true);
    try {
      const saved = await pending.send({ reason: why, confirm: pending.preview.guarded ? pending.preview.word : undefined });
      toast({ title: "Saved", description: `${pending.done}. The reason is in the change log.` });
      pending.onSaved?.(saved);
      setPending(null);
      onDone();
      void refresh(); // your own permissions may have changed
    } catch (e) {
      const g = refusal(e);
      if (g) setPending({ ...pending, preview: g }); // things moved on: show the new numbers
      failed(e);
    } finally {
      setBusy(false);
    }
  }

  const p = pending?.preview;
  const dialog = (
    <>
      <DangerConfirm
        open={!!pending && !!p?.guarded}
        title={pending?.title ?? ""}
        action={pending?.action ?? ""}
        confirmWord={p?.word ?? ""}
        impact={{ lines: [`${p?.impact.users ?? 0} ${p?.impact.users === 1 ? "person loses" : "people lose"} access they have now.`, ...(p?.impact.lines ?? [])] }}
        busy={busy}
        onConfirm={(why) => void confirmed(why)}
        onCancel={() => setPending(null)}
        description="This takes away access that people have now. Read who is affected before you go on."
        reasonPlaceholder="e.g. Moved to another team and no longer does this"
      >
        <div className="mt-2 text-xs">This changes people's access, not cars. The change log keeps who, when and why; Restore there puts it back.</div>
      </DangerConfirm>
      <Dialog open={!!pending && !p?.guarded} onOpenChange={(o) => !o && setPending(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{pending?.title}</DialogTitle>
            <DialogDescription>{pending?.note ?? "Nobody loses access they have now."}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 text-sm">
            {!!p?.impact.lines.length && (
              <div className="rounded-md border p-3">
                {p.impact.lines.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            )}
            <label className="flex flex-col gap-1">
              <span>Why (kept in the change log)</span>
              <Textarea id="access-change-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Michelle now does the title uploads" />
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPending(null)}>
                Cancel
              </Button>
              <Button disabled={busy || reason.trim().length < 5} onClick={() => void confirmed(reason.trim())}>
                {pending?.action}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );

  return { change, restore, custom, dialog, busy };
}
