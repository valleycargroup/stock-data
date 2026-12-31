import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import CsvUploadButton from "@/components/CsvUploadButton";
import ExportButton from "@/components/ExportButton";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";
import { money } from "@/lib/d2dBookApi";
import { goodwillApi, type GoodwillView } from "@/lib/dashboardD2dApi";

// The goodwill and assistance list (the GOODWILL_TP_ASSISTANCE sheet): each row lands on a D2D deal (added to its
// goodwill) or on a car in the book (its Adjustments band). Rows that match nothing are listed and counted nowhere.

const WHY: Record<string, string> = {
  not_found: "no deal or car with this stock # / VIN",
  ambiguous: "more than one deal or car could be meant",
  no_vin_or_stock: "no stock # or VIN",
};

export default function GoodwillCard({ onChange }: { onChange?: () => void }) {
  const { user } = useAuth();
  const [data, setData] = useState<GoodwillView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    goodwillApi.get().then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, []);
  useEffect(load, [load]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
        <CardTitle className="text-sm font-semibold text-muted-foreground">Goodwill and assistance list{data ? ` · ${data.rows.length} row${data.rows.length === 1 ? "" : "s"}` : ""}</CardTitle>
        <div className="flex flex-wrap gap-2">
          {can(user, "d2d.upload_goodwill") && (
            <CsvUploadButton permission="d2d.upload_goodwill"
              label="Import GOODWILL_TP_ASSISTANCE CSV"
              onUpload={goodwillApi.upload}
              describeResult={(r) =>
                `${r.loaded} row${r.loaded === 1 ? "" : "s"} loaded: ${r.onDeals} on D2D deals, ${r.onCars} on cars, ${r.unmatched} not matched.${r.skipped.length ? ` Skipped: ${r.skipped.join("; ")}` : ""}`
              }
              onSuccess={() => {
                load();
                onChange?.();
              }}
            />
          )}
          <ExportButton sheet="goodwill" tab="GOODWILL_TP_ASSISTANCE" permission="d2d.export_goodwill" />
        </div>
      </CardHeader>
      <CardContent>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {data && data.rows.length === 0 && <p className="text-sm text-muted-foreground">Nothing on the list yet. Goodwill typed on a deal still counts.</p>}
        {data && data.rows.length > 0 && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Stock # / VIN</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Who / company</TableHead>
                  <TableHead>Paid</TableHead>
                  <TableHead>Lands on</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.stock || r.vin}</TableCell>
                    <TableCell>
                      {r.type}
                      {r.note && <div className="text-xs text-muted-foreground">{r.note}</div>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.amount)}</TableCell>
                    <TableCell>{[r.who, r.company].filter(Boolean).join(" · ")}</TableCell>
                    <TableCell>{r.paid || "not paid"}</TableCell>
                    <TableCell>
                      {r.deal ? (
                        <Link className="underline" to={`/d2d/${r.deal}`}>
                          D2D deal {r.landsOn}
                        </Link>
                      ) : r.car ? (
                        <Link className="underline" to={`/vehicles/${r.car}`}>
                          car {r.landsOn}
                        </Link>
                      ) : (
                        <span className="text-destructive">Not matched: {WHY[r.why || "not_found"] || r.why}</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="mt-3 text-xs text-muted-foreground">
              On D2D deals: {data.onDeals.rows} row{data.onDeals.rows === 1 ? "" : "s"}, {money(data.onDeals.total)}, added to each deal's own goodwill and taken off its
              gross. On cars in the book: {data.onCars.rows}, {money(data.onCars.total)}, shown in the car's Adjustments (goodwill and assistance come out of
              the fee kept; no rep's commission moves). Not matched: {data.unmatched.rows}, {money(data.unmatched.total)}, counted nowhere until the stock # or
              VIN is put right. A row is matched to a D2D deal first (VIN, then stock #), then to a car. Each upload replaces the list.
              {data.uploadedAt ? ` Loaded ${new Date(data.uploadedAt).toLocaleString()}${data.uploadedBy ? ` by ${data.uploadedBy}` : ""}.` : ""}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
