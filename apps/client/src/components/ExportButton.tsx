import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { api, can } from "@/lib/api";

// Export one of Darren's sheets (server lib/sheetExports.ts) in the shape its Import button reads, so it can be
// worked on in a spreadsheet and uploaded again. Shown only to people with the sheet's "Export …" permission
// (Settings > Access); the server checks it too.
interface ExportButtonProps {
  sheet: string; // the export's key, e.g. "pdi"
  tab: string; // the sheet's name on the button, e.g. "PDI"
  permission: string;
}

async function blobMessage(error: unknown): Promise<string | undefined> {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (data instanceof Blob) {
    try {
      const body = JSON.parse(await data.text());
      if (typeof body?.message === "string") return body.message;
    } catch {
      /* not JSON */
    }
  }
  return error instanceof Error ? error.message : undefined;
}

export default function ExportButton({ sheet, tab, permission }: ExportButtonProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  if (!can(user, permission)) return null;

  async function download() {
    setBusy(true);
    try {
      const res = await api.post(`/api/exports/${sheet}`, null, { responseType: "blob" });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${tab}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      const rows = Number(res.headers["x-row-count"] ?? NaN);
      toast({ title: `${tab} exported`, description: Number.isFinite(rows) ? `${rows.toLocaleString()} ${rows === 1 ? "row" : "rows"}` : undefined });
    } catch (error) {
      toast({ variant: "destructive", title: `${tab} export failed`, description: await blobMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={download} disabled={busy}>
      <Download className="h-4 w-4" />
      {busy ? "Exporting…" : `Export ${tab}`}
    </Button>
  );
}
