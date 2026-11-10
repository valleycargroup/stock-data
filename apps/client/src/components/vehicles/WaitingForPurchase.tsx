import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { waitingCarsApi, type WaitingCar } from "@/lib/api";
import { bookConfigNow, firstOfKind } from "@/lib/bookConfig";

// Cars Fleet Command has that the book does not (bought at auction or traded in, so not through the CRM):
// "Add" opens the Add Vehicle form filled in with what Fleet Command knows; the purchase price is entered there.
function addLink(c: WaitingCar): string {
  const p = new URLSearchParams();
  p.set("vin", c.vin);
  if (c.stock_number) p.set("stock", c.stock_number);
  if (c.origin) p.set("origin", c.origin);
  if (c.source) p.set("from", c.source.toUpperCase());
  if (c.purchase_date || c.enter_date) p.set("date", (c.purchase_date || c.enter_date) as string);
  p.set("channel", firstOfKind(bookConfigNow(), "wholesale") ?? "Wholesale"); // Settings > Book setup
  return `/vehicles/new?${p.toString()}`;
}

const WaitingForPurchase = () => {
  const [cars, setCars] = useState<WaitingCar[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    waitingCarsApi.list().then(setCars).catch(() => setCars([]));
  }, []);
  if (!cars || cars.length === 0) return null;
  return (
    <Card className="border-amber-300">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 py-3">
        <CardTitle className="text-sm font-semibold">
          {cars.length} {cars.length === 1 ? "car" : "cars"} in Fleet Command waiting for purchase details
        </CardTitle>
        <Button variant="outline" size="sm" onClick={() => setOpen(!open)}>
          {open ? "Hide" : "Show"}
        </Button>
      </CardHeader>
      {open && (
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">
            Bought at auction or traded in, so not in the CRM. Add each to the book with its purchase price; the rest is
            filled in from Fleet Command. The STOCK_DATA CSV upload still works too and matches cars on the VIN.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Car</TableHead>
                <TableHead>VIN</TableHead>
                <TableHead>Stock #</TableHead>
                <TableHead>Bought from</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Fleet Command status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {cars.map((c) => (
                <TableRow key={c.vin}>
                  <TableCell>{[c.year, c.make, c.model].filter(Boolean).join(" ") || "—"}</TableCell>
                  <TableCell className="font-mono text-xs">{c.vin}</TableCell>
                  <TableCell>{c.stock_number || "—"}</TableCell>
                  <TableCell>{[c.source, c.origin].filter(Boolean).join(" · ") || "—"}</TableCell>
                  <TableCell>{c.purchase_date || c.enter_date || "—"}</TableCell>
                  <TableCell>{c.status || "—"}</TableCell>
                  <TableCell className="text-right">
                    <Button asChild size="sm">
                      <Link to={addLink(c)}>Add</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      )}
    </Card>
  );
};

export default WaitingForPurchase;
