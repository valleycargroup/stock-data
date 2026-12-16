import { useEffect, useState } from "react";
import { usePaged } from "@/components/layout/usePaged";
import { Link } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import FindCarBox, { carsCount, useFind } from "@/components/FindCarBox";
import { titleBookApi, money, type TitleCar } from "@/lib/titleBookApi";

// The cars behind a number on the Titles tab. Darren, 15 Sep 2026: each list needs when we paid for the car
// and where it was bought, because a title question is always really a money question.
export interface TitleCarsTarget {
  title: string;
  ids: string[];
}

export const statusLabel = (c: Pick<TitleCar, "status">) => (c.status === "owed" ? "sold · owed" : c.status === "settled" ? "sold · paid" : "unsold");

const TitleCarsDialog = ({ target, onClose }: { target: TitleCarsTarget | null; onClose: () => void }) => {
  const [data, setData] = useState<{ total: number; showMoney: boolean; cars: TitleCar[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { q, setQ, find } = useFind(target);
  // a list of up to 1,000 cars, 100 to a page
  const { pageRows, pager } = usePaged(data?.cars ?? [], 100, find);

  useEffect(() => {
    if (!target) return;
    let live = true;
    setData(null);
    setError(null);
    titleBookApi
      .cars(target.ids, find)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Failed to list the cars"));
    return () => {
      live = false;
    };
  }, [target, find]);

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] w-[95vw] max-w-[95vw] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{target?.title}</DialogTitle>
          <DialogDescription>{data ? `${carsCount(data.total, find)}${data.total > data.cars.length ? `, first ${data.cars.length} shown` : ""}. Click a VIN to open its title.` : "Loading…"}</DialogDescription>
        </DialogHeader>
        <FindCarBox id="title-cars-search" value={q} onChange={setQ} placeholder="Find a car: VIN, stock #, bought from or sold to" />
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!data && !error && <Skeleton className="h-40 w-full" />}
        {data && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="whitespace-nowrap">
                  <TableHead>VIN</TableHead>
                  <TableHead>Stock #</TableHead>
                  <TableHead>Bought from</TableHead>
                  <TableHead>We paid</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Sold to</TableHead>
                  {data.showMoney && <TableHead className="text-right">At stake</TableHead>}
                  <TableHead>Title</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((c) => (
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
                    {data.showMoney && <TableCell className="text-right tabular-nums">{money(c.at_stake)}</TableCell>}
                    <TableCell className="whitespace-nowrap">
                      {c.held ? `in house${c.title_number ? ` · ${c.title_number}` : ""}` : c.stage ? `${c.stage} ${c.stage_since || ""}` : <span className="text-destructive">no notice</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      {data && pager}
      </DialogContent>
    </Dialog>
  );
};

export default TitleCarsDialog;
