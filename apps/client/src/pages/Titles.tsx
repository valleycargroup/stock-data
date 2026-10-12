import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { titlesApi, drivewayApi, type TitlesSummary, type DrivewaySummary, type VehicleTitleInfo, type TitleFeedResult, type DrivewayImportResult } from "@/lib/api";
import StatTile from "@/components/dashboard/StatTile";
import CsvUploadButton from "@/components/CsvUploadButton";

function describeTitleFeed(result: TitleFeedResult): string {
  const buyback = result.sentToBuybackRow ? ` ${result.sentToBuybackRow} went to a buyback row.` : "";
  return `${result.matched} of ${result.withVin} rows matched a vehicle (${result.rawRows} raw rows).${buyback}`;
}

function describeDrivewayImport(result: DrivewayImportResult): string {
  return `${result.inserted} new, ${result.updated} updated (${result.withVin} of ${result.rawRows} rows had a VIN).`;
}

function shortDate(v: string | null): string {
  return v ? v.slice(0, 10) : "—";
}

const Titles = () => {
  const { toast } = useToast();
  const [titles, setTitles] = useState<TitlesSummary | null>(null);
  const [driveway, setDriveway] = useState<DrivewaySummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<VehicleTitleInfo[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);

  async function handleSearch() {
    if (!query.trim()) return;
    setIsSearching(true);
    try {
      setResults(await titlesApi.search(query.trim()));
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Search failed",
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setIsSearching(false);
    }
  }

  function refresh() {
    return Promise.all([titlesApi.summary(), drivewayApi.summary()])
      .then(([t, d]) => {
        setTitles(t);
        setDriveway(d);
      })
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load titles/driveway",
          description: error instanceof Error ? error.message : undefined,
        });
      });
  }

  useEffect(() => {
    refresh().finally(() => setIsLoading(false));
  }, [toast]);

  if (isLoading || !titles || !driveway) {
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
        <h1 className="text-2xl font-semibold">Titles</h1>
        <div className="flex gap-2">
          <CsvUploadButton
            label="Import TITLES_SHIPPED"
            onUpload={titlesApi.importShipped}
            describeResult={describeTitleFeed}
            onSuccess={refresh}
          />
          <CsvUploadButton
            label="Import TITLE_PRESENT"
            onUpload={titlesApi.importPresent}
            describeResult={describeTitleFeed}
            onSuccess={refresh}
          />
          <CsvUploadButton
            label="Import TITLES_IN_HOUSE"
            onUpload={titlesApi.importInHouse}
            describeResult={describeTitleFeed}
            onSuccess={refresh}
          />
          <CsvUploadButton
            label="Import DRIVEWAY"
            onUpload={drivewayApi.import}
            describeResult={describeDrivewayImport}
            onSuccess={refresh}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatTile label="Sold" value={titles.totalSold.toLocaleString()} />
        <StatTile label="Shipped" value={titles.counts.shipped.toLocaleString()} />
        <StatTile label="In house" value={titles.counts.inHouse.toLocaleString()} />
        <StatTile label="Owed to us" value={titles.counts.owed.toLocaleString()} negative={titles.counts.owed > 0} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Find a vehicle</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex gap-2">
            <Input
              placeholder="VIN or stock #"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSearch()}
              className="max-w-xs"
            />
            <Button onClick={handleSearch} disabled={isSearching}>
              {isSearching ? "Searching…" : "Search"}
            </Button>
          </div>
          {results && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>VIN</TableHead>
                  <TableHead>Stock #</TableHead>
                  <TableHead>Sale date</TableHead>
                  <TableHead>Title status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {results.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-muted-foreground">
                      No matches.
                    </TableCell>
                  </TableRow>
                )}
                {results.map((v) => (
                  <TableRow key={v.id}>
                    <TableCell>
                      <Link to={`/titles/${v.id}`} className="hover:underline">
                        {v.vin}
                      </Link>
                    </TableCell>
                    <TableCell>{v.stock_number ?? "—"}</TableCell>
                    <TableCell>{shortDate(v.sale_date)}</TableCell>
                    <TableCell>{v.title_status ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">
            Titles owed ({titles.owed.length}{titles.counts.owed > titles.owed.length ? ` of ${titles.counts.owed}` : ""})
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>VIN</TableHead>
                <TableHead>Stock #</TableHead>
                <TableHead>Sale date</TableHead>
                <TableHead>Title status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {titles.owed.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-muted-foreground">
                    Nothing owed.
                  </TableCell>
                </TableRow>
              )}
              {titles.owed.map((v) => (
                <TableRow key={v.id}>
                  <TableCell>
                    <Link to={`/titles/${v.id}`} className="hover:underline">
                      {v.vin}
                    </Link>
                  </TableCell>
                  <TableCell>{v.stock_number ?? "—"}</TableCell>
                  <TableCell>{shortDate(v.sale_date)}</TableCell>
                  <TableCell>{v.title_status ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">
            Driveway chase list ({driveway.chaseListCount})
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-xs text-muted-foreground">
            The book closes a row; the register only raises one — {driveway.falsePositiveCount} row
            {driveway.falsePositiveCount === 1 ? "" : "s"} marked not-delivered in the register are excluded here
            because the book already shows a delivery date.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>VIN</TableHead>
                <TableHead>Vehicle</TableHead>
                <TableHead>Sold date</TableHead>
                <TableHead>Seller</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {driveway.chaseList.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-muted-foreground">
                    Nothing to chase.
                  </TableCell>
                </TableRow>
              )}
              {driveway.chaseList.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{r.vin}</TableCell>
                  <TableCell>
                    {r.year} {r.make} {r.model}
                  </TableCell>
                  <TableCell>{shortDate(r.sold_date)}</TableCell>
                  <TableCell>{r.seller ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default Titles;
