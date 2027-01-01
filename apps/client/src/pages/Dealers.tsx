import { useCallback, useEffect, useState } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Link, useSearchParams } from "react-router-dom";
import { Handshake, Table2 } from "lucide-react";
import { PageTabs } from "@/components/PageTabs";
import DealerPaymentSheet from "@/components/dealers/DealerPaymentSheet";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { dealerBookApi, dealerLinkKey, type CheckStatusImportResult, type DealerBookSummary } from "@/lib/dealerBookApi";
import StatTile from "@/components/dashboard/StatTile";
import ExportButton from "@/components/ExportButton";
import CsvUploadButton from "@/components/CsvUploadButton";
import DealerCarsDialog, { type DealerCarsTarget } from "@/components/dealers/DealerCarsDialog";

function money(v: number): string {
  return `$${Math.round(v).toLocaleString()}`;
}

function describeCheckStatus(r: CheckStatusImportResult): string {
  return `${r.notes} chase notes loaded from ${r.rawRows} rows (${r.inBook} match a car in the book, ${r.onOwedCars} on cars still owed), replacing the ${r.replaced} from the last upload.`;
}

const TABS = [
  { key: "dealers" as const, label: "By dealer", icon: Handshake },
  { key: "sheet" as const, label: "Sheet view", icon: Table2 },
];

