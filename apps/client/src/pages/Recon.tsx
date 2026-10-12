import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { reconApi, type ReconSummary, type CostLineResult } from "@/lib/api";
import StatTile from "@/components/dashboard/StatTile";
import CsvUploadButton from "@/components/CsvUploadButton";

function money(v: number): string {
  return `$${Math.round(v).toLocaleString()}`;
}

function describeCostLineImport(result: CostLineResult): string {
  return `${result.inserted} lines loaded, replacing the ${result.replaced} from the last upload. ${result.skippedDuplicate} identical lines in the file counted once; ${result.unmatchedVehicle} rows had no matching vehicle.`;
}

const COST_TYPE_LABEL: Record<string, string> = { pdi: "Wholesale PDI", retail_pdi: "Retail PDI" };

const Recon = () => {
  const { toast } = useToast();
  const [summary, setSummary] = useState<ReconSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  function refresh() {
    return reconApi.summary().then(setSummary).catch((error) => {
      toast({
        variant: "destructive",
        title: "Failed to load recon summary",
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

  const totalSpend = summary.totals.reduce((s, t) => s + t.total, 0);
  const totalCount = summary.totals.reduce((s, t) => s + t.count, 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Recon</h1>
        <div className="flex gap-2">
          <CsvUploadButton
            label="Import PDI"
            onUpload={reconApi.importPdi}
            describeResult={describeCostLineImport}
            onSuccess={refresh}
          />
          <CsvUploadButton
            label="Import RETAIL_PDI"
            onUpload={reconApi.importRetailPdi}
            describeResult={describeCostLineImport}
            onSuccess={refresh}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatTile label="Total recon spend" value={money(totalSpend)} sublabel={`${totalCount} lines`} />
        {summary.totals.map((t) => (
          <StatTile
            key={t.cost_type}
            label={COST_TYPE_LABEL[t.cost_type] ?? t.cost_type}
            value={money(t.total)}
            sublabel={`${t.count} lines`}
          />
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Top vendors</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vendor</TableHead>
                <TableHead>Lines</TableHead>
                <TableHead>Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.byVendor.map((v) => (
                <TableRow key={v.vendor}>
                  <TableCell className="font-medium">{v.vendor}</TableCell>
                  <TableCell>{v.count}</TableCell>
                  <TableCell>{money(v.total)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Heaviest cars</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>VIN</TableHead>
                <TableHead>Stock #</TableHead>
                <TableHead>Lines</TableHead>
                <TableHead>Total recon</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.heaviest.map((h) => (
                <TableRow key={h.vehicle_id}>
                  <TableCell>
                    <Link to={`/vehicles/${h.vehicle_id}`} className="hover:underline">
                      {h.vin}
                    </Link>
                  </TableCell>
                  <TableCell>{h.stock_number ?? "—"}</TableCell>
                  <TableCell>{h.count}</TableCell>
                  <TableCell className="font-medium">{money(h.total)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Reconciliation against the main sheet's own RECON column, and the count of unattributable lines (stock #
        named in the feed but not found in the book), aren't surfaced in-app yet — see VB-819.
      </p>
    </div>
  );
};

export default Recon;
