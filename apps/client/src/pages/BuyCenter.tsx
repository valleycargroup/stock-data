import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { buyCenterApi, type BuyCenterLeaderboardEntry, type BuyCenterCommResult } from "@/lib/api";
import CsvUploadButton from "@/components/CsvUploadButton";

function money(v: number): string {
  return `$${Math.round(v).toLocaleString()}`;
}

function describeBcImport(result: BuyCenterCommResult): string {
  return `${result.inserted} lines loaded, replacing the ${result.replaced} from the last upload. ${result.skippedDuplicate} identical lines in the file counted once; ${result.unmatchedVehicle} rows had no matching vehicle.`;
}

const BuyCenter = () => {
  const { toast } = useToast();
  const [rows, setRows] = useState<BuyCenterLeaderboardEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  function refresh() {
    return buyCenterApi.list().then(setRows).catch((error) => {
      toast({
        variant: "destructive",
        title: "Failed to load Buy Center commissions",
        description: error instanceof Error ? error.message : undefined,
      });
    });
  }

  useEffect(() => {
    refresh().finally(() => setIsLoading(false));
  }, [toast]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Buy Center</h1>
        <CsvUploadButton
          label="Import BUY_CENTER_COMM"
          onUpload={buyCenterApi.import}
          describeResult={describeBcImport}
          onSuccess={refresh}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        Commission lines grouped by person. A hand-entry form for one-off lines isn't built yet (see VB-817) — bulk
        entry is via the CSV import above.
      </p>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">By person</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Lines</TableHead>
                <TableHead>Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading &&
                Array.from({ length: 6 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 3 }).map((__, j) => (
                      <TableCell key={j}>
                        <Skeleton className="h-4 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              {!isLoading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} className="text-center text-muted-foreground">
                    No BC commission data yet.
                  </TableCell>
                </TableRow>
              )}
              {!isLoading &&
                rows.map((row) => (
                  <TableRow key={row.staff_id}>
                    <TableCell className="font-medium">
                      <Link to={`/buy-center/${encodeURIComponent(row.staff_id)}`} className="hover:underline">
                        {row.staff_id}
                      </Link>
                    </TableCell>
                    <TableCell>{row.count}</TableCell>
                    <TableCell>{money(row.total)}</TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default BuyCenter;