const Dealers = () => {
  const [params, setParams] = useSearchParams();
  const onSheet = params.get("view") === "sheet";
  const { toast } = useToast();
  const [summary, setSummary] = useState<DealerBookSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<DealerCarsTarget | null>(null);

  const refresh = useCallback(
    () =>
      dealerBookApi
        .summary()
        .then(setSummary)
        .catch((error) => {
          toast({
            variant: "destructive",
            title: "Failed to load dealers",
            description: error instanceof Error ? error.message : undefined,
          });
        }),
    [toast],
  );

  useEffect(() => {
    refresh().finally(() => setIsLoading(false));
  }, [refresh]);

  // how many dealers the dealer table holds (0 until the first pull from the Auction)
  const [dealerTable, setDealerTable] = useState(0);
  useEffect(() => {
    dealerBookApi
      .tableStatus()
      .then((s) => setDealerTable(s.dealers))
      .catch(() => setDealerTable(0));
  }, []);

  if (isLoading || !summary) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  // Darren: without a search the table shows the dealers who owe; a search reaches every dealer in the book.
  // A dealer from the dealer table is found by its own name or any sheet name under it.
  const q = query.trim().toUpperCase();
  const rows = q
    ? summary.dealers.filter((d) => [d.dealer, ...(d.aka ?? [])].some((n) => n.toUpperCase().includes(q)))
    : summary.dealers.filter((d) => d.owedN > 0);
  const maxOwed = Math.max(0, ...rows.map((r) => r.owedAmt));
  const chase = summary.chase;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Dealers</h1>
        <div className="flex flex-wrap gap-2">
          <CsvUploadButton permission="dealers.upload_check_status"
            label="Import CHECK_STATUS"
            onUpload={dealerBookApi.importCheckStatus}
            describeResult={describeCheckStatus}
            onSuccess={refresh}
          />
          <ExportButton sheet="check_status" tab="CHECK_STATUS" permission="dealers.export_check_status" />
        </div>
      </div>
      <PageTabs tabs={TABS} open={onSheet ? "sheet" : "dealers"} onOpen={(k) => setParams(k === "sheet" ? { view: "sheet" } : {})} />
      {onSheet && <DealerPaymentSheet onSaved={refresh} />}
      {!onSheet && (
      <>
      <p className="text-sm text-muted-foreground">
        Every dealer who owes: sold, not yet paid. Days owed are counted to {summary.asOf}, the newest date in the book. Click a
        dealer for their whole position and a statement.
      </p>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatTile
          label="Dealers owing"
          value={summary.owing.dealers.toLocaleString()}
          sublabel={`${money(summary.owing.amount)} on ${summary.owing.units.toLocaleString()} vehicles`}
          onClick={() => setTarget({ set: "owed", title: "Every vehicle owed for" })}
        />
        <StatTile
          label="Fully exposed"
          value={money(summary.exposed.amount)}
          sublabel={`${summary.exposed.units.toLocaleString()} vehicles · car and title gone`}
          negative={summary.exposed.units > 0}
          onClick={() => setTarget({ set: "exposed", title: "Car and title gone, still not paid" })}
        />
        <StatTile
          label="Over 30 days"
          value={money(summary.over30.amount)}
          sublabel={`${summary.over30.units.toLocaleString()} vehicles${summary.oldest ? ` · oldest ${summary.oldest.days}d${summary.oldest.dealer ? ` (${summary.oldest.dealer})` : ""}` : ""}`}
          negative={summary.over30.units > 0}
          onClick={() => setTarget({ set: "over30", title: "Owed more than 30 days" })}
        />
        <StatTile label="Dealers in the book" value={summary.dealersInBook.toLocaleString()} sublabel="every dealer ever sold a car" />
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-sm font-semibold text-muted-foreground">By dealer</CardTitle>
          <Input
            type="search"
            placeholder="Find a dealer"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 w-64"
          />
        </CardHeader>
        <CardContent>
          <Paged rows={rows} size={50} resetKey={q}>
            {(page) => (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Dealer</TableHead>
                    <TableHead className="text-right">Bought</TableHead>
                    <TableHead className="text-right">Owes on</TableHead>
                    <TableHead className="text-right">Owed</TableHead>
                    <TableHead className="w-32" />
                    <TableHead className="text-right">Exposed</TableHead>
                    <TableHead className="text-right">Oldest</TableHead>
                    <TableHead className="text-right">Chase notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center text-muted-foreground">
                        {q ? "No dealer in the book matches that." : "No outstanding receivables."}
                      </TableCell>
                    </TableRow>
                  )}
                  {page.map((d) => (
                    <TableRow key={dealerLinkKey(d)}>
                      <TableCell className="font-medium">
                        <Link to={`/dealers/${encodeURIComponent(dealerLinkKey(d))}`} className="text-primary hover:underline">
                          {d.dealer}
                        </Link>
                        {d.aka && d.aka.length > 0 && (
                          <div className="text-xs font-normal text-muted-foreground">also known as {d.aka.join(", ")}</div>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{d.bought.toLocaleString()}</TableCell>
                      <TableCell className="text-right tabular-nums">{d.owedN ? d.owedN : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{d.owedAmt ? money(d.owedAmt) : "—"}</TableCell>
                      <TableCell>
                        {d.owedAmt > 0 && maxOwed > 0 && (
                          <div className="h-2 rounded bg-primary/70" style={{ width: `${Math.max(4, (d.owedAmt / maxOwed) * 100)}%` }} />
                        )}
                      </TableCell>
                      <TableCell className={`text-right tabular-nums ${d.expAmt > 0 ? "text-destructive" : "text-muted-foreground"}`}>
                        {d.expAmt ? money(d.expAmt) : "—"}
                      </TableCell>
                      <TableCell className={`text-right tabular-nums ${d.oldest > 30 ? "text-destructive" : ""}`}>
                        {d.owedN ? `${d.oldest}d` : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">{d.notes || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Paged>
          {!q && (
            <p className="mt-3 text-xs text-muted-foreground">
              Showing the {summary.owing.dealers.toLocaleString()} dealers who owe. Search to reach any of the{" "}
              {summary.dealersInBook.toLocaleString()} in the book.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Michelle's chase notes (CHECK_STATUS)</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          {chase.uploadedAt ? (
            <p>
              {chase.notes.toLocaleString()} notes from the upload of {new Date(chase.uploadedAt).toLocaleString()}
              {chase.uploadedBy ? ` by ${chase.uploadedBy}` : ""}. {chase.onOwedCars.toLocaleString()} sit on a car still owed for
              and show under that car on the dealer's page; {chase.owedWithoutNote.toLocaleString()} owed cars have no note yet.
            </p>
          ) : (
            <p>No CHECK_STATUS file has been uploaded. Use Import CHECK_STATUS above; each upload replaces the last.</p>
          )}
          <p className="mt-1 text-xs">Only the CHECK STATUS column is read, matched to the car by VIN. Every other column on that sheet copies the main sheet.</p>
        </CardContent>
      </Card>

      {/* only once dealers have been copied from the Auction: until then the tab is exactly as it was */}
      {dealerTable > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">Match dealer names</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
            <p>
              {dealerTable.toLocaleString()} dealers are in Stock Data, copied from the Auction. Sheet names that are not linked to
              one of them yet still show above under the name, as before. Link them to the dealer they mean, or keep them as
              local dealers.
            </p>
            <Button asChild size="sm" variant="outline">
              <Link to="/dealer-names">Match dealer names</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <DealerCarsDialog target={target} onClose={() => setTarget(null)} />
      </>
      )}
    </div>
  );
};

export default Dealers;
