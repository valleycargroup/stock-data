import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can, waitingCarsApi, type WaitingCar } from "@/lib/api";
import { bookConfigNow, firstOfKind } from "@/lib/bookConfig";

// Cars Fleet Command has that the book does not (bought at auction or traded in, so not through the CRM):
// "Add" opens the Add Vehicle form filled in with what Fleet Command knows; the purchase price is entered there.
// Ticking cars (or Select all) and "Add selected" adds them in one go the same way, without a purchase price.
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

const WaitingForPurchase = ({ onAdded }: { onAdded?: () => void }) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [cars, setCars] = useState<WaitingCar[] | null>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const canAdd = can(user, "vehicles.add");

  const load = () => waitingCarsApi.list().then(setCars).catch(() => setCars([]));
  useEffect(() => {
    load();
  }, []);
  if (!cars || cars.length === 0) return null;

  const allPicked = picked.size === cars.length;
  const toggle = (vin: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(vin)) next.delete(vin);
      else next.add(vin);
      return next;
    });

  async function addPicked() {
    setBusy(true);
    try {
      const r = await waitingCarsApi.addMany([...picked]);
      toast({
        title: `${r.added.toLocaleString()} ${r.added === 1 ? "car" : "cars"} added to the book`,
        description: `${r.skipped ? `${r.skipped} were already in the book. ` : ""}Each still needs its purchase price.`,
      });
      setPicked(new Set());
      setConfirming(false);
      await load();
      onAdded?.();
    } catch (e) {
      toast({ variant: "destructive", title: "Not added", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border-amber-300">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 py-3">
        <CardTitle className="text-sm font-semibold">
          {cars.length} {cars.length === 1 ? "car" : "cars"} in Fleet Command waiting for purchase details
        </CardTitle>
        <div className="flex items-center gap-2">
          {open && canAdd && (
            <Button size="sm" disabled={picked.size === 0 || busy} onClick={() => setConfirming(true)}>
              Add selected{picked.size ? ` (${picked.size.toLocaleString()})` : ""}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setOpen(!open)}>
            {open ? "Hide" : "Show"}
          </Button>
        </div>
      </CardHeader>
      {open && (
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">
            Bought at auction or traded in, so not in the CRM. Add each to the book with its purchase price; the rest is
            filled in from Fleet Command. Or tick cars (the box in the heading ticks them all) and press Add selected: they
            are added the same way without a purchase price, to fill in later. The STOCK_DATA CSV upload still works too and
            matches cars on the VIN.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                {canAdd && (
                  <TableHead className="w-8">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      aria-label="Select all"
                      title="Select all"
                      checked={allPicked}
                      onChange={() => setPicked(allPicked ? new Set() : new Set(cars.map((c) => c.vin)))}
                    />
                  </TableHead>
                )}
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
                  {canAdd && (
                    <TableCell>
                      <input type="checkbox" className="h-4 w-4" aria-label={`Select ${c.vin}`} checked={picked.has(c.vin)} onChange={() => toggle(c.vin)} />
                    </TableCell>
                  )}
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
      <Dialog open={confirming} onOpenChange={(o) => !busy && setConfirming(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add {picked.size.toLocaleString()} {picked.size === 1 ? "car" : "cars"} to the book?</DialogTitle>
            <DialogDescription>
              Each is added with what Fleet Command knows: VIN, stock #, Bought from, origin, date, the wholesale channel, its
              market and the pack Book setup gives it. Fleet Command has no purchase price, so each car needs its price filled
              in afterwards (on its Edit page, or by the STOCK_DATA upload). Every car added is in the Change log.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={addPicked}>
              {busy ? "Adding…" : `Add ${picked.size.toLocaleString()}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default WaitingForPurchase;
