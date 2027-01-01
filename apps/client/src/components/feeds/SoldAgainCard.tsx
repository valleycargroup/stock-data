import { useState } from "react";
import { Link } from "react-router-dom";
import { Paged } from "@/components/layout/usePaged";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { auctionFeedApi, type ResaleToCheck } from "@/lib/api";

// Cars a dealer sent back that have been sold again (the server's lib/carResale.ts). Tech Support only.

const FIELD: Record<string, string> = { delivered_at: "delivered", dealer_paid_at: "dealer paid" };

function whatHappened(c: ResaleToCheck): string {
  if (c.why === "buyback") {
    return `Bought back${c.kickDate ? ` ${c.kickDate}` : ""}. The first sale is kept, and the new one is waiting for the car's BB record.`;
  }
  if (c.why === "no_kick") return "Sold to another dealer with no kick on record. The delivered and dealer paid dates were left alone: check them.";
  const off = Object.entries(c.cleared).map(([f, d]) => `${FIELD[f] ?? f} ${d}`);
  return `Kicked${c.kickDate ? ` ${c.kickDate}` : ""}. ${off.length ? `Taken off: ${off.join(", ")}.` : "No old dates to take off."}`;
}

export default function SoldAgainCard({ cars, onChanged }: { cars: ResaleToCheck[]; onChanged: () => void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (!cars.length) return null;

  async function save(c: ResaleToCheck, action: "checked" | "was-kick") {
    setBusy(c.id);
    try {
      await auctionFeedApi.resale(c.id, action);
      toast({ title: action === "checked" ? "Checked" : "New sale written", description: c.stock || c.vin });
      onChanged();
    } catch (e) {
      toast({ variant: "destructive", title: "Not saved", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-semibold text-muted-foreground">
          Sold again, check the seller · {cars.length} car{cars.length === 1 ? "" : "s"}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          These cars came back and have a new sale. The seller on the car is still the first sale's, so check who sold it this time: change it on the car's Edit page, and on its commission line if it has one that is not paid (the car then leaves this list), or press Seller is right. Until then its seller commission that is not paid yet waits and can't go on a pay run. A bought-back car needs its BB record,
          made on the Fleet Command page or by the spreadsheet; if it was a kick after all, press It was a kick and the new sale goes on the car itself.
        </p>
      </CardHeader>
      <CardContent>
        <Paged rows={cars} size={50} resetKey={null}>
          {(page) => (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Stock</TableHead>
                  <TableHead>First sale</TableHead>
                  <TableHead>New sale</TableHead>
                  <TableHead>What happened</TableHead>
                  <TableHead>Seller</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-mono text-xs">
                      <Link to={`/vehicles/${c.vehicleId}`} className="hover:underline">
                        {c.stock || c.vin}
                      </Link>
                    </TableCell>
                    <TableCell>
                      {c.oldSoldTo || "—"}
                      <div className="text-xs text-muted-foreground">{c.oldSaleDate ?? "no date"}</div>
                    </TableCell>
                    <TableCell>
                      {c.newSoldTo || "—"}
                      <div className="text-xs text-muted-foreground">{c.newSaleDate}</div>
                    </TableCell>
                    <TableCell className="max-w-xs text-xs text-muted-foreground">{whatHappened(c)}</TableCell>
                    <TableCell>
                      {c.seller || "none"}
                      <div className="text-xs text-muted-foreground">Auction says {c.auctionRep || "nobody"}</div>
                      {c.commission.map((l, i) => (
                        <div key={i} className="text-xs text-muted-foreground">
                          Commission: {l.name || "no name"} ${l.amount.toLocaleString()} {l.paid ? "(paid)" : "(not paid)"}
                        </div>
                      ))}
                    </TableCell>
                    <TableCell>
                      <Button size="sm" variant="outline" disabled={busy === c.id} onClick={() => save(c, c.why === "buyback" ? "was-kick" : "checked")}>
                        {c.why === "buyback" ? "It was a kick" : "Seller is right"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Paged>
      </CardContent>
    </Card>
  );
}
