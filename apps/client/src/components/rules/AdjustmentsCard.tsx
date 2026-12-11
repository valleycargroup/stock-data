import { Fragment, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import CsvUploadButton from "@/components/CsvUploadButton";
import ExportButton from "@/components/ExportButton";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";
import { adjustmentsApi, type AdjRulesView } from "@/lib/dashboardD2dApi";

// Standing adjustments (Darren's ADJ_RULES tab and his "Standing adjustment rules" check): each arrangement with a
// dealer, the days it runs, and the cars it hits. It never changes the headline gross; the car's page shows what
// it does to that car.

const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const day = (s: string | null) => {
  if (!s) return "";
  const [y, m, d] = s.split("-");
  return `${Number(m)}/${Number(d)}/${y}`;
};

export default function AdjustmentsCard() {
  const { user } = useAuth();
  const [data, setData] = useState<AdjRulesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    adjustmentsApi.rules().then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, []);
  useEffect(load, [load]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
        <CardTitle className="text-sm font-semibold text-muted-foreground">Standing adjustments{data ? ` · ${data.rules.length} rule${data.rules.length === 1 ? "" : "s"}` : ""}</CardTitle>
        <div className="flex flex-wrap gap-2">
          {can(user, "rules.upload_adj_rules") && (
            <CsvUploadButton permission="rules.upload_adj_rules"
              label="Import ADJ_RULES CSV"
              onUpload={adjustmentsApi.uploadRules}
              describeResult={(r) =>
                `${r.loaded} rule${r.loaded === 1 ? "" : "s"} loaded; ${r.carsHit} car${r.carsHit === 1 ? "" : "s"} hit, ${money(r.total)}.${r.skipped.length ? ` Skipped: ${r.skipped.join("; ")}` : ""}`
              }
              onSuccess={load}
            />
          )}
          <ExportButton sheet="adj_rules" tab="ADJ_RULES" permission="rules.export_adj_rules" />
        </div>
      </CardHeader>
      <CardContent>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {data && data.rules.length === 0 && <p className="text-sm text-muted-foreground">No standing adjustments loaded yet.</p>}
        {data && data.rules.length > 0 && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Dealer</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Comes out of</TableHead>
                  <TableHead>When buy fee is</TableHead>
                  <TableHead>Runs</TableHead>
                  <TableHead className="text-right">Cars</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rules.map((r) => (
                  <Fragment key={r.id}>
                    <TableRow>
                      <TableCell className="font-medium">{r.dealer}</TableCell>
                      <TableCell>
                        {r.type}
                        {r.note && <div className="text-xs text-muted-foreground">{r.note}</div>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.amount)}</TableCell>
                      <TableCell>{r.hits === "gross" ? "gross, before the split" : "the buy / sell fees"}</TableCell>
                      <TableCell>{r.whenBuyFee === null ? "any" : money(r.whenBuyFee)}</TableCell>
                      <TableCell>
                        {r.from ? `from ${day(r.from)}` : "from the start"} {r.to ? `to ${day(r.to)}` : "and still running"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {r.cars ? (
                          <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setOpen(open === r.id ? null : r.id)}>
                            {r.cars}
                          </Button>
                        ) : (
                          0
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.total)}</TableCell>
                    </TableRow>
                    {open === r.id && (
                      <TableRow>
                        <TableCell colSpan={8} className="bg-muted/40">
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                            {r.list.map((c) => (
                              <Link key={c.id} to={`/vehicles/${c.id}`} className="underline">
                                {c.stock || c.vin} · {day(c.saleDate)} · fee {money(c.buyFee)}
                              </Link>
                            ))}
                            {r.cars > r.list.length && <span className="text-muted-foreground">and {r.cars - r.list.length} more</span>}
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
            <div className="mt-3 space-y-1 text-xs text-muted-foreground">
              <p>
                {data.fees.cars
                  ? `${data.fees.cars} car${data.fees.cars === 1 ? "" : "s"} give ${money(data.fees.given)} back out of the fee: ${money(data.fees.collected)} in buy fees, ${money(data.fees.kept)} kept. Gross is untouched and no rep's cheque moves. `
                  : "No car gives anything back out of the fee. "}
                {data.outside.cars
                  ? `${data.outside.cars} car${data.outside.cars === 1 ? "" : "s"} carry ${money(data.outside.amount)} of outside commission, taken off the gross before the split: that one does move the buyer's half.`
                  : "No outside commission."}
              </p>
              <p>
                A rule hits a car sold to that dealer whose sale date (enter date while unsold) falls in the days it runs, and whose
                buy fee matches when the rule names one. A rule with no last day is still running: when an arrangement ends, put its
                last day in TO and add a new row, so older cars keep the old rule. Each upload replaces the list.
                {data.uploadedAt ? ` Loaded ${new Date(data.uploadedAt).toLocaleString()}${data.uploadedBy ? ` by ${data.uploadedBy}` : ""}.` : ""}
              </p>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
