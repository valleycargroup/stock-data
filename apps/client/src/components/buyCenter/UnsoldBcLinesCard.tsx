import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { bcBoardApi, type UnsoldBcLine } from "@/lib/buyCenterApi";
import { money } from "@/components/reps/CarListDialog";
import { Paged } from "@/components/layout/usePaged";

// Buy Center lines on cars not sold yet. The board above counts sold cars only, so without this a line typed in on a
// car still in stock could not be seen (or removed) from the Buy Center page (2026-12-15). Payroll pays a line once the
// car is paid for, sold or not.
const UnsoldBcLinesCard = ({ reloadKey, onChanged }: { reloadKey: unknown; onChanged: () => void }) => {
  const { toast } = useToast();
  const [lines, setLines] = useState<UnsoldBcLine[] | null>(null);

  function load() {
    return bcBoardApi
      .unsoldLines()
      .then(setLines)
      .catch((e) => toast({ variant: "destructive", title: "Failed to load the lines", description: e instanceof Error ? e.message : undefined }));
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  async function remove(id: string) {
    if (!window.confirm("Remove this commission line? Only lines typed in by hand can be removed.")) return;
    try {
      await bcBoardApi.removeEntry(id);
      toast({ title: "Line removed" });
      await load();
      onChanged();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not remove it", description: e instanceof Error ? e.message : undefined });
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold text-muted-foreground">Lines on cars not sold yet{lines ? ` (${lines.length})` : ""}</CardTitle>
      </CardHeader>
      <CardContent>
        {!lines ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : (
          <Paged rows={lines}>
            {(page) => (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>VIN</TableHead>
                    <TableHead>Stock #</TableHead>
                    <TableHead>Channel</TableHead>
                    <TableHead>Bought</TableHead>
                    <TableHead>Person</TableHead>
                    <TableHead className="text-right">Commission</TableHead>
                    <TableHead>Paid</TableHead>
                    <TableHead>Entered</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>
                        <Link to={`/vehicles/${l.vehicle_id}`} className="hover:underline">
                          {l.vin}
                        </Link>
                      </TableCell>
                      <TableCell>{l.stock_number ?? "—"}</TableCell>
                      <TableCell>{l.channel ?? "—"}</TableCell>
                      <TableCell>{l.purchase_date ?? "—"}</TableCell>
                      <TableCell>
                        <Link to={`/buy-center/${encodeURIComponent(l.person)}`} className="hover:underline">
                          {l.person}
                        </Link>
                      </TableCell>
                      <TableCell className={`text-right tabular-nums ${l.amount < 0 ? "text-destructive" : ""}`}>{money(l.amount)}</TableCell>
                      <TableCell>{l.paid_at || (l.paid_for ? "due" : "waiting")}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {l.added_by ? (
                          <span title={l.note || undefined}>
                            by hand: {l.added_by}, {l.added_at ? new Date(l.added_at).toLocaleDateString("en-CA") : ""}
                            {l.note ? ` · ${l.note}` : ""}
                          </span>
                        ) : (
                          "upload"
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {l.added_by && !l.paid_at && (
                          <Button size="sm" variant="ghost" className="h-7 text-destructive" onClick={() => remove(l.id)}>
                            Remove
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Paged>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          The board above counts sold cars only; these lines are on cars still in stock. Paid: "due" once we have paid for the car (Payroll pays it
          then, sold or not); otherwise waiting.
        </p>
      </CardContent>
    </Card>
  );
};

export default UnsoldBcLinesCard;
