import { useState } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can, crmGoneApi, type CrmGoneCar } from "@/lib/api";

// Cars the CRM added to the book that the CRM no longer has as Purchased (its status was undone or moved on). The
// book's car stays as it was and the CRM stops updating it, so a person decides: Keep (it really was bought) or
// Remove from the book (only while it has no sale, costs, commissions or pay lines). Nothing is removed by itself.

const money = (v: string | null) => (v === null || v === "" ? "—" : `$${Math.round(Number(v)).toLocaleString()}`);

export default function NoLongerPurchasedCard({ cars, onChanged }: { cars: CrmGoneCar[]; onChanged: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<CrmGoneCar | null>(null);
  const canAct = can(user, "crm_feed.no_longer_purchased");
  if (!cars.length) return null;

  const name = (c: CrmGoneCar) => c.stock_number || c.vin;

  async function keep(c: CrmGoneCar) {
    setBusy(c.id);
    try {
      await crmGoneApi.keep(c.id);
      toast({ title: "Kept in the book", description: name(c) });
      onChanged();
    } catch (e) {
      toast({ variant: "destructive", title: "Not kept", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  async function remove(c: CrmGoneCar) {
    setBusy(c.id);
    try {
      await crmGoneApi.remove(c.id);
      toast({ title: "Removed from the book", description: name(c) });
      setRemoving(null);
      onChanged();
    } catch (e) {
      toast({ variant: "destructive", title: "Not removed", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="border-amber-300">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-semibold">
          No longer Purchased in the CRM · {cars.length} car{cars.length === 1 ? "" : "s"}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          The CRM added these cars to the book, but no longer has them as Purchased (the status was undone or changed). They stay in the book
          as they are and the CRM no longer updates them. Keep a car that really was bought; remove one that wasn't. A car with a sale, costs,
          commissions or pay lines can't be removed. If the CRM marks a car Purchased again it leaves this list by itself.
        </p>
      </CardHeader>
      <CardContent>
        <Paged rows={cars} size={50} resetKey={null}>
          {(page) => (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>VIN</TableHead>
                  <TableHead>Stock</TableHead>
                  <TableHead>Bought from</TableHead>
                  <TableHead>Bought</TableHead>
                  <TableHead>Price</TableHead>
                  <TableHead>Added</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-mono text-xs">
                      <Link to={`/vehicles/${c.id}`} className="underline">
                        {c.vin}
                      </Link>
                    </TableCell>
                    <TableCell>{c.stock_number || "—"}</TableCell>
                    <TableCell>{c.from_raw || "—"}</TableCell>
                    <TableCell>{c.purchase_date || "—"}</TableCell>
                    <TableCell>{money(c.purchase_price)}</TableCell>
                    <TableCell>{new Date(c.created_at).toLocaleDateString()}</TableCell>
                    <TableCell className="text-right">
                      {canAct && (
                        <div className="flex items-center justify-end gap-2">
                          <Button size="sm" variant="outline" disabled={busy === c.id} onClick={() => keep(c)}>
                            Keep
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={busy === c.id || c.blockers.length > 0}
                            title={c.blockers.length ? `Has ${c.blockers.join(", ")}` : undefined}
                            onClick={() => setRemoving(c)}>
                            Remove from the book
                          </Button>
                        </div>
                      )}
                      {c.blockers.length > 0 && <div className="mt-1 text-xs text-muted-foreground">Has {c.blockers.join(", ")}: keep it, or fix the CRM.</div>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Paged>
      </CardContent>

      <Dialog open={removing !== null} onOpenChange={(open) => !open && busy === null && setRemoving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {removing ? name(removing) : ""} from the book?</DialogTitle>
            <DialogDescription>
              {removing?.vin} · {removing ? money(removing.purchase_price) : ""} · bought {removing?.purchase_date || "—"}. The car and its history leave the
              book; a copy is kept and the removal is in the Activity log. If the CRM marks it Purchased again later, it is added again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy !== null} onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy !== null} onClick={() => removing && remove(removing)}>
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
