import { useEffect, useState } from "react";
import { usePaged } from "@/components/layout/usePaged";
import { Link } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { dashboardPanelsApi, type DashCar } from "@/lib/api";
import { bookConfigNow, locationLabel } from "@/lib/bookConfig";

// The cars behind a number on the Dashboard (Darren's Main tab: every tile opened its list of cars).
export interface CarsTarget {
  set: string;
  title: string;
}

const money = (n: number | null) => (n === null ? "—" : `$${Math.round(n).toLocaleString()}`);

const CarsBehindDialog = ({ target, year, onClose }: { target: CarsTarget | null; year: number; onClose: () => void }) => {
  const [data, setData] = useState<{ total: number; cars: DashCar[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  // lists about money owed show when the car was delivered, the title sent and the dealer paid
  const owedList = !!target && ["owed", "owed30", "exposed"].includes(target.set);
  const [find, setFind] = useState("");
  // a list of up to 1,000 cars, 100 to a page
  const { pageRows, pager } = usePaged(data?.cars ?? [], 100, find);

  useEffect(() => setQ(""), [target]);
  useEffect(() => {
    const t = setTimeout(() => setFind(q), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    if (!target) return;
    setData(null);
    setError(null);
    dashboardPanelsApi.cars(target.set, year, find).then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to list the cars"));
  }, [target, year, find]);

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] w-[95vw] max-w-[95vw] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{target?.title}</DialogTitle>
          <DialogDescription>{data ? `${data.total.toLocaleString()} ${data.total === 1 ? "car" : "cars"}${data.total > data.cars.length ? `, first ${data.cars.length} shown` : ""}. Click a VIN to open the car.` : "Loading…"}</DialogDescription>
        </DialogHeader>
        <Input
          id="cars-behind-search"
          placeholder="Find a car: VIN, stock # or dealer"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-80"
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!data && !error && <Skeleton className="h-40 w-full" />}
        {data && (
          <Table>
            <TableHeader>
              <TableRow className="whitespace-nowrap">
                <TableHead>VIN</TableHead>
                <TableHead>Stock #</TableHead>
                <TableHead>Market</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Bought</TableHead>
                <TableHead>Sold</TableHead>
                <TableHead className="min-w-[12rem]">Sold to</TableHead>
                {owedList && <TableHead>Delivered</TableHead>}
                {owedList && <TableHead>Title sent</TableHead>}
                {owedList && <TableHead>Dealer paid</TableHead>}
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="text-right">Sale</TableHead>
                {/* gross = sale − cost − buy fee, so the fee sits between them and the row adds up across */}
                <TableHead className="text-right">Buy fee</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Days Waiting</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="whitespace-nowrap font-medium">
                    <Link to={`/vehicles/${c.id}`} className="hover:underline" onClick={onClose}>
                      {c.vin}
                    </Link>
                  </TableCell>
                  <TableCell>{c.stock_number || "—"}</TableCell>
                  <TableCell>{locationLabel(bookConfigNow(), c.location)}</TableCell>
                  <TableCell>{c.channel}</TableCell>
                  <TableCell className="whitespace-nowrap">{c.purchase_date || "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">{c.sale_date || "—"}</TableCell>
                  <TableCell className="min-w-[12rem]">{c.sold_to || "—"}</TableCell>
                  {owedList && <TableCell className="whitespace-nowrap">{c.delivered_at || "not yet"}</TableCell>}
                  {owedList && <TableCell className="whitespace-nowrap">{c.title_sent_at || "not yet"}</TableCell>}
                  {owedList && <TableCell className="whitespace-nowrap">{c.dealer_paid_at || "not paid"}</TableCell>}
                  <TableCell className="text-right tabular-nums">{money(c.cost)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(c.sale_price)}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.buy_fee ? money(c.buy_fee) : "—"}</TableCell>
                  <TableCell className={`text-right tabular-nums ${c.gross !== null && c.gross < 0 ? "text-destructive" : ""}`}>{money(c.gross)}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.days ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      {data && pager}
      </DialogContent>
    </Dialog>
  );
};

export default CarsBehindDialog;
