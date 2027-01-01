import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useKept } from "@/lib/listMemory";
import { transportApi, isTechSupport, type CostLineResult, matchNote } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { transportReportApi, type Leg, type LineFilters, type Market, type TransportReport } from "@/lib/costReportsApi";
import ExportButton from "@/components/ExportButton";
import CostSheetView, { CostTabs, useSheetTab } from "@/components/costs/CostSheetView";
import CsvUploadButton from "@/components/CsvUploadButton";
import SheetButtons from "@/components/SheetButtons";
import { UnmatchedLines } from "@/components/costs/UnmatchedLines";
import { Bar, Fold, GroupTable, LineTable, MarketPicker, PayRunTable, count, money, useScrollTo } from "@/components/costs/CostParts";

// Darren's Transport tab (part4e_trans.js): three books, not one. Inbound is the cost of collecting a
// car we bought, outbound of delivering one we sold, kicked of a deal that came apart (paid twice,
// earned nothing). A load is one transport line.

function describeCostLineImport(result: CostLineResult): string {
  return `${result.inserted} lines loaded, replacing the ${result.replaced} from the last upload. ${result.skippedDuplicate} identical lines in the file counted once; ${result.unmatchedVehicle} rows had no matching vehicle.${matchNote(result)}`;
}

const num = "text-right tabular-nums";

