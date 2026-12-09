import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { titleNotesApi, type TitleNote } from "@/lib/bookExtrasApi";

// A car's title updates from the TITLE_NOTES uploads, newest first. Each upload only adds to this list; the first
// row is the latest word on the title. A note here never changes the title status above (Darren's rule).
export default function TitleNotesHistory({ vehicleId }: { vehicleId: string }) {
  const [notes, setNotes] = useState<TitleNote[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    titleNotesApi
      .forCar(vehicleId)
      .then(setNotes)
      .catch(() => setFailed(true));
  }, [vehicleId]);

  return (
    <Card data-testid="title-notes-history">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-semibold text-muted-foreground">Title updates from the TITLE_NOTES sheet</CardTitle>
        <p className="text-xs text-muted-foreground">Newest first. Every upload adds to this list and nothing is overwritten. These never change the title status.</p>
      </CardHeader>
      <CardContent>
        {failed ? (
          <p className="text-sm text-muted-foreground">Could not load the title updates.</p>
        ) : !notes ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : notes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No title updates uploaded for this car.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>From</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Note</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {notes.map((n, i) => (
                <TableRow key={n.id}>
                  <TableCell className="whitespace-nowrap">
                    {n.note_date ?? "no date"}
                    {i === 0 && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs">latest</span>}
                  </TableCell>
                  <TableCell>{n.source ?? "—"}</TableCell>
                  <TableCell>{n.status ?? "—"}</TableCell>
                  <TableCell>{n.note ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
