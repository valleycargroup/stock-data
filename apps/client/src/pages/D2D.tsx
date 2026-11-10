import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { d2dApi, type D2dSummary, type D2dImportResult } from "@/lib/api";
import StatTile from "@/components/dashboard/StatTile";
import CsvUploadButton from "@/components/CsvUploadButton";

function money(v: number | string | null): string {
  const n = Number(v);
  return Number.isFinite(n) ? `$${Math.round(n).toLocaleString()}` : "—";
}

function describeD2dImport(result: D2dImportResult): string {
  return `${result.inserted} new, ${result.updated} updated (${result.withVin} of ${result.rawRows} rows had a VIN).`;
}

function shortDate(v: string | null): string {
  return v ? v.slice(0, 10) : "—";
}

const D2D = () => {
  const { toast } = useToast();
  const [summary, setSummary] = useState<D2dSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  function refresh() {
    return d2dApi.summary().then(setSummary).catch((error) => {
      toast({
        variant: "destructive",
        title: "Failed to load D2D summary",
        description: error instanceof Error ? error.message : undefined,
      });
    });
  }

  useEffect(() => {
    refresh().finally(() => setIsLoading(false));
  }, [toast]);

  if (isLoading || !summary) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Dealer to Dealer</h1>
        <div className="flex gap-2">
          <CsvUploadButton
            label="Import AUCTION CSV"
            onUpload={d2dApi.import}
            describeResult={describeD2dImport}
            onSuccess={refresh}
          />
          <Button asChild>
            <Link to="/d2d/new">Add Deal</Link>
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Its own book — different VINs than the main Stock Data sheet. 10% of each fee goes to its side; an unwind is
        a reversal, not a loss (not modeled separately here yet). D2D sales completed on our Auction are added by
        themselves (marked Auction): date, seller, buyer, price and buy fee; the sale fee and goodwill are typed in here.
      </p>
      {!!summary.fromAuctionMissingFee && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
          {summary.fromAuctionMissingFee} {summary.fromAuctionMissingFee === 1 ? "deal" : "deals"} from the Auction still need a sale fee.
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatTile label="Deals" value={summary.dealCount.toLocaleString()} />
        <StatTile label="Sale fees" value={money(summary.totalSaleFee)} />
        <StatTile label="Buy fees" value={money(summary.totalBuyFee)} />
        <StatTile label="Goodwill" value={money(summary.totalGoodwill)} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Deals</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>VIN</TableHead>
                <TableHead>Seller</TableHead>
                <TableHead>Sold to</TableHead>
                <TableHead>Sale date</TableHead>
                <TableHead>Vehicle price</TableHead>
                <TableHead>Sale fee</TableHead>
                <TableHead>Buy fee</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.deals.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-muted-foreground">
                    No D2D deals loaded yet.
                  </TableCell>
                </TableRow>
              )}
              {summary.deals.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>
                    <Link to={`/d2d/${d.id}`} className="hover:underline">
                      {d.vin}
                    </Link>
                    {d.from_auction && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">Auction</span>}
                  </TableCell>
                  <TableCell>{d.seller ?? "—"}</TableCell>
                  <TableCell>{d.sold_to ?? "—"}</TableCell>
                  <TableCell>{shortDate(d.sale_date)}</TableCell>
                  <TableCell>{money(d.vehicle_price)}</TableCell>
                  <TableCell>{money(d.sale_fee)}</TableCell>
                  <TableCell>{money(d.buy_fee)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default D2D;
