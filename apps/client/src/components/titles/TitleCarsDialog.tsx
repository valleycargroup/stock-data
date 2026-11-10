import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { titleBookApi, money, type TitleCar } from "@/lib/titleBookApi";

// The cars behind a number on the Titles tab. Darren, 15 Sep 2026: each list needs when we paid for the car
// and where it was bought, because a title question is always really a money question.
export interface TitleCarsTarget {
  title: string;
  ids: string[];
}

export const statusLabel = (c: Pick<TitleCar, "status">) => (c.status === "owed" ? "sold · owed" : c.status === "settled" ? "sold · paid" : "unsold");

const TitleCarsDialog = ({ target, onClose }: { target: TitleCarsTarget | null; onClose: () => void }) => {
  const [data, setData] = useState<{ total: number; cars: TitleCar[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setData(null);
    setError(null);
    titleBookApi.cars(target.ids).then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to list the cars"));
  }, [target]);

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-6xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{target?.title}</DialogTitle>
          <DialogDescription>{data ? `${data.total.toLocaleString()} cars${data.total > data.cars.length ? `, first ${data.cars.length} shown` : ""}. Click a VIN to open its title.` : "Loading…"}</DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!data && !error && <Skeleton className="h-40 w-full" />}
        {data && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>VIN</TableHead>
                  <TableHead>Stock #</TableHead>
                  <TableHead>Bought from</TableHead>
                  <TableHead>We paid</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Sold to</TableHead>
                  <TableHead className="text-right">At stake</TableHead>
                  <TableHead>Title</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.cars.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">
                      <Link to={`/titles/${c.id}`} className="hover:underline" onClick={onClose}>
                        {c.vin}
                      </Link>
                    </TableCell>
                    <TableCell>{c.stock_number || "—"}</TableCell>
                    <TableCell>{c.bought_from || "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {c.paid_on || <span className="text-muted-foreground">not paid</span>}
                      {c.paid_by_cfas && <span className="ml-1 text-[10px] text-muted-foreground">CFAS</span>}
                    </TableCell>
                    <TableCell className={c.status === "owed" ? "text-destructive" : ""}>{statusLabel(c)}</TableCell>
                    <TableCell>{c.sold_to || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(c.at_stake)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {c.held ? `in house${c.title_number ? ` · ${c.title_number}` : ""}` : c.stage ? `${c.stage} ${c.stage_since || ""}` : <span className="text-destructive">no notice</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default TitleCarsDialog;
