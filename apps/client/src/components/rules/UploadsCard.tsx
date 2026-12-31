import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import CsvUploadButton from "@/components/CsvUploadButton";
import ExportButton from "@/components/ExportButton";
import { deliveredApi, type DeliveredResult, type UploadRow } from "@/lib/bookExtrasApi";

// Rules & Data Check: Darren's DELIVERED sheet (deliveries the book has no date for) and "Every input, and when it
// was pulled" (his MANIFEST): each sheet, where it comes from, and when it was last uploaded here. Freshness is
// when a sheet was uploaded, never the dates inside it.

function describeDelivered(r: DeliveredResult): string {
  const parts = [
    `${r.rows} rows: ${r.dated} with a date, ${r.dateless} without.`,
    `${r.datesWritten} delivered dates filled in, ${r.flagged} cars marked delivered with no date${r.flagsCleared ? `, ${r.flagsCleared} no longer marked` : ""}.`,
    `${r.bookHasDate} already had a date in the book`,
    r.keptByOwner ? `${r.keptByOwner} kept (a person or Fleet Command set that date)` : "",
    `${r.notFound} not found${r.ambiguous ? `, ${r.ambiguous} matched more than one car` : ""}.`,
  ];
  return parts.filter(Boolean).join(" ");
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "not recorded");
const resultText = (r: Record<string, number> | null) =>
  r
    ? Object.entries(r)
        .slice(0, 4)
        .map(([k, v]) => `${k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()} ${v.toLocaleString()}`)
        .join(" · ")
    : "";

export default function UploadsCard({ onChanged }: { onChanged?: () => void }) {
  const [data, setData] = useState<{ rows: UploadRow[]; loggedSince: string | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    deliveredApi
      .uploads()
      .then(setData)
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  return (
    <Card data-testid="uploads-card">
      <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
        <CardTitle className="text-sm font-semibold text-muted-foreground">Every input, and when it was pulled</CardTitle>
        <div className="flex flex-wrap gap-2">
          <CsvUploadButton permission="rules.upload_delivered"
            label="Import DELIVERED"
            onUpload={deliveredApi.import}
            describeResult={describeDelivered}
            onSuccess={() => {
              load();
              onChanged?.();
            }}
          />
          <ExportButton sheet="delivered" tab="DELIVERED" permission="rules.export_delivered" />
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          The DELIVERED sheet lists cars that have left with no delivered date in the book. A date fills the car's delivered date unless Fleet Command or a person
          already set one; a row with no date marks the car "delivered, no date" (it counts as delivered, but the pay run waits for a date). Each upload replaces
          the last. The live feeds (CRM, Fleet Command, Auction) are on Settings &gt; Connections.
        </p>
        {failed ? (
          <p className="text-sm text-muted-foreground">Could not load the uploads.</p>
        ) : !data ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>File</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Uploaded on</TableHead>
                  <TableHead>Last uploaded</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead>What it did</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((r) => (
                  <TableRow key={r.file}>
                    <TableCell className="font-medium">{r.file}</TableCell>
                    <TableCell>{r.source}</TableCell>
                    <TableCell>{r.page}</TableCell>
                    <TableCell className={r.lastAt ? "" : "text-muted-foreground"}>
                      {when(r.lastAt)}
                      {r.fileName && <div className="text-xs text-muted-foreground">{r.fileName}</div>}
                    </TableCell>
                    <TableCell>{r.by ?? "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{resultText(r.result)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="text-xs text-muted-foreground">
              Uploads are recorded {data.loggedSince ? `since ${new Date(data.loggedSince).toLocaleDateString()}` : "from now on"}; "not recorded" means not uploaded
              since then. Only uploads that worked are listed.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
