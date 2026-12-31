import { useState } from "react";
import axios, { type AxiosResponse } from "axios";
import DangerConfirm, { type DangerImpact } from "@/components/DangerConfirm";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";

// Book setup changes (Settings > Book setup and the change log's Restore). The server works out what a change
// does to the cars in the book and refuses one that affects any car (409, with the impact) until the exact word
// and a reason come with it (apps/server/src/lib/bookConfigChanges.ts). This hook sends the change; on a 409 it
// opens the shared DangerConfirm with the server's own numbers and sends it again with the word and the reason.
// A change that affects no car saves straight away, with "No cars affected" in the message.

type Extra = { confirm: string; reason: string };
interface Pending {
  title: string;
  action: string;
  word: string;
  impact: DangerImpact;
  done: string;
  send: (extra: Extra) => Promise<AxiosResponse>;
}
interface Guarded {
  impact: DangerImpact & { cars: number };
  guarded: boolean;
  word: string;
}
export interface GuardedChange {
  title: string; // dialog title, e.g. 'Rename the channel "BC driveway"'
  action: string; // the red button, e.g. "Rename"
  done: string; // the "Saved" message
  send: (extra?: Extra) => Promise<AxiosResponse>;
}

const refusal = (e: unknown): Guarded | null => {
  if (!axios.isAxiosError(e) || e.response?.status !== 409) return null;
  const d = e.response.data?.data;
  return d && d.impact && d.word ? (d as Guarded) : null;
};
const carsNote = (r: AxiosResponse | undefined) => {
  const cars = r?.data?.data?.impact?.cars;
  return cars === 0 ? " No cars affected." : cars ? ` ${Number(cars).toLocaleString()} car${cars === 1 ? "" : "s"} affected.` : "";
};

export function useBookGuard(onDone: () => void) {
  const { toast } = useToast();
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const failed = (e: unknown) => toast({ variant: "destructive", title: "Could not save", description: e instanceof Error ? e.message : undefined });
  const open = (c: GuardedChange, g: Guarded) => setPending({ title: c.title, action: c.action, word: g.word, impact: g.impact, done: c.done, send: (x) => c.send(x) });

  // send it; a refusal opens the warning
  async function run(c: GuardedChange): Promise<boolean> {
    setBusy(true);
    try {
      const r = await c.send();
      toast({ title: "Saved", description: `${c.done}.${carsNote(r)}` });
      onDone();
      return true;
    } catch (e) {
      const g = refusal(e);
      if (g) open(c, g);
      else failed(e);
      return false;
    } finally {
      setBusy(false);
    }
  }

  // ask the server first (resets and restores): the warning when cars are affected, a plain question when not
  async function runAfterPreview(c: GuardedChange, preview: { action: string; id?: string; body?: unknown }, question: string) {
    setBusy(true);
    let g: Guarded;
    try {
      g = (await api.post("/api/settings/book/preview", preview)).data.data as Guarded;
    } catch (e) {
      setBusy(false);
      failed(e);
      return;
    }
    setBusy(false);
    if (g.guarded) {
      open(c, g);
      return;
    }
    if (!window.confirm(`${question}\n\nNo cars affected.`)) return;
    await run(c);
  }

  async function confirmed(reason: string) {
    if (!pending) return;
    setBusy(true);
    try {
      const r = await pending.send({ confirm: pending.word, reason });
      toast({ title: "Saved", description: `${pending.done}.${carsNote(r)} The reason is in the change log.` });
      setPending(null);
      onDone();
    } catch (e) {
      const g = refusal(e);
      if (g) setPending({ ...pending, word: g.word, impact: g.impact }); // the book moved on: show the new numbers
      failed(e);
    } finally {
      setBusy(false);
    }
  }

  const dialog = (
    <DangerConfirm
      open={!!pending}
      title={pending?.title ?? ""}
      action={pending?.action ?? ""}
      confirmWord={pending?.word ?? ""}
      impact={pending?.impact ?? {}}
      busy={busy}
      onConfirm={(reason) => void confirmed(reason)}
      onCancel={() => setPending(null)}
    >
      <div className="mt-2 text-xs">The change log keeps who, when, why and what was there before; it can be put back from there with Restore.</div>
    </DangerConfirm>
  );

  return { run, runAfterPreview, busy, dialog };
}
