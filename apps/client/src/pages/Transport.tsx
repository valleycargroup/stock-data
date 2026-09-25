import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { transportApi, type TransportBookSummary, type TransportSummary } from "@/lib/api";
import StatTile from "@/components/dashboard/StatTile";

function money(v: number): string {
  return `$${Math.round(v).toLocaleString()}`;
}

function TransportBook({ title, book }: { title: string; book: TransportBookSummary }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold text-muted-foreground">{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <StatTile label="Total" value={money(book.total)} sublabel={`${book.count} lines`} />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Location</TableHead>
              <TableHead>Lines</TableHead>
              <TableHead>Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {book.byLocation.map((row) => (
              <TableRow key={row.location}>
                <TableCell className="font-medium">{row.location}</TableCell>
                <TableCell>{row.count}</TableCell>
                <TableCell>{money(row.total)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

const Transport = () => {
  const { toast } = useToast();
  const [summary, setSummary] = useState<TransportSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    transportApi
      .summary()
      .then(setSummary)
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load transport summary",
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
      <h1 className="text-2xl font-semibold">Transport</h1>
      <p className="text-sm text-muted-foreground">
        Three books: inbound, outbound, and kicked. PHX/DAL are shown as a location breakdown within each book rather
        than separate tabs for this first cut — see VB-819.
      </p>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <TransportBook title="Inbound" book={summary.in} />
        <TransportBook title="Outbound" book={summary.out} />
        <TransportBook title="Kicked" book={summary.kicked} />
      </div>
    </div>
  );
};

export default Transport;
