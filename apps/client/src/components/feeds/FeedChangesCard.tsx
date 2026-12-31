import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Paged } from "@/components/layout/usePaged";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { FeedChangeRow } from "@/lib/api";

const FIELD_LABEL: Record<string, string> = {
  sale_price: "Sale price",
  sale_date: "Sale date",
  buy_fee: "Buy fee",
  sold_to: "Sold to",
  purchase_price: "Purchase price",
  purchase_date: "Purchase date",
  stock_number: "Stock #",
  delivered_at: "Delivered",
};

// The latest values a feed wrote into the book (vehicle_change on the server).
const FeedChangesCard = ({ feed, rows }: { feed: string; rows: FeedChangeRow[] }) => (
  <Card>
    <CardHeader>
      <CardTitle className="text-sm font-semibold text-muted-foreground">Written by the {feed} feed (latest 50)</CardTitle>
    </CardHeader>
    <CardContent>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet.</p>
      ) : (
        <Paged rows={rows} size={50} resetKey={null}>
          {(page) => (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>VIN</TableHead>
                  <TableHead>Field</TableHead>
                  <TableHead>Was</TableHead>
                  <TableHead>Now</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.map((c, i) => (
                  <TableRow key={`${c.vin}-${c.field}-${i}`}>
                    <TableCell>{new Date(c.changedAt).toLocaleString()}</TableCell>
                    <TableCell className="font-medium">{c.vin}</TableCell>
                    <TableCell>{FIELD_LABEL[c.field] ?? c.field}</TableCell>
                    <TableCell>{c.oldValue ?? "blank"}</TableCell>
                    <TableCell>{c.newValue ?? "blank"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Paged>
      )}
    </CardContent>
  </Card>
);

export default FeedChangesCard;
