import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { dealerBookApi, type DealerCar, type DealerCarSet } from "@/lib/dealerBookApi";

// The cars behind a tile on the Dealers page (Darren, 9 Sept: each card carries the list it counts).
export interface DealerCarsTarget {
  set: DealerCarSet;
  title: string;
}

const money = (n: number | null) => (n === null ? "—" : `$${Math.round(n).toLocaleString()}`);

const DealerCarsDialog = ({ target, onClose }: { target: DealerCarsTarget | null; onClose: () => void }) => {
  const [cars, setCars] = useState<DealerCar[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setCars(null);
    setError(null);
    dealerBookApi
      .cars(target.set)
      .then((d) => setCars(d.cars))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to list the cars"));
  }, [target]);

  const total = cars?.reduce((s, c) => s + (c.sale_price || 0), 0) ?? 0;

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{target?.title}</DialogTitle>
          <DialogDescription>
            {cars ? `${cars.length.toLocaleString()} cars, ${money(total)}. Click a VIN to open the car, or a dealer for their position.` : "Loading…"}
          </DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!cars && !error && <Skeleton className="h-40 w-full" />}
        {cars && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>VIN</TableHead>
                <TableHead>Stock #</TableHead>
                <TableHead>Dealer</TableHead>
                <TableHead>Sold</TableHead>
                <TableHead className="text-right">Days</TableHead>
                <TableHead className="text-right">Owed</TableHead>
                <TableHead>Delivered</TableHead>
                <TableHead>Title</TableHead>
                <TableHead>Market</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cars.map((c) => (
                <TableRow key={c.id} className={c.exposed ? "bg-destructive/5" : undefined}>
                  <TableCell className="font-medium">
                    <Link to={`/vehicles/${c.id}`} className="hover:underline" onClick={onClose}>
                      {c.vin}
                    </Link>
                  </TableCell>
                  <TableCell>{c.stock_number || "—"}</TableCell>
                  <TableCell>
                    {c.sold_to ? (
                      <Link to={`/dealers/${encodeURIComponent(c.sold_to.trim().toUpperCase())}`} className="hover:underline" onClick={onClose}>
                        {c.sold_to}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>{c.sale_date || "—"}</TableCell>
                  <TableCell className={`text-right tabular-nums ${(c.days ?? 0) > 30 ? "text-destructive" : ""}`}>{c.days ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(c.sale_price)}</TableCell>
                  <TableCell>{c.delivered_at || "not delivered"}</TableCell>
                  <TableCell>{c.title_status || "—"}</TableCell>
                  <TableCell>{c.location}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default DealerCarsDialog;
