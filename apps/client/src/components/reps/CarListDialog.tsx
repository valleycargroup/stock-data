import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import type { CarList } from "@/lib/repsApi";

// The cars behind a number on Buyers & Sellers and Buy Center (Darren: every number opens its cars).
// `load` fetches the list; pack shows only when the server sent it (admins).
export interface CarListTarget {
  title: string;
  load: () => Promise<CarList>;
}

export const money = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString()}`);

const CarListDialog = ({ target, onClose }: { target: CarListTarget | null; onClose: () => void }) => {
  const [data, setData] = useState<CarList | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setData(null);
    setError(null);
    target.load().then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to list the cars"));
  }, [target]);

  const showPack = !!data?.cars.some((c) => c.pack !== undefined);

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{target?.title}</DialogTitle>
          <DialogDescription>
            {data ? `${data.total.toLocaleString()} cars${data.total > data.cars.length ? `, first ${data.cars.length} shown` : ""}. Click a VIN to open the car.` : "Loading…"}
          </DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!data && !error && <Skeleton className="h-40 w-full" />}
        {data && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>VIN</TableHead>
                <TableHead>Stock #</TableHead>
                <TableHead>Market</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Bought</TableHead>
                <TableHead>Sold</TableHead>
                <TableHead>Sold to</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                {showPack && <TableHead className="text-right">Pack</TableHead>}
                <TableHead className="text-right">Sale</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Days</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.cars.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">
                    <Link to={`/vehicles/${c.id}`} className="hover:underline" onClick={onClose}>
                      {c.vin}
                    </Link>
                  </TableCell>
                  <TableCell>{c.stock_number || "—"}</TableCell>
                  <TableCell>{c.location || "—"}</TableCell>
                  <TableCell>{c.channel || "—"}</TableCell>
                  <TableCell>{c.purchase_date || "—"}</TableCell>
                  <TableCell>{c.sale_date || "—"}</TableCell>
                  <TableCell>{c.sold_to || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(c.cost)}</TableCell>
                  {showPack && <TableCell className="text-right tabular-nums">{money(c.pack)}</TableCell>}
                  <TableCell className="text-right tabular-nums">{money(c.sale_price)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${c.gross !== null && c.gross < 0 ? "text-destructive" : ""}`}>{money(c.gross)}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.days ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default CarListDialog;

export const MONTHS = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// A count that opens its cars
export const CarsButton = ({ n, onClick }: { n: number; onClick: () => void }) =>
  n ? (
    <button type="button" className="tabular-nums text-primary hover:underline" onClick={onClick}>
      {n.toLocaleString()}
    </button>
  ) : (
    <span className="tabular-nums">0</span>
  );
