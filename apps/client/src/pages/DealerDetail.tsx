import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { dealersApi, type DealerDetail as DealerDetailType } from "@/lib/api";

function money(v: string): string {
  const n = Number(v);
  return Number.isFinite(n) ? `$${Math.round(n).toLocaleString()}` : "—";
}

function shortDate(v: string | null): string {
  return v ? v.slice(0, 10) : "—";
}

function daysOutstanding(saleDate: string | null): number | null {
  if (!saleDate) return null;
  const diff = Date.now() - new Date(saleDate).getTime();
  return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
}

const DealerDetail = () => {
  const { dealer } = useParams<{ dealer: string }>();
  const { toast } = useToast();
  const [detail, setDetail] = useState<DealerDetailType | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!dealer) return;
    setIsLoading(true);
    dealersApi
      .get(dealer)
      .then(setDetail)
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load dealer",
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setIsLoading(false));
  }, [dealer, toast]);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!detail) {
    return <p className="text-muted-foreground">No outstanding vehicles found for this dealer.</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">{detail.dealer}</h1>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">
            Outstanding vehicles ({detail.vehicles.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>VIN</TableHead>
                <TableHead>Stock #</TableHead>
                <TableHead>Sale price</TableHead>
                <TableHead>Sale date</TableHead>
                <TableHead>Days outstanding</TableHead>
                <TableHead>Delivered</TableHead>
                <TableHead>Title</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {detail.vehicles.map((v) => (
                <TableRow key={v.id}>
                  <TableCell>
                    <Link to={`/vehicles/${v.id}`} className="hover:underline">
                      {v.vin}
                    </Link>
                  </TableCell>
                  <TableCell>{v.stock_number ?? "—"}</TableCell>
                  <TableCell>{money(v.sale_price)}</TableCell>
                  <TableCell>{shortDate(v.sale_date)}</TableCell>
                  <TableCell>{daysOutstanding(v.sale_date) ?? "—"}</TableCell>
                  <TableCell>{v.delivered_at ? "Yes" : "No"}</TableCell>
                  <TableCell>{v.title_status ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default DealerDetail;
