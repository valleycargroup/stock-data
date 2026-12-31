import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";

// Screenshots on a test result: add with the button, by dropping a file, or by clicking the box and pasting
// (Ctrl+V) a screenshot you just took. Kept with the run; "Clear test data" never removes them.

interface Shot {
  id: string;
  filename: string;
  size: number;
  added_by: string | null;
  at: string;
}
const MAX = 5 * 1024 * 1024;

const ScreenshotsBox = ({ runId, caseId, onCount }: { runId: string; caseId: string; onCount?: (n: number) => void }) => {
  const [shots, setShots] = useState<Shot[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Shot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const r = await api.get<{ success: boolean; data: Shot[] }>(`/api/testing/runs/${runId}/screenshots`, { params: { caseId } });
    const list = r.data.data || [];
    setShots(list);
    onCount?.(list.length);
    // pictures need the sign-in, so they are fetched and shown from memory
    const next: Record<string, string> = {};
    for (const s of list) {
      const img = await api.get(`/api/testing/screenshots/${s.id}`, { responseType: "blob" });
      next[s.id] = URL.createObjectURL(img.data as Blob);
    }
    setUrls((old) => {
      Object.values(old).forEach((u) => URL.revokeObjectURL(u));
      return next;
    });
  }, [runId, caseId, onCount]);

  useEffect(() => {
    load().catch(() => setError("Couldn't load the screenshots"));
  }, [load]);
  useEffect(() => () => Object.values(urls).forEach((u) => URL.revokeObjectURL(u)), []); // eslint-disable-line react-hooks/exhaustive-deps

  async function add(files: File[]) {
    setError(null);
    const pics = files.filter((f) => f.type.startsWith("image/"));
    if (!pics.length) return setError("Only pictures can be added (PNG, JPG, GIF or WebP).");
    const big = pics.find((f) => f.size > MAX);
    if (big) return setError(`${big.name || "That picture"} is over 5 MB.`);
    setBusy(true);
    try {
      for (const f of pics) {
        const form = new FormData();
        form.append("caseId", caseId);
        form.append("file", f, f.name || `screenshot-${Date.now()}.png`);
        await api.post(`/api/testing/runs/${runId}/screenshots`, form);
      }
      await load();
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(msg || "Couldn't add the screenshot");
    } finally {
      setBusy(false);
    }
  }

  async function remove(s: Shot) {
    setBusy(true);
    try {
      await api.delete(`/api/testing/screenshots/${s.id}`);
      setOpen(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="text-sm font-medium">Screenshots</div>
      <div
        tabIndex={0}
        role="button"
        aria-label="Add a screenshot: click here and paste, or drop a picture"
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length) {
            e.preventDefault();
            void add(files);
          }
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void add(Array.from(e.dataTransfer.files));
        }}
        className="flex flex-wrap items-center gap-3 rounded-md border border-dashed p-3 text-sm text-muted-foreground focus:border-primary focus:outline-none"
      >
        {shots.map((s) => (
          <button key={s.id} type="button" onClick={() => setOpen(s)} className="overflow-hidden rounded border hover:border-primary" title={`${s.filename} (${Math.round(s.size / 1024)} KB)`}>
            {urls[s.id] ? <img src={urls[s.id]} alt={s.filename} className="h-20 w-32 object-cover" /> : <span className="block h-20 w-32" />}
          </button>
        ))}
        <span>
          {busy ? "Saving…" : "Click here and paste a screenshot (Ctrl+V), drop a picture here, or "}
          {!busy && (
            <Button type="button" size="sm" variant="outline" className="ml-1" onClick={() => fileRef.current?.click()}>
              Add screenshot
            </Button>
          )}
        </span>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            e.target.value = "";
            void add(files);
          }}
        />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[90vh] max-w-5xl overflow-auto">
          <DialogHeader>
            <DialogTitle>{open?.filename}</DialogTitle>
          </DialogHeader>
          {open && urls[open.id] && <img src={urls[open.id]} alt={open.filename} className="max-w-full" />}
          {open && (
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>
                Added {new Date(open.at).toLocaleString()}
                {open.added_by ? ` by ${open.added_by}` : ""}
              </span>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => remove(open)}>
                Remove
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ScreenshotsBox;
