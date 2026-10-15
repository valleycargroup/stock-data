import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import StatTile from "@/components/dashboard/StatTile";
import { crmFeedApi, type CrmDifference, type CrmFeedSummary } from "@/lib/api";

function money(v: number | null): string {
  return v === null ? "—" : `$${Math.round(v).toLocaleString()}`;
}

function when(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString() : "never";
}

const DifferenceTable = ({ title, note, total, rows }: { title: string; note: string; total: number; rows: CrmDifference[] }) => (
  <Card>
    <CardHeader>
      <CardTitle className="text-sm font-semibold text-muted-foreground">
        {title} ({total})
      </CardTitle>
    </CardHeader>
    <CardContent>
      <p className="mb-3 text-xs text-muted-foreground">{note}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">None.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>VIN</TableHead>
              <TableHead>Car</TableHead>
              <TableHead>The book says</TableHead>
              <TableHead>The CRM says</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, 25).map((r) => (
              <TableRow key={r.vin}>
                <TableCell className="font-medium">{r.vin}</TableCell>
                <TableCell>{r.car}</TableCell>
                <TableCell>{r.book}</TableCell>
                <TableCell>{r.crm}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {total > 25 && <p className="mt-3 text-xs text-muted-foreground">Showing the first 25 of {total}.</p>}
    </CardContent>
  </Card>
);

// What the CRM last said about the cars it bought, beside the book. Nothing on this page changes
// the book; the rules behind every list are in the server's lib/crmFeed.ts.
const CrmFeed = () => {
  const { toast } = useToast();
  const [summary, setSummary] = useState<CrmFeedSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [pulling, setPulling] = useState(false);

  function refresh() {
    return crmFeedApi
      .summary()
      .then(setSummary)
      .catch((error) => {
        toast({ variant: "destructive", title: "Failed to load the CRM feed", description: error instanceof Error ? error.message : undefined });
      });
  }

  useEffect(() => {
    refresh().finally(() => setIsLoading(false));
  }, [toast]);

  async function pullNow() {
    setPulling(true);
    try {
      const result = await crmFeedApi.pull();
      toast({ title: "Pulled from the CRM", description: `${result.vehicles} purchased cars read.` });
      await refresh();
    } catch (error) {
      toast({ variant: "destructive", title: "Pull failed", description: error instanceof Error ? error.message : undefined });
      await refresh();
    } finally {
      setPulling(false);
    }
  }

  if (isLoading || !summary) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  const { status, comparison } = summary;
  const last = status.lastRun;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">CRM</h1>
        <Button onClick={pullNow} disabled={!status.configured || pulling} className="gap-2">
          <RefreshCw className="h-4 w-4" />
          {pulling ? "Pulling…" : "Pull now"}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        The cars the CRM bought, read straight from the CRM and set beside the book: the purchase price (the CRM's
        purchase price is the price of record), the purchase date, the buy center and who bought it. A pull changes
        nothing in the book; the lists below are where the two disagree, until they agree.{" "}
        {status.pullMinutes ? `Pulled automatically every ${status.pullMinutes} minutes.` : "Pulled only when you press Pull now."}
      </p>

      {!status.configured && (
        <Card>
          <CardContent className="p-4 text-sm text-destructive">
            The feed is not set up on this server: the CRM address or the key is missing.
          </CardContent>
        </Card>
      )}
      {last && last.ok === false && (
        <Card>
          <CardContent className="p-4 text-sm text-destructive">
            The last pull failed ({when(last.startedAt)}): {last.error ?? "no reason recorded"}. What is shown below is from
            the last pull that worked, {when(status.lastGoodRun)}.
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatTile label="Last good pull" value={status.lastGoodRun ? new Date(status.lastGoodRun).toLocaleDateString() : "Never"} sublabel={when(status.lastGoodRun)} />
        <StatTile label="Bought in the CRM" value={comparison.crmVehicles.toLocaleString()} sublabel={`${comparison.matched.toLocaleString()} found in the book`} />
        <StatTile label="Not in the book" value={comparison.counts.onlyInCrm.toLocaleString()} sublabel="in the CRM only" />
        <StatTile
          label="Disagree"
          value={(comparison.counts.priceDiffers + comparison.counts.dateDiffers + comparison.counts.stockDiffers).toLocaleString()}
          sublabel="price, date or stock #"
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Bought in the CRM, not in the book ({comparison.counts.onlyInCrm})</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">
            The CRM has these as purchased and the book has no row for the VIN: purchases still to be keyed, or cars
            marked purchased in the CRM by mistake. Newest first.
          </p>
          {comparison.onlyInCrm.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>VIN</TableHead>
                  <TableHead>Car</TableHead>
                  <TableHead>Bought</TableHead>
                  <TableHead>Price</TableHead>
                  <TableHead>Buy center</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Buyer</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {comparison.onlyInCrm.slice(0, 50).map((car) => (
                  <TableRow key={car.vin}>
                    <TableCell className="font-medium">
                      {car.vin}
                      <span className="ml-2 text-xs text-muted-foreground">{car.stock ?? ""}</span>
                    </TableCell>
                    <TableCell>{car.car}</TableCell>
                    <TableCell>{car.purchaseDate ?? "—"}</TableCell>
                    <TableCell>{money(car.purchasePrice)}</TableCell>
                    <TableCell>{car.buyCenter ?? "—"}</TableCell>
                    <TableCell>{car.source ?? "—"}</TableCell>
                    <TableCell>{car.buyer ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {comparison.counts.onlyInCrm > 50 && (
            <p className="mt-3 text-xs text-muted-foreground">Showing the first 50 of {comparison.counts.onlyInCrm}.</p>
          )}
        </CardContent>
      </Card>

      <DifferenceTable
        title="Purchase price differs"
        note="The CRM's purchase price is the price of record. A dollar either way is treated as rounding."
        total={comparison.counts.priceDiffers}
        rows={comparison.priceDiffers}
      />
      <DifferenceTable
        title="Purchase date differs"
        note="The book's date is its ENTER DATE; the CRM's is the day the car was marked purchased. A day or two apart is often just when it was keyed."
        total={comparison.counts.dateDiffers}
        rows={comparison.dateDiffers}
      />
      <DifferenceTable
        title="Stock number differs"
        note="The same VIN under a different stock number."
        total={comparison.counts.stockDiffers}
        rows={comparison.stockDiffers}
      />
      <DifferenceTable
        title="Purchased in the CRM without a price or date"
        note="The book has the car, but the CRM's record is missing what the book needs from it."
        total={comparison.counts.missingInCrm}
        rows={comparison.missingInCrm}
      />
    </div>
  );
};

export default CrmFeed;
