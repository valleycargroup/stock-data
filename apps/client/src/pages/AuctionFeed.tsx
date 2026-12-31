import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import StatTile from "@/components/dashboard/StatTile";
import FeedChangesCard from "@/components/feeds/FeedChangesCard";
import SoldAgainCard from "@/components/feeds/SoldAgainCard";
import PingLine from "@/components/feeds/PingLine";
import { useFeedRows } from "@/components/feeds/FeedRowFilter";
import { PauseButton, PausedBanner } from "@/components/feeds/PauseControl";
import { useAuth } from "@/contexts/AuthContext";
import { auctionFeedApi, isTechSupport, type AuctionDifference, type AuctionFeedSummary, type AuctionOnly } from "@/lib/api";

function money(v: number | null): string {
  return v === null ? "—" : `$${Math.round(v).toLocaleString()}`;
}

function when(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString() : "never";
}

const DifferenceTable = ({ title, note, total, rows }: { title: string; note: string; total: number; rows: AuctionDifference[] }) => {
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
                <TableHead>The Auction says</TableHead>
                <TableHead>Book value is</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.vin}>
                  <TableCell className="font-medium">{r.vin}</TableCell>
                  <TableCell>{r.car}</TableCell>
                  <TableCell>{r.book}</TableCell>
                  <TableCell>{r.auction}</TableCell>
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

const NotInBookCard = ({ rows, total }: { rows: AuctionOnly[]; total: number }) => {
  const { box, shown, note: matchNote, pager } = useFeedRows(rows, total, "feed-filter-not-in-book", 50);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold text-muted-foreground">
          Sold in the Auction, not in the book ({total})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-3 text-xs text-muted-foreground">
          Our cars the Auction has sold that have no row in the book, so there is nothing to write the sale onto. The
          purchase comes from the CRM. Newest first.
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
                <TableHead>Sold</TableHead>
                <TableHead>Sale price</TableHead>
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
                  <TableCell>{car.saleDate ?? "—"}</TableCell>
                  <TableCell>{money(car.salePrice)}</TableCell>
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

// The Auction's sales, written into the book: a pull fills each of our cars' sale from the
// Auction. The rules (what is written, and what is only listed) are in the server's
// lib/auctionFeed.ts.
const AuctionFeed = () => {
  const { toast } = useToast();
  const { user } = useAuth();
  const [summary, setSummary] = useState<AuctionFeedSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [pulling, setPulling] = useState(false);

  function refresh() {
    return auctionFeedApi
      .summary()
      .then(setSummary)
      .catch((error) => {
        toast({ variant: "destructive", title: "Failed to load the Auction feed", description: error instanceof Error ? error.message : undefined });
      });
  }

  useEffect(() => {
    refresh().finally(() => setIsLoading(false));
  }, [toast]);

  async function pullNow() {
    setPulling(true);
    try {
      const result = await auctionFeedApi.pull();
      toast({
        title: "Pulled from the Auction",
        description: `${result.sales} ${result.sales === 1 ? "sale" : "sales"} read; ${result.fieldsWritten} ${result.fieldsWritten === 1 ? "value" : "values"} written to ${result.carsUpdated} ${result.carsUpdated === 1 ? "car" : "cars"}.`,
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
        <h1 className="text-2xl font-semibold">Auction</h1>
        <div className="flex gap-2">
          <PauseButton app="Auction" pause={summary.pause} setPaused={auctionFeedApi.setPaused} onChanged={refresh} />
          <Button onClick={pullNow} disabled={!status.configured || pulling || !!summary.pause?.paused} className="gap-2">
            <RefreshCw className="h-4 w-4" />
            {pulling ? "Pulling…" : "Pull now"}
          </Button>
        </div>
      </div>
      <PausedBanner app="Auction" pause={summary.pause} />
      <p className="text-sm text-muted-foreground">
        Every sale in the Auction, written onto our cars in the book: the sale price (the dealer's price plus the buy fee,
        plus transport when we move the car), the sale date, the buy fee, and the buying dealer when the book has none. A
        blank is filled, a value from the spreadsheet is replaced (the Auction is where the sale happens) and a value the
        Auction set before is kept up to date; a value edited here by a person is never overwritten, and is listed below
        instead. Another dealer's car sold through the Auction is counted, not
        written.{" "}
        {status.pullMinutes ? `Pulled automatically every ${status.pullMinutes} minutes.` : "Pulled only when you press Pull now."}
      </p>
      <PingLine app="The Auction" ping={summary.ping} />

      {!status.configured && (
        <Card>
          <CardContent className="p-4 text-sm text-destructive">
            The feed is not set up on this server: the Auction address or the key is missing.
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
        <StatTile
          label="Our cars sold"
          value={comparison.ownStanding.toLocaleString()}
          sublabel={`${comparison.matched.toLocaleString()} found in the book`}
        />
        <StatTile label="Not in the book" value={comparison.counts.notInBook.toLocaleString()} sublabel="sold in the Auction only" />
        <StatTile label="Dealer to dealer" value={comparison.d2d.toLocaleString()} sublabel={`${comparison.pending} of ours not completed (pending or cancelled)`} />
      </div>

      {isTechSupport(user) && <SoldAgainCard cars={summary.resales ?? []} onChanged={refresh} />}

      <NotInBookCard rows={comparison.notInBook} total={comparison.counts.notInBook} />

      <DifferenceTable
        title="Sale undone in the Auction"
        note="The Auction no longer has these as sold, but the book still does. Not cleared: kicks and buybacks are entered in Fleet Command, and a kicked car keeps its dealer until it is resold."
        total={comparison.counts.undone}
        rows={comparison.undone}
      />
      <DifferenceTable
        title="Sale price differs"
        note="Not overwritten, because the book's price was edited here by a person (or Settings has the spreadsheet winning). The Auction's figure is shown with how it is built."
        total={comparison.counts.priceDiffers}
        rows={comparison.priceDiffers}
      />
      <DifferenceTable
        title="Sale date differs"
        note="The Auction's date is the purchase order date. A day or two apart is often when the sale was keyed."
        total={comparison.counts.dateDiffers}
        rows={comparison.dateDiffers}
      />
      <DifferenceTable
        title="Buy fee differs"
        note="The Auction's buy fee is the one on the purchase order."
        total={comparison.counts.feeDiffers}
        rows={comparison.feeDiffers}
      />

      <FeedChangesCard feed="Auction" rows={comparison.recentChanges} />
    </div>
  );
};

export default AuctionFeed;
