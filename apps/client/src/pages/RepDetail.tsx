import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { repsApi, type RepDetail as RepDetailType } from "@/lib/api";

function money(v: string): string {
  const n = Number(v);
  return Number.isFinite(n) ? `$${Math.round(n).toLocaleString()}` : "—";
}

function shortDate(v: string | null): string {
  return v ? v.slice(0, 10) : "—";
}

const RepDetail = () => {
  const { staffId } = useParams<{ staffId: string }>();
  const { toast } = useToast();
  const [detail, setDetail] = useState<RepDetailType | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!staffId) return;
    setIsLoading(true);
    repsApi
      .get(staffId)
      .then(setDetail)
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load rep",
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setIsLoading(false));
  }, [staffId, toast]);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!detail) {
    return <p className="text-muted-foreground">No commission lines found for this rep.</p>;
  }

  const buyerLines = detail.lines.filter((l) => l.commission_type === "wholesale_buyer");
  const sellerLines = detail.lines.filter((l) => l.commission_type === "wholesale_seller");

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">{detail.staff_id}</h1>

      {[
        { title: "As buyer", lines: buyerLines },
        { title: "As seller", lines: sellerLines },
      ].map(({ title, lines }) => (
        <Card key={title}>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">
              {title} ({lines.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {lines.length === 0 ? (
              <p className="text-sm text-muted-foreground">None.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>VIN</TableHead>
                    <TableHead>Stock #</TableHead>
                    <TableHead>Sale price</TableHead>
                    <TableHead>Sale date</TableHead>
                    <TableHead>Commission</TableHead>
                    <TableHead>Paid</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((line) => (
                    <TableRow key={line.id}>
                      <TableCell>
                        <Link to={`/vehicles/${line.vehicle_id}`} className="hover:underline">
                          {line.vin}
                        </Link>
                      </TableCell>
                      <TableCell>{line.stock_number ?? "—"}</TableCell>
                      <TableCell>{line.sale_price ? money(line.sale_price) : "—"}</TableCell>
                      <TableCell>{shortDate(line.sale_date)}</TableCell>
                      <TableCell>{money(line.amount)}</TableCell>
                      <TableCell>{shortDate(line.paid_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
};

export default RepDetail;
