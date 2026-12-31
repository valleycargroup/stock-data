import { useEffect, useState } from "react";
import { usePaged } from "@/components/layout/usePaged";
import { Link } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import FindCarBox, { carsCount, useFind } from "@/components/FindCarBox";
import { rulesExtrasApi, type RulesCar } from "@/lib/rulesExtrasApi";
import { bookConfigNow, locationLabel } from "@/lib/bookConfig";

// The cars behind a number on Rules & Data Check (Darren: every count opened its list of cars).
export interface RulesCarsTarget {
  set: string;
  title: string;
}

const money = (n: number | null) => (n === null ? "—" : `${n < 0 ? "−" : ""}$${Math.round(Math.abs(n)).toLocaleString()}`);

const RulesCarsDialog = ({ target, onClose }: { target: RulesCarsTarget | null; onClose: () => void }) => {
  const [data, setData] = useState<{ total: number; cars: RulesCar[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { q, setQ, find } = useFind(target);
  // a list of up to 1,000 cars, 100 to a page
  const { pageRows, pager } = usePaged(data?.cars ?? [], 100, find);

  useEffect(() => {
    if (!target) return;
    let live = true;
    setData(null);
    setError(null);
    rulesExtrasApi
      .cars(target.set, find)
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
          <DialogDescription>
            {data ? `${carsCount(data.total, find)}${data.total > data.cars.length ? `, first ${data.cars.length} shown` : ""}. Click a VIN to open the car.` : "Loading…"}
          </DialogDescription>
        </DialogHeader>
        <FindCarBox id="rules-cars-search" value={q} onChange={setQ} />
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!data && !error && <Skeleton className="h-40 w-full" />}
        {data && data.cars.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="whitespace-nowrap">
                <TableHead>VIN</TableHead>
                <TableHead>Stock #</TableHead>
                <TableHead>Market</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Bought</TableHead>
                <TableHead>Sold</TableHead>
                <TableHead>Sold to</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="text-right">Sale</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Days</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">
                    <Link to={`/vehicles/${c.id}`} className="hover:underline" onClick={onClose}>
                      {c.vin}
                    </Link>
                  </TableCell>
                  <TableCell>{c.stock_number || "—"}</TableCell>
                  <TableCell>{locationLabel(bookConfigNow(), c.location) || "—"}</TableCell>
                  <TableCell>{c.channel || "—"}</TableCell>
                  <TableCell>{c.purchase_date || "—"}</TableCell>
                  <TableCell>{c.sale_date || "—"}</TableCell>
                  <TableCell>{c.sold_to || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(c.cost)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(c.sale_price)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${c.gross !== null && c.gross < 0 ? "text-destructive" : ""}`}>{money(c.gross)}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.days ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {data && data.cars.length === 0 && <p className="text-sm text-muted-foreground">{find ? "No car matches that." : "No cars."}</p>}
      {data && pager}
      </DialogContent>
    </Dialog>
  );
};

export default RulesCarsDialog;
