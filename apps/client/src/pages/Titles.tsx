import { useEffect, useState } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { titlesApi, drivewayApi, type TitlesSummary, type VehicleTitleInfo, type TitleFeedResult, type DrivewayImportResult } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import CsvUploadButton from "@/components/CsvUploadButton";
import SheetButtons from "@/components/SheetButtons";
import { titleBookApi, type TitleBook, type DrivewayRegister } from "@/lib/titleBookApi";
import TitleCarsDialog, { type TitleCarsTarget } from "@/components/titles/TitleCarsDialog";
import DrivewaySection from "@/components/titles/DrivewaySection";
import TitleBookSections from "@/components/titles/TitleBookSections";
import { Tile } from "@/components/titles/TitleParts";
import { titleNotesApi, type TitleNotesResult } from "@/lib/bookExtrasApi";

function describeTitleFeed(result: TitleFeedResult): string {
  const buyback = result.sentToBuybackRow ? ` ${result.sentToBuybackRow} went to a buyback row.` : "";
  return `${result.matched} of ${result.withVin} rows matched a vehicle (${result.rawRows} raw rows).${buyback}`;
}

function describeDrivewayImport(result: DrivewayImportResult): string {
  return `${result.inserted} new, ${result.updated} updated (${result.withVin} of ${result.rawRows} rows had a VIN).`;
}

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;

function shortDate(v: string | null): string {
  return v ? v.slice(0, 10) : "â€”";
}

const Titles = () => {
  const { toast } = useToast();
  const [titles, setTitles] = useState<TitlesSummary | null>(null);
  const [book, setBook] = useState<TitleBook | null>(null);
  const [driveway, setDriveway] = useState<DrivewayRegister | null>(null);
  const [target, setTarget] = useState<TitleCarsTarget | null>(null);
  const open = (title: string, ids: string[]) => setTarget({ title, ids });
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
    return Promise.all([titlesApi.summary(), titleBookApi.book(), titleBookApi.driveway()])
      .then(([t, b, d]) => {
        setTitles(t);
        setBook(b);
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

  if (isLoading || !titles || !book || !driveway) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Titles</h1>
        <SheetButtons
          rows={[
            {
              upload: <CsvUploadButton permission="titles.upload" label="Import TITLES_SHIPPED" onUpload={titlesApi.importShipped} describeResult={describeTitleFeed} onSuccess={refresh} />,
              export: <ExportButton sheet="titles_shipped" tab="TITLES_SHIPPED" permission="titles.export" />,
            },
            {
              upload: <CsvUploadButton permission="titles.upload" label="Import TITLE_PRESENT" onUpload={titlesApi.importPresent} describeResult={describeTitleFeed} onSuccess={refresh} />,
              export: <ExportButton sheet="title_present" tab="TITLE_PRESENT" permission="titles.export" />,
            },
            {
              upload: <CsvUploadButton permission="titles.upload" label="Import TITLES_IN_HOUSE" onUpload={titlesApi.importInHouse} describeResult={describeTitleFeed} onSuccess={refresh} />,
              export: <ExportButton sheet="titles_in_house" tab="TITLES_IN_HOUSE" permission="titles.export" />,
            },
            {
              upload: <CsvUploadButton permission="titles.upload_driveway" label="Import DRIVEWAY" onUpload={drivewayApi.import} describeResult={describeDrivewayImport} onSuccess={refresh} />,
              export: <ExportButton sheet="driveway" tab="DRIVEWAY" permission="titles.export_driveway" />,
            },
            {
              // titles-dealers-reps package (2026-12-04): title notes are added to each car's history, never overwritten
              upload: (
                <CsvUploadButton
                  permission="titles.upload"
                  label="Import TITLE_NOTES"
                  onUpload={titleNotesApi.import}
                  describeResult={(r: TitleNotesResult) =>
                    `${r.added} new notes kept, ${r.alreadyHad} already there (${r.withVin} rows with a VIN). ${r.matched} cars in the book, ${r.notInBook} not in the book yet (kept for when they arrive).`
                  }
                  onSuccess={refresh}
                />
              ),
              export: <ExportButton sheet="title_notes" tab="TITLE_NOTES" permission="titles.export_notes" />,
            },
          ]}
        />
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Tile label="Paid for, no title" value={book.tiles.paidNoTitle.cars.toLocaleString()} sub={book.tiles.paidNoTitle.atCost !== null ? `${money(book.tiles.paidNoTitle.atCost)} at cost` : undefined} negative={book.tiles.paidNoTitle.cars > 0} onClick={() => open("Paid for and no title in house", book.tiles.paidNoTitle.ids)} />
        <Tile label="Sold and still owed" value={book.tiles.soldOwed.cars.toLocaleString()} sub={book.tiles.soldOwed.owed !== null ? `${money(book.tiles.soldOwed.owed)} owed to us` : undefined} negative={book.tiles.soldOwed.cars > 0} onClick={() => open("Sold, owed, no title in house", book.tiles.soldOwed.ids)} />
        <Tile label="Unsold" value={book.tiles.unsold.cars.toLocaleString()} sub={book.tiles.unsold.atCost !== null ? `${money(book.tiles.unsold.atCost)} at cost` : undefined} onClick={() => open("Unsold, paid for, no title in house", book.tiles.unsold.ids)} />
        <Tile label="Inbound" value={book.tiles.inbound.cars.toLocaleString()} sub={book.feedsLoaded.shipped || book.feedsLoaded.present ? `${book.tiles.inbound.atAuction} at the auction Â· ${book.tiles.inbound.inPost} in the post` : "no feed loaded"} onClick={() => open("Title inbound: somebody has told us it is coming", book.tiles.inbound.ids)} />
      </div>
      <p className="text-xs text-muted-foreground">
        Of {titles.totalSold.toLocaleString()} sold: {titles.counts.shipped.toLocaleString()} shipped, {titles.counts.inHouse.toLocaleString()} with a title number, {titles.counts.owed.toLocaleString()} titles owed to the buyer (below).
      </p>
      <div className="rounded-md border px-4 py-3 text-sm">
        <b>Three states, and only a person can declare the last one.</b> <b>At the auction</b> and <b>in the post</b> are read off the auction's own notices (TITLE_PRESENT and TITLES_SHIPPED), so nobody types either.{" "}
        <b>In house</b> is a person marking the paper as received (status In House or Clear), or the certificate itself being on file. A notice can say a title is on a desk or in a van; it can never say one arrived here.
        Paid for means a paid-for date, or a CFAS payment date (CFAS funded it, so the seller was paid that day).
      </div>

      <TitleBookSections book={book} open={open} />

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
              {isSearching ? "Searchingâ€¦" : "Search"}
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
                    <TableCell>{v.stock_number ?? "â€”"}</TableCell>
                    <TableCell>{shortDate(v.sale_date)}</TableCell>
                    <TableCell>{v.title_status ?? "â€”"}</TableCell>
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
          <Paged rows={titles.owed} size={50} resetKey={null}>
            {(page) => (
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
                  {page.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell>
                        <Link to={`/titles/${v.id}`} className="hover:underline">
                          {v.vin}
                        </Link>
                      </TableCell>
                      <TableCell>{v.stock_number ?? "â€”"}</TableCell>
                      <TableCell>{shortDate(v.sale_date)}</TableCell>
                      <TableCell>{v.title_status ?? "â€”"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Paged>
        </CardContent>
      </Card>

      <DrivewaySection reg={driveway} open={open} />

      <TitleCarsDialog target={target} onClose={() => setTarget(null)} />
    </div>
  );
};

export default Titles;
