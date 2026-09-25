import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { dealersApi, type DealersSummary } from "@/lib/api";
import StatTile from "@/components/dashboard/StatTile";

function money(v: number): string {
  return `$${Math.round(v).toLocaleString()}`;
}

const Dealers = () => {
  const { toast } = useToast();
  const [summary, setSummary] = useState<DealersSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    dealersApi
      .summary()
      .then(setSummary)
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load dealers summary",
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setIsLoading(false));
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
      <h1 className="text-2xl font-semibold">Dealers</h1>
      <p className="text-sm text-muted-foreground">Every dealer who owes — sold, a dealer on file, not yet paid.</p>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        <StatTile label="Receivable" value={money(summary.totalReceivable)} />
        <StatTile label="Vehicles owed" value={summary.totalVehicles.toLocaleString()} />
        <StatTile label="Dealers" value={summary.dealerCount.toLocaleString()} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">By dealer</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Dealer</TableHead>
                <TableHead>Vehicles</TableHead>
                <TableHead>Owed</TableHead>
                <TableHead>Fully exposed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.dealers.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-muted-foreground">
                    No outstanding receivables.
                  </TableCell>
                </TableRow>
              )}
              {summary.dealers.map((d) => (
                <TableRow key={d.dealer}>
                  <TableCell className="font-medium">
                    <Link to={`/dealers/${encodeURIComponent(d.dealer)}`} className="hover:underline">
                      {d.dealer}
                    </Link>
                  </TableCell>
                  <TableCell>{d.count}</TableCell>
                  <TableCell>{money(d.total)}</TableCell>
                  <TableCell className={d.fullyExposedCount > 0 ? "text-destructive" : "text-muted-foreground"}>
                    {d.fullyExposedCount}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default Dealers;
