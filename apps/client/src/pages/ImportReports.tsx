import { useCallback, useEffect, useMemo, useState } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Link, useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  importReportsApi,
  type ImportReportKind,
  type ImportReportLine,
  type ImportReportSummary,
} from "@/lib/api";

// Upload History (Import Reports until 2027-01-01): each upload's list (every sheet) of what it did not take and why. Come back to it,
// download it to send to whoever keeps the sheet, and mark lines fixed once the sheet is corrected.

const KINDS: { kind: ImportReportKind; label: string; about: string }[] = [
  { kind: "skipped", label: "Rows not imported", about: "Whole rows the upload left out." },
  { kind: "unmatched", label: "Car not in the book", about: "The row's car (VIN or stock number) isn't in Stock Data, so it had nothing to attach to." },
  { kind: "unreadable", label: "Could not be read", about: "A date or amount the upload couldn't read; it was taken as blank." },
  { kind: "kept", label: "Not changed", about: "The sheet has a different value; Stock Data kept its own." },
  { kind: "blank", label: "Blank in the sheet", about: "The sheet's cell is empty; a blank never wipes what Stock Data has." },
];
const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const when = (iso: string) => new Date(iso).toLocaleString();

function ReportList() {
  const { toast } = useToast();
  const [reports, setReports] = useState<ImportReportSummary[] | null>(null);
  const [sheet, setSheet] = useState("");
  const sheets = useMemo(() => [...new Set((reports ?? []).map((r) => r.sheet))].sort(), [reports]);
  const shownReports = (reports ?? []).filter((r) => !sheet || r.sheet === sheet);
  useEffect(() => {
    importReportsApi
      .list()
      .then(setReports)
      .catch((e) => toast({ variant: "destructive", title: "Failed to load the upload history", description: e instanceof Error ? e.message : undefined }));
  }, [toast]);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Upload History</h1>
        <p className="text-sm text-muted-foreground">
          Nothing is uploaded here: each sheet has an Import button on its own page. This is every upload so far, with what it did not take and why. Open one to download it and send it on, and mark lines fixed once the sheet
          is corrected. You see the uploads of the sheets you may upload.
        </p>
      </div>
      {sheets.length > 1 && (
        <select className={`${selectClass} w-fit`} value={sheet} onChange={(e) => setSheet(e.target.value)} aria-label="Which sheet">
          <option value="">Every sheet</option>
          {sheets.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      )}
      <Card>
        <CardContent className="pt-4">
          {!reports ? (
            <Skeleton className="h-40 w-full" />
          ) : shownReports.length === 0 ? (
            <p className="text-sm text-muted-foreground">No uploads have been reported yet. A report is kept for every upload from now on.</p>
          ) : (
            <Paged rows={shownReports} size={50} resetKey={sheet}>
              {(page) => (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Uploaded</TableHead>
                      <TableHead>Sheet</TableHead>
                      <TableHead>By</TableHead>
                      <TableHead>File</TableHead>
                      <TableHead>Rows</TableHead>
                      {KINDS.map((k) => (
                        <TableHead key={k.kind}>{k.label}</TableHead>
                      ))}
                      <TableHead>Still to fix</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>
                          <Link to={`/import-reports/${r.id}`} className="underline">
                            {when(r.uploaded_at)}
                          </Link>
                        </TableCell>
                        <TableCell>
                          {r.sheet}
                          {r.page && <div className="text-xs text-muted-foreground">{r.page}</div>}
                        </TableCell>
                        <TableCell>{r.uploaded_by || "—"}</TableCell>
                        <TableCell>{r.file_name || "—"}</TableCell>
                        <TableCell>{r.raw_rows ?? "—"}</TableCell>
                        {KINDS.map((k) => (
                          <TableCell key={k.kind}>{r.counts?.[k.kind] ?? 0}</TableCell>
                        ))}
                        <TableCell className={r.open_lines ? "font-medium text-destructive" : undefined}>{r.open_lines}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Paged>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ReportDetail({ id }: { id: string }) {
  const { toast } = useToast();
  const [data, setData] = useState<{ report: ImportReportSummary; lines: ImportReportLine[] } | null>(null);
  const [kind, setKind] = useState<ImportReportKind | "all">("all");
  const [hideFixed, setHideFixed] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(() => {
    importReportsApi
      .get(id)
      .then(setData)
      .catch((e) => toast({ variant: "destructive", title: "Failed to load the report", description: e instanceof Error ? e.message : undefined }));
  }, [id, toast]);
  useEffect(load, [load]);

  const shown = useMemo(
    () => (data?.lines ?? []).filter((l) => (kind === "all" ? l.kind !== "blank" : l.kind === kind) && (!hideFixed || !l.fixed_at)),
    [data, kind, hideFixed],
  );

  async function download() {
    if (!data) return;
    try {
      const kinds: ImportReportKind[] = kind === "all" ? ["skipped", "unmatched", "unreadable", "kept"] : [kind];
      const blob = await importReportsApi.csv(id, kinds, hideFixed);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${data.report.sheet} import ${data.report.uploaded_at.slice(0, 10)} - not taken.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast({ variant: "destructive", title: "Download failed", description: e instanceof Error ? e.message : undefined });
    }
  }

  async function mark(line: ImportReportLine, fixed: boolean) {
    setBusy(line.id);
    try {
      await importReportsApi.setFixed(id, line.id, fixed);
      load();
    } catch (e) {
      toast({ variant: "destructive", title: "Failed to save", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  if (!data) return <Skeleton className="h-64 w-full" />;
  const { report } = data;
  const count = (k: ImportReportKind) => data.lines.filter((l) => l.kind === k).length;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link to="/import-reports" className="text-sm underline">
          ← Upload History
        </Link>
        <h1 className="text-2xl font-semibold">
          {report.sheet} Upload, {when(report.uploaded_at)}
        </h1>
        <p className="text-sm text-muted-foreground">
          {report.file_name || "File name not kept"} · by {report.uploaded_by || "unknown"} · {report.raw_rows ?? "?"} rows, {report.processed ?? "?"}{" "}
          taken{report.page ? ` · uploaded on ${report.page}` : ""}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {KINDS.map((k) => (
          <button
            key={k.kind}
            type="button"
            onClick={() => setKind(k.kind)}
            className={`rounded-md border p-3 text-left ${kind === k.kind ? "border-primary bg-primary/5" : ""}`}>
            <div className="text-sm font-semibold">
              {k.label}: {count(k.kind)}
            </div>
            <div className="text-xs text-muted-foreground">{k.about}</div>
          </button>
        ))}
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-sm font-semibold text-muted-foreground">
            {shown.length} line{shown.length === 1 ? "" : "s"}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <select className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as ImportReportKind | "all")} aria-label="Which lines">
              <option value="all">Everything to look at (not the blanks)</option>
              {KINDS.map((k) => (
                <option key={k.kind} value={k.kind}>
                  {k.label}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1 text-sm">
              <input type="checkbox" checked={hideFixed} onChange={(e) => setHideFixed(e.target.checked)} />
              Hide fixed
            </label>
            <Button size="sm" variant="outline" onClick={download}>
              Download to send
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing here.</p>
          ) : (
            <Paged rows={shown} size={100} resetKey={null}>
              {(page) => (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Row</TableHead>
                      <TableHead>VIN</TableHead>
                      <TableHead>Stock #</TableHead>
                      <TableHead>Column</TableHead>
                      <TableHead>In the sheet</TableHead>
                      <TableHead>In Stock Data</TableHead>
                      <TableHead>Why</TableHead>
                      <TableHead>Fixed</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.map((l) => (
                      <TableRow key={l.id} className={l.fixed_at ? "opacity-60" : undefined}>
                        <TableCell>{l.row_number ?? "—"}</TableCell>
                        <TableCell className="font-mono text-xs">{l.vin || "—"}</TableCell>
                        <TableCell>{l.stock || "—"}</TableCell>
                        <TableCell>{l.sheet_column || "—"}</TableCell>
                        <TableCell>{l.sheet_value ?? <span className="text-muted-foreground">blank</span>}</TableCell>
                        <TableCell>{l.book_value ?? "—"}</TableCell>
                        <TableCell className="max-w-md text-sm">{l.reason}</TableCell>
                        <TableCell>
                          <label className="flex items-center gap-1 text-xs" title={l.fixed_at ? `Marked fixed ${when(l.fixed_at)}${l.fixed_by ? ` by ${l.fixed_by}` : ""}` : undefined}>
                            <input type="checkbox" checked={!!l.fixed_at} disabled={busy === l.id} onChange={(e) => mark(l, e.target.checked)} />
                            {l.fixed_at ? `${l.fixed_by || ""}` : ""}
                          </label>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Paged>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

const ImportReports = () => {
  const { id } = useParams<{ id?: string }>();
  return id ? <ReportDetail id={id} /> : <ReportList />;
};

export default ImportReports;
