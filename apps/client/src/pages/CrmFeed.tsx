import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import StatTile from "@/components/dashboard/StatTile";
import FeedChangesCard from "@/components/feeds/FeedChangesCard";
import PingLine from "@/components/feeds/PingLine";
import { useFeedRows } from "@/components/feeds/FeedRowFilter";
import CrmAutoAddCard from "@/components/feeds/CrmAutoAddCard";
import ChannelCheckCard from "@/components/feeds/ChannelCheckCard";
import NoLongerPurchasedCard from "@/components/feeds/NoLongerPurchasedCard";
import { PauseButton, PausedBanner } from "@/components/feeds/PauseControl";
import { crmFeedApi, isTechSupport, type CrmDifference, type CrmFeedSummary, type CrmOnly } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";

function money(v: number | null): string {
  return v === null ? "—" : `$${Math.round(v).toLocaleString()}`;
}

function when(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString() : "never";
}

const DifferenceTable = ({ title, note, total, rows }: { title: string; note: string; total: number; rows: CrmDifference[] }) => {
  const { box, shown, note: matchNote, pager } = useFeedRows(rows, total, `feed-filter-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold text-muted-foreground">
          {title} ({total})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-3 text-xs text-muted-foreground">{note}</p>
        {box}
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">No row matches that.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>VIN</TableHead>
                <TableHead>Car</TableHead>
                <TableHead>The book says</TableHead>
                <TableHead>The CRM says</TableHead>
                <TableHead>Book value is</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.vin}>
                  <TableCell className="font-medium">{r.vin}</TableCell>
                  <TableCell>{r.car}</TableCell>
                  <TableCell>{r.book}</TableCell>
                  <TableCell>{r.crm}</TableCell>
                  <TableCell className="text-muted-foreground">{r.owner || "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {pager}
        {matchNote && <p className="mt-3 text-xs text-muted-foreground">{matchNote}</p>}
      </CardContent>
    </Card>
  );
};

const OnlyInCrmCard = ({ rows, total }: { rows: CrmOnly[]; total: number }) => {
  const { box, shown, note: matchNote, pager } = useFeedRows(rows, total, "feed-filter-only-in-crm", 50);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold text-muted-foreground">Bought in the CRM, not in the book ({total})</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-3 text-xs text-muted-foreground">
          The CRM has these as purchased and the book has no row for the VIN: purchases still to be keyed, or cars
          marked purchased in the CRM by mistake. Newest first.
        </p>
        {box}
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">No row matches that.</p>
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
              {shown.map((car) => (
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
        {pager}
        {matchNote && <p className="mt-3 text-xs text-muted-foreground">{matchNote}</p>}
      </CardContent>
    </Card>
  );
};

// The cars the CRM bought, written onto their rows in the book. The rules (what is written, and
// what is only listed) are in the server's lib/crmFeed.ts.
const CrmFeed = () => {
  const { user } = useAuth();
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
      // the server counts each car it adds as one value written (the last pull's tile); here they are told apart
      const written = Math.max(0, result.fieldsWritten - (result.carsAdded || 0));
      toast({
        title: "Pulled from the CRM",
        description: `${result.vehicles} ${result.vehicles === 1 ? "purchased car" : "purchased cars"} read; ${written} ${written === 1 ? "value" : "values"} written to ${result.carsUpdated} ${result.carsUpdated === 1 ? "car" : "cars"}${result.carsAdded ? `; ${result.carsAdded} ${result.carsAdded === 1 ? "new car" : "new cars"} added` : ""}.`,
      });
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
        <div className="flex gap-2">
          <PauseButton app="CRM" pause={summary.pause} setPaused={crmFeedApi.setPaused} onChanged={refresh} />
          <Button onClick={pullNow} disabled={!status.configured || pulling || !!summary.pause?.paused} className="gap-2">
            <RefreshCw className="h-4 w-4" />
            {pulling ? "Pulling…" : "Pull now"}
          </Button>
        </div>
      </div>
      <PausedBanner app="CRM" pause={summary.pause} />
      <p className="text-sm text-muted-foreground">
        The cars the CRM bought, written onto their rows in the book, matched by VIN: the purchase price (a blank is
        filled, a price from the spreadsheet is replaced and a price the CRM set before is kept up to date); the purchase
        date only where the book has none, because the CRM's date is the last time the car was set to Purchased, not
        always the day it was bought; and the stock number only where the book has none, because stock numbers are typed
        by hand and sometimes differ between the apps (a different one is listed below). A value edited here by a person is
        never overwritten and is listed below instead. Cars the book does not
        have are listed (unless "Add new purchases" below is on).{" "}
        {status.pullMinutes ? `Pulled automatically every ${status.pullMinutes} minutes.` : "Pulled only when you press Pull now."}
      </p>
      <PingLine app="The CRM" ping={summary.ping} />
      {isTechSupport(user) && <NoLongerPurchasedCard cars={summary.noLongerPurchased ?? []} onChanged={refresh} />}
      <CrmAutoAddCard autoAdd={summary.autoAdd} added={summary.recentlyAdded} onChanged={refresh} />
      {isTechSupport(user) && <ChannelCheckCard cars={summary.channelsToCheck ?? []} onChanged={refresh} />}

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
        <StatTile
          label="Last good pull"
          value={status.lastGoodRun ? new Date(status.lastGoodRun).toLocaleDateString() : "Never"}
          sublabel={last?.ok ? `${last.bookChanges ?? 0} ${last.bookChanges === 1 ? "value" : "values"} written` : when(status.lastGoodRun)}
        />
        <StatTile label="Bought in the CRM" value={comparison.crmVehicles.toLocaleString()} sublabel={`${comparison.matched.toLocaleString()} found in the book`} />
        <StatTile label="Not in the book" value={comparison.counts.onlyInCrm.toLocaleString()} sublabel="in the CRM only" />
        <StatTile
          label="Disagree"
          value={(comparison.counts.priceDiffers + comparison.counts.dateDiffers + comparison.counts.stockDiffers).toLocaleString()}
          sublabel="price, date or stock #"
        />
      </div>

      <OnlyInCrmCard rows={comparison.onlyInCrm} total={comparison.counts.onlyInCrm} />

      <DifferenceTable
        title="Purchase price differs"
        note="Not overwritten, because the book's price was edited here by a person (or Settings has the spreadsheet winning). The CRM's purchase price is the price of record, so each of these is worth a look. A dollar either way is treated as rounding."
        total={comparison.counts.priceDiffers}
        rows={comparison.priceDiffers}
      />
      <DifferenceTable
        title="Purchase date differs"
        note="Not overwritten. The book's date is its ENTER DATE; the CRM's is the last time the car was marked purchased, so the CRM's is often the later one."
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
      <DifferenceTable
        title="Purchased more than once in the CRM"
        note="The CRM has the same VIN as purchased more than once, so it is not known which purchase is the book's; nothing is written for these."
        total={comparison.counts.purchasedTwice}
        rows={comparison.purchasedTwice}
      />

      <FeedChangesCard feed="CRM" rows={comparison.recentChanges} />
    </div>
  );
};

export default CrmFeed;
