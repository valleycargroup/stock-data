import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import CsvUploadButton from "@/components/CsvUploadButton";
import ExportButton from "@/components/ExportButton";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";
import { money } from "@/lib/d2dBookApi";
import { d2dCostsApi, type D2dCostKind, type D2dCostsView } from "@/lib/dashboardD2dApi";

// The D2D deals' own transport and PDI: the four AUCTION_ sheets, each line matched to its deal by VIN or stock #.
// Whether they count is a setting (Settings > Book Rules (Dealer to Dealer)).

const KIND_LABEL: Record<D2dCostKind, string> = {
  in_trans: "Inbound transport",
  out_trans: "Outbound transport",
  kick_trans: "Kicked transport",
  pdi: "PDI",
};

export default function D2dCostsCard({ onChange }: { onChange?: () => void }) {
  const { user } = useAuth();
  const [data, setData] = useState<D2dCostsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    d2dCostsApi.get().then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, []);
  useEffect(load, [load]);
  const canUpload = can(user, "d2d.upload_costs");

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold text-muted-foreground">Transport and PDI on D2D deals (the AUCTION_ sheets)</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {data && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Sheet</TableHead>
                  <TableHead className="text-right">Lines</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Not matched</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.sheets.map((s) => (
                  <TableRow key={s.kind}>
                    <TableCell>
                      <span className="font-medium">{s.tab}</span>
                      <div className="text-xs text-muted-foreground">
                        {KIND_LABEL[s.kind]}
                        {s.uploadedAt ? ` · loaded ${new Date(s.uploadedAt).toLocaleString()}` : " · nothing loaded"}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{s.lines}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(s.total)}</TableCell>
                    <TableCell className={`text-right tabular-nums ${s.unmatched ? "text-destructive" : ""}`}>{s.unmatched}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap justify-end gap-2">
                        {canUpload && (
                          <CsvUploadButton permission="d2d.upload_costs"
                            label={`Import ${s.tab} CSV`}
                            onUpload={d2dCostsApi.upload(s.kind)}
                            describeResult={(r) =>
                              `${r.loaded} line${r.loaded === 1 ? "" : "s"} loaded (${money(r.total)}), ${r.matched} matched to a deal${r.unmatched.length ? `; not matched: ${r.unmatched.join(", ")}` : ""}.${r.skipped.length ? ` Skipped: ${r.skipped.join("; ")}` : ""}`
                            }
                            onSuccess={() => {
                              load();
                              onChange?.();
                            }}
                          />
                        )}
                        <ExportButton sheet={`auction_${s.kind}`} tab={s.tab} permission="d2d.export_costs" />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {data.lines.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Stock #</TableHead>
                    <TableHead>What</TableHead>
                    <TableHead>Vendor</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Deal</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="font-medium">{l.stock || l.vin}</TableCell>
                      <TableCell>
                        {KIND_LABEL[l.kind]}
                        {l.description && <div className="text-xs text-muted-foreground">{l.description}</div>}
                      </TableCell>
                      <TableCell>{l.vendor}</TableCell>
                      <TableCell>{l.date}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(l.amount)}</TableCell>
                      <TableCell>
                        {l.deal ? (
                          <Link className="underline" to={`/d2d/${l.deal}`}>
                            {l.landsOn}
                          </Link>
                        ) : (
                          <span className="text-destructive">{l.why === "ambiguous" ? "Not matched: more than one deal could be meant" : "Not matched: no D2D deal with this stock # / VIN"}</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <p className="text-xs text-muted-foreground">
              {data.counted
                ? "Counted (Settings > Book Rules (Dealer to Dealer)): an inbound or outbound line stands in for the deal's IN TRANS or OUT TRANS only where the AUCTION sheet left it blank, so the same bill is never counted twice; PDI and kicked-transport lines come off the deal's gross."
                : "Not counted (turned off in Settings > Book Rules (Dealer to Dealer)): the lines are listed here and on each deal only."}{" "}
              Each upload replaces that sheet's lines.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
