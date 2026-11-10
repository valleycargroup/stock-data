import { isAdmin } from "@/lib/api";
import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { repsApi, type RepLeaderboardEntry, type WholesaleCommResult } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import CsvUploadButton from "@/components/CsvUploadButton";

function money(v: number): string {
  return `$${Math.round(v).toLocaleString()}`;
}

function describeCommImport(result: WholesaleCommResult): string {
  return `${result.inserted} new, ${result.updated} updated (${result.unmatchedVehicle} rows had no matching vehicle).`;
}

const RepsList = () => {
  const { toast } = useToast();
  const { user } = useAuth();
  const [reps, setReps] = useState<RepLeaderboardEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  function refresh() {
    return repsApi.list().then(setReps).catch((error) => {
      toast({
        variant: "destructive",
        title: "Failed to load reps",
        description: error instanceof Error ? error.message : undefined,
      });
    });
  }

  const isRep = user?.role === "wholesale_rep";
  useEffect(() => {
    if (isRep) return; // a rep never gets the board (Darren, 8 Sept): they go straight to their own page
    refresh().finally(() => setIsLoading(false));
  }, [toast, isRep]);

  if (isRep) return <Navigate to="/reps/me" replace />;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Buyers &amp; Sellers</h1>
        {isAdmin(user?.role) && (
          <CsvUploadButton
            label="Import STOCK_DATA CSV (commissions)"
            onUpload={repsApi.import}
            describeResult={describeCommImport}
            onSuccess={refresh}
          />
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Leaderboard</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rep</TableHead>
                <TableHead>Units bought</TableHead>
                <TableHead>Buyer comm</TableHead>
                <TableHead>Units sold</TableHead>
                <TableHead>Seller comm</TableHead>
                <TableHead>Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading &&
                Array.from({ length: 6 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 6 }).map((__, j) => (
                      <TableCell key={j}>
                        <Skeleton className="h-4 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              {!isLoading && reps.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">
                    No commission data yet.
                  </TableCell>
                </TableRow>
              )}
              {!isLoading &&
                reps.map((rep) => (
                  <TableRow key={rep.staff_id}>
                    <TableCell className="font-medium">
                      <Link to={`/reps/${encodeURIComponent(rep.staff_id)}`} className="hover:underline">
                        {rep.staff_id}
                      </Link>
                    </TableCell>
                    <TableCell>{rep.buyerCount}</TableCell>
                    <TableCell>{money(rep.buyerTotal)}</TableCell>
                    <TableCell>{rep.sellerCount}</TableCell>
                    <TableCell>{money(rep.sellerTotal)}</TableCell>
                    <TableCell className="font-medium">{money(rep.totalCommission)}</TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default RepsList;