function LegCard({ title, leg, negative, onClick }: { title: string; leg: Leg; negative?: boolean; onClick: () => void }) {
  return (
    <Card className="transition-colors hover:border-primary">
      <button type="button" onClick={onClick} className="w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <CardContent className="p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</div>
          <div className={`mt-1 text-2xl font-semibold ${negative && leg.amount ? "text-destructive" : ""}`}>{money(leg.amount)}</div>
          <div className="mt-1 text-xs text-muted-foreground">
            {count(leg.loads)} loads{leg.loads ? ` · ${money(leg.perLoad)} each` : ""}
          </div>
          {leg.byMarket.length > 0 && (
            <table className="mt-3 w-full text-xs">
              <tbody>
                {leg.byMarket.map((m) => (
                  <tr key={m.market}>
                    <td className="py-0.5 text-muted-foreground">{m.market}</td>
                    <td className="py-0.5 text-right tabular-nums">{count(m.loads)}</td>
                    <td className="py-0.5 text-right tabular-nums">{money(m.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="mt-2 text-xs text-primary">See the loads</div>
        </CardContent>
      </button>
    </Card>
  );
}

const Transport = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [market, setMarket] = useKept<Market>("transport.market", "");
  const [report, setReport] = useState<TransportReport | null>(null);
  const [filters, setFilters] = useState<LineFilters>({});
  const [kickFilters, setKickFilters] = useState<LineFilters>({ leg: "kick" });
  const [version, setVersion] = useState(0);
  const sheetTab = useSheetTab();
  const lines = useScrollTo();

  const refresh = useCallback(() => {
    return transportReportApi
      .report(market)
      .then(setReport)
      .catch((error) => {
        toast({ variant: "destructive", title: "Failed to load the transport report", description: error instanceof Error ? error.message : undefined });
      });
  }, [market, toast]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const show = (f: LineFilters) => {
    setFilters(f);
    lines.go();
  };
  const afterUpload = () => {
    setVersion((v) => v + 1);
    return refresh();
  };

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold">Transport</h1>
      <div className="flex flex-wrap items-center gap-2">
        <MarketPicker value={market} onChange={setMarket} />
        <SheetButtons
          rows={[
            {
              upload: <CsvUploadButton permission="transport.upload" label="Import IN_TRANS" onUpload={transportApi.importIn} describeResult={describeCostLineImport} onSuccess={afterUpload} />,
              export: <ExportButton sheet="in_trans" tab="IN_TRANS" permission="transport.export" />,
            },
            {
              upload: <CsvUploadButton permission="transport.upload" label="Import OUT_TRANS" onUpload={transportApi.importOut} describeResult={describeCostLineImport} onSuccess={afterUpload} />,
              export: <ExportButton sheet="out_trans" tab="OUT_TRANS" permission="transport.export" />,
            },
            {
              upload: <CsvUploadButton permission="transport.upload" label="Import KICKED_TRANS" onUpload={transportApi.importKicked} describeResult={describeCostLineImport} onSuccess={afterUpload} />,
              export: <ExportButton sheet="kicked_trans" tab="KICKED_TRANS" permission="transport.export" />,
            },
          ]}
        />
      </div>
    </div>
  );

  if (sheetTab) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <CostTabs />
        <CostSheetView key={version} area="transport" market={market} onSaved={refresh} />
      </div>
    );
  }

  if (!report) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <CostTabs />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  const monthMax = report.monthly.reduce((m, r) => Math.max(m, r.all), 0);
  const kick = report.legs.kick;

  return (
    <div className="flex flex-col gap-6">
      {header}
      <CostTabs />
      <p className="text-sm text-muted-foreground">Inbound, outbound and kicked kept apart. Pick a market above for Phoenix or Dallas on its own.</p>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <LegCard title="Inbound" leg={report.legs.in} onClick={() => show({ leg: "in" })} />
        <LegCard title="Outbound" leg={report.legs.out} onClick={() => show({ leg: "out" })} />
        <LegCard title="Kicked" leg={kick} negative onClick={() => show({ leg: "kick" })} />
        <LegCard title="All transport" leg={report.legs.all} onClick={() => show({})} />
      </div>

      <Fold title="When the haulers were paid" hint={`${count(report.pay.paidLines)} of ${count(report.legs.all.loads)} on a run`} defaultOpen>
        <PayRunTable pay={report.pay} onRun={(d) => show({ paidRun: d })} onUnpaid={() => show({ paid: "no" })} />
      </Fold>

      <Fold title="Each leg, month by month" defaultOpen>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Month</TableHead>
              <TableHead className="text-right">Inbound</TableHead>
              <TableHead className="text-right">Outbound</TableHead>
              <TableHead className="text-right">Kicked</TableHead>
              <TableHead className="w-32" />
              <TableHead className="text-right">All</TableHead>
              <TableHead className="text-right">Loads</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.monthly.map((m) => (
              <TableRow key={m.month} className="cursor-pointer" onClick={() => show({ month: m.month })}>
                <TableCell className="font-medium tabular-nums">{m.month}</TableCell>
                <TableCell className={num}>{money(m.in)}</TableCell>
                <TableCell className={num}>{money(m.out)}</TableCell>
                <TableCell className={`${num} ${m.kick ? "text-destructive" : ""}`}>{m.kick ? money(m.kick) : "—"}</TableCell>
                <TableCell>
                  <Bar value={m.all} max={monthMax} />
                </TableCell>
                <TableCell className={num}>{money(m.all)}</TableCell>
                <TableCell className={num}>{count(m.loads)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="mt-2 text-xs text-muted-foreground">The last 14 months with loads, by the date of the load. Click a month for its loads.</p>
      </Fold>

      <Fold title="Haulers" hint={`${count(report.haulers.count)} of them`}>
        <GroupTable label="Hauler" countLabel="Loads" groups={report.haulers.rows} total={report.haulers.count} onPick={(k) => show({ vendor: k })} showPaid />
      </Fold>

      <Fold title="Lanes" hint={`${count(report.lanes.count)} distinct`}>
        <GroupTable label="Lane" countLabel="Loads" groups={report.lanes.rows} total={report.lanes.count} onPick={(k) => show({ what: k })} />
      </Fold>

      {kick.loads > 0 && (
        <Fold title="Kicked transport: what the unwinds cost" hint={`${money(kick.amount)} on ${count(kick.loads)} loads`}>
          <p className="mb-3 text-xs text-muted-foreground">
            A car that comes back is hauled twice and earns nothing on the second trip. This is the only transport number that should never grow.
          </p>
          <LineTable area="transport" market={market} filters={kickFilters} setFilters={(f) => setKickFilters({ ...f, leg: "kick" })} load={transportReportApi.lines} />
        </Fold>
      )}

      {isTechSupport(user) && <UnmatchedLines area="transport" version={version} />}

      <div ref={lines.ref}>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">Every load</CardTitle>
          </CardHeader>
          <CardContent>
            <LineTable key={version} area="transport" market={market} filters={filters} setFilters={setFilters} load={transportReportApi.lines} />
          </CardContent>
        </Card>
      </div>

      <p className="text-xs text-muted-foreground">
        From the IN_TRANS, OUT_TRANS and KICKED_TRANS uploads ({count(report.sources.sheet)} loads) and Fleet Command ({count(report.sources.fleetCommand)} loads). Where both
        have a car's loads of one leg, Fleet Command's are used and the sheet's are set aside, not counted (Settings &gt; Connections). Fleet Command's loads carry no lane. Loads whose stock number matches no car in the book
        are not counted here; they are listed under "Lines that match no car". Market is the car's market in the book.
      </p>
    </div>
  );
};

export default Transport;
