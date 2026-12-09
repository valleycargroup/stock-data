import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adjustmentsApi, type CarAdjustments } from "@/lib/dashboardD2dApi";

// Darren's "Adjustments" band and "After the adjustments" (17 Sept car face): the standing adjustments (ADJ_RULES)
// and the goodwill / assistance register rows that hit this car. Shown only when there is one.

const money = (n: number | null) => (n === null ? "—" : `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

export default function VehicleAdjustments({ id }: { id: string }) {
  const [data, setData] = useState<CarAdjustments | null>(null);

  useEffect(() => {
    setData(null);
    adjustmentsApi.vehicle(id).then(setData).catch(() => setData(null));
  }, [id]);

  if (!data || data.lines.length === 0) return null;
  const a = data.after;
  const row = (label: string, value: string, strong = false, note?: string) => (
    <TableRow key={label}>
      <TableCell className={strong ? "font-semibold" : ""}>{label}</TableCell>
      <TableCell className={`text-right tabular-nums ${strong ? "font-semibold" : ""}`}>{value}</TableCell>
      <TableCell className="text-xs text-muted-foreground">{note ?? ""}</TableCell>
    </TableRow>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold text-muted-foreground">Adjustments</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>What</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>Company</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Hits</TableHead>
              <TableHead>Source</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.lines.map((l, i) => (
              <TableRow key={i}>
                <TableCell>
                  {l.what}
                  {l.note && <div className="text-xs text-muted-foreground">{l.note}</div>}
                </TableCell>
                <TableCell>{l.who || ""}</TableCell>
                <TableCell>{l.company || ""}</TableCell>
                <TableCell className="text-right tabular-nums">{money(l.amount)}</TableCell>
                <TableCell>{l.hits === "gross" ? "gross — before the split" : "buy / sell fees"}</TableCell>
                <TableCell>{l.source}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {a && (
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">After the adjustments</p>
            <Table>
              <TableBody>
                {row("Gross", money(a.gross))}
                {row("less outside commission", money(-a.outComm))}
                {row("Adjusted gross", money(a.grossAdj), true)}
                {row("less seller flat", money(-a.sellerFlat))}
                {row("The split starts at", money(a.splitBase), true)}
                {a.buyerRule !== null &&
                  row(
                    "Buyer 50% by the rule",
                    money(a.buyerRule),
                    false,
                    a.gap !== null && Math.abs(a.gap) > 0.005 ? `${money(a.gap)} against the ${money(a.buyerKeyed)} keyed` : "matches what was keyed",
                  )}
                {row("Buy fee", money(a.buyFee))}
                {row("less given back out of the fee", money(-a.feeGive))}
                {row("Fee the company kept", money(a.feeKept), true)}
              </TableBody>
            </Table>
            <p className="mt-2 text-xs text-muted-foreground">
              Outside commission is the only one of these that moves a rep's cheque. Goodwill, transportation assistance and promo
              assistance come out of the fee the company kept and leave every rep number exactly where it was.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
