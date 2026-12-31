import { useEffect, useState } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { unmatchedApi, type UnmatchedPage } from "@/lib/costReportsApi";
import { count, Fold, money } from "./CostParts";

// titles-dealers-reps package (2026-12-04): the lines of the last upload of each sheet whose stock number or VIN
// matches no car in the book. They are kept here so nobody has to re-read the upload message; they are in no total
// until the car is in the book and the sheet is uploaded again.

const FEED_NAME: Record<string, string> = {
  pdi: "PDI",
  retail_pdi: "RETAIL PDI",
  transport_in: "IN TRANS",
  transport_out: "OUT TRANS",
  kicked_trans: "KICKED TRANS",
};

export function UnmatchedLines({ area, version }: { area: "recon" | "transport"; version: number }) {
  const [data, setData] = useState<UnmatchedPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      unmatchedApi(area, q.trim())
        .then((d) => live && (setData(d), setError(null)))
        .catch((e) => live && setError(e instanceof Error ? e.message : "Failed to load the lines"));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [area, q, version]);

  const hint = data ? `${count(data.total.lines)} lines · ${money(data.total.amount)}` : undefined;

  return (
    <Fold title="Lines that match no car" hint={hint}>
      <div className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          From the last upload of each sheet: lines whose stock number or VIN is not a car in the book, or fits more than one. They are not in any total
          on this page. Once the car is in the book, upload the sheet again and the line is counted.
        </p>
        <Input className="h-9 w-64" placeholder={area === "recon" ? "Stock #, VIN, vendor, invoice…" : "Stock #, VIN, hauler…"} value={q} onChange={(e) => setQ(e.target.value)} />
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!data && !error && <Skeleton className="h-24 w-full" />}
        {data && data.lines.length === 0 && <p className="text-sm text-muted-foreground">{q ? "No line matches that." : "Every line of the last uploads matched a car."}</p>}
        {data && data.lines.length > 0 && (
          <div className="overflow-x-auto">
            <Paged rows={data.lines} size={50} resetKey={null}>
              {(page) => (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Sheet</TableHead>
                      <TableHead>Stock</TableHead>
                      <TableHead>VIN</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>{area === "recon" ? "Vendor" : "Hauler"}</TableHead>
                      {area === "recon" && <TableHead>Invoice</TableHead>}
                      <TableHead>What</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Why</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="whitespace-nowrap text-xs">{FEED_NAME[l.feed] || l.feed}</TableCell>
                        <TableCell className="font-mono text-xs">{l.stock_number || "—"}</TableCell>
                        <TableCell className="font-mono text-xs">{l.vin || "—"}</TableCell>
                        <TableCell className="whitespace-nowrap tabular-nums">{l.line_date || "—"}</TableCell>
                        <TableCell>{l.vendor || "—"}</TableCell>
                        {area === "recon" && <TableCell className="font-mono text-xs">{l.invoice_number || "—"}</TableCell>}
                        <TableCell>{l.description || "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(l.amount)}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{l.why}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Paged>
            {data.total.lines > data.lines.length && <p className="mt-2 text-xs text-muted-foreground">The first {count(data.lines.length)} of {count(data.total.lines)}; type in the box to narrow them.</p>}
          </div>
        )}
      </div>
    </Fold>
  );
}
