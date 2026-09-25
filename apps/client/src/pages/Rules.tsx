import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  rulesApi,
  type FleetAuditSummary,
  type RulesVerifySummary,
  type DataCheckSummary,
} from "@/lib/api";

const Rules = () => {
  const { toast } = useToast();
  const [fleetAudit, setFleetAudit] = useState<FleetAuditSummary | null>(null);
  const [verify, setVerify] = useState<RulesVerifySummary | null>(null);
  const [dataCheck, setDataCheck] = useState<DataCheckSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    Promise.all([rulesApi.fleetAudit(), rulesApi.verify(), rulesApi.dataCheck()])
      .then(([f, v, d]) => {
        setFleetAudit(f);
        setVerify(v);
        setDataCheck(d);
      })
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load rules/data check",
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setIsLoading(false));
  }, [toast]);

  if (isLoading || !fleetAudit || !verify || !dataCheck) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Rules &amp; Data Check</h1>
      <p className="text-sm text-muted-foreground">
        Confidence travels with the rule — a hit rate with a real denominator, not a hypothesis. Re-verified against
        whatever's currently loaded, not cached from import time.
      </p>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Money rules</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rule</TableHead>
                <TableHead>Matched</TableHead>
                <TableHead>Hit rate</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {verify.rules.map((r) => (
                <TableRow key={r.name}>
                  <TableCell className="font-medium">{r.name}</TableCell>
                  <TableCell>
                    {r.matched} of {r.checked}
                  </TableCell>
                  <TableCell className={r.matched / r.checked < 0.5 ? "text-destructive" : ""}>
                    {r.checked > 0 ? `${((r.matched / r.checked) * 100).toFixed(1)}%` : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="mt-3 text-xs text-muted-foreground">
            GROSS/NET hit rates are low because BUY FEE isn't ingested anywhere yet (no source column, no feed) — the
            source GROSS/NET both subtract it and ours doesn't, so nearly every row differs by exactly that amount.
            TOTAL COST's high match rate is the real signal: recon/transport ingestion (VB-819) is working.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">
            Fleet audit — worth reviewing ({fleetAudit.worthReviewing.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {fleetAudit.worthReviewing.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing flagged.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>FLEET BC value</TableHead>
                  <TableHead>Count</TableHead>
                  <TableHead>Ruled as</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {fleetAudit.worthReviewing.map((v) => (
                  <TableRow key={v.value}>
                    <TableCell className="font-medium text-destructive">{v.value}</TableCell>
                    <TableCell>{v.count}</TableCell>
                    <TableCell>{v.channels.join(", ")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">All FLEET BC values</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Value</TableHead>
                <TableHead>Count</TableHead>
                <TableHead>Ruled as</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {fleetAudit.values.map((v) => (
                <TableRow key={v.value}>
                  <TableCell>{v.value}</TableCell>
                  <TableCell>{v.count}</TableCell>
                  <TableCell>{v.channels.join(", ")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Data check</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Check</TableHead>
                <TableHead>Count</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell>Total vehicles</TableCell>
                <TableCell>{dataCheck.totalVehicles.toLocaleString()}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Duplicate VINs</TableCell>
                <TableCell className={dataCheck.duplicateVinCount > 0 ? "text-destructive" : ""}>
                  {dataCheck.duplicateVinCount}
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Missing origin</TableCell>
                <TableCell>{dataCheck.missingOrigin.toLocaleString()}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Missing channel</TableCell>
                <TableCell className={dataCheck.missingChannel > 0 ? "text-destructive" : ""}>
                  {dataCheck.missingChannel}
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Sold with no delivery or dealer-paid date</TableCell>
                <TableCell>{dataCheck.soldNoDeliveryOrPaymentSignal.toLocaleString()}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default Rules;
