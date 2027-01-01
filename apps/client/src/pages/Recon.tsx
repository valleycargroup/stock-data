import { useCallback, useEffect, useState } from "react";
import { usePaged } from "@/components/layout/usePaged";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useKept } from "@/lib/listMemory";
import { reconApi, isTechSupport, type CostLineResult, matchNote } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { UnmatchedLines } from "@/components/costs/UnmatchedLines";
import { reconReportApi, type LineFilters, type Market, type ReconCar, type ReconReport } from "@/lib/costReportsApi";
import StatTile from "@/components/dashboard/StatTile";
import FindCarBox, { carsCount, useFind } from "@/components/FindCarBox";
import ExportButton from "@/components/ExportButton";
import CostSheetView, { CostTabs, useSheetTab } from "@/components/costs/CostSheetView";
import CsvUploadButton from "@/components/CsvUploadButton";
import SheetButtons from "@/components/SheetButtons";
import { Bar, Fold, GroupTable, LineTable, MarketPicker, PayRunTable, count, money, useScrollTo } from "@/components/costs/CostParts";
import { bookConfigNow, locationLabel } from "@/lib/bookConfig";

// Darren's Recon tab (part4d_recon.js): what was actually spent, line by line, from the PDI and
// RETAIL PDI sheets, plus Fleet Command's recon where the sheet has none for the car.

function describeCostLineImport(result: CostLineResult): string {
  return `${result.inserted} lines loaded, replacing the ${result.replaced} from the last upload. ${result.skippedDuplicate} identical lines in the file counted once; ${result.unmatchedVehicle} rows had no matching vehicle.${matchNote(result)}`;
}

const num = "text-right tabular-nums";

function CarsTouchedDialog({ market, open, onClose }: { market: Market; open: boolean; onClose: () => void }) {
  const [data, setData] = useState<{ total: number; cars: ReconCar[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { q, setQ, find } = useFind(open);
  // a list of up to 1,000 cars, 100 to a page
  const { pageRows, pager } = usePaged(data?.cars ?? [], 100, find);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setData(null);
    setError(null);
    reconReportApi
      .cars(market, find)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Failed to list the cars"));
    return () => {
      live = false;
    };
  }, [open, market, find]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] w-[95vw] max-w-[95vw] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Cars with a recon line</DialogTitle>
          <DialogDescription>
            {data ? `${carsCount(data.total, find)}, most recon first${data.total > data.cars.length ? `, first ${data.cars.length} shown` : ""}. Click a VIN to open the car.` : "Loading…"}
          </DialogDescription>
        </DialogHeader>
        <FindCarBox id="recon-cars-search" value={q} onChange={setQ} placeholder="Find a car: VIN, stock # or dealer" />
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!data && !error && <Skeleton className="h-40 w-full" />}
        {data && (
          <Table>
            <TableHeader>
              <TableRow className="whitespace-nowrap">
                <TableHead>VIN</TableHead>
                <TableHead>Stock #</TableHead>
                <TableHead>Market</TableHead>
                <TableHead>Bought</TableHead>
                <TableHead>Sold</TableHead>
                <TableHead>Sold to</TableHead>
                <TableHead className="text-right">Recon</TableHead>
                <TableHead className="text-right">Total cost</TableHead>
                <TableHead className="text-right">Gross</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">
                    <Link to={`/vehicles/${c.id}`} className="hover:underline" onClick={onClose}>
                      {c.vin}
                    </Link>
                  </TableCell>
                  <TableCell>{c.stock_number || "—"}</TableCell>
                  <TableCell>{locationLabel(bookConfigNow(), c.location)}</TableCell>
                  <TableCell>{c.purchase_date || "—"}</TableCell>
                  <TableCell>{c.sale_date || "—"}</TableCell>
                  <TableCell>{c.sold_to || "—"}</TableCell>
                  <TableCell className={num}>{money(c.recon)}</TableCell>
                  <TableCell className={num}>{money(c.cost)}</TableCell>
                  <TableCell className={`${num} ${c.gross !== null && c.gross < 0 ? "text-destructive" : ""}`}>{money(c.gross)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      {data && pager}
      </DialogContent>
    </Dialog>
  );
}

const Recon = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [market, setMarket] = useKept<Market>("recon.market", "");
  const [report, setReport] = useState<ReconReport | null>(null);
  const [filters, setFilters] = useState<LineFilters>({});
  const [carLabel, setCarLabel] = useState<string | undefined>();
  const [carsOpen, setCarsOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const sheetTab = useSheetTab();
  const lines = useScrollTo();

  const refresh = useCallback(() => {
    return reconReportApi
      .report(market)
      .then(setReport)
      .catch((error) => {
        toast({ variant: "destructive", title: "Failed to load the recon report", description: error instanceof Error ? error.message : undefined });
      });
  }, [market, toast]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const show = (f: LineFilters, label?: string) => {
    setFilters(f);
    setCarLabel(label);
    lines.go();
  };
  const afterUpload = () => {
    setVersion((v) => v + 1);
    return refresh();
  };

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold">Recon</h1>
      <div className="flex flex-wrap items-center gap-2">
        <MarketPicker value={market} onChange={setMarket} />
        <SheetButtons
          rows={[
            {
              upload: <CsvUploadButton permission="recon.upload" label="Import PDI" onUpload={reconApi.importPdi} describeResult={describeCostLineImport} onSuccess={afterUpload} />,
              export: <ExportButton sheet="pdi" tab="PDI" permission="recon.export" />,
            },
            {
              upload: <CsvUploadButton permission="recon.upload" label="Import RETAIL_PDI" onUpload={reconApi.importRetailPdi} describeResult={describeCostLineImport} onSuccess={afterUpload} />,
              export: <ExportButton sheet="retail_pdi" tab="RETAIL_PDI" permission="recon.export" />,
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
        <CostSheetView key={version} area="recon" market={market} onSaved={refresh} />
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

  const monthMax = report.monthly.reduce((m, r) => Math.max(m, r.amount), 0);
  const heavyMax = report.heaviest.length ? report.heaviest[0].recon : 0;

  return (
    <div className="flex flex-col gap-6">
      {header}
      <CostTabs />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatTile label="Spent" value={money(report.spent.amount)} sublabel={`${count(report.spent.lines)} lines`} />
        <StatTile label="Wholesale" value={money(report.wholesale.amount)} sublabel={`${count(report.wholesale.lines)} lines`} />
        <StatTile label="Retail" value={money(report.retail.amount)} sublabel={`${count(report.retail.lines)} lines`} />
        <StatTile label="Cars touched" value={count(report.carsTouched.cars)} sublabel={`${money(report.carsTouched.perCar)} a car`} onClick={() => setCarsOpen(true)} />
      </div>

      <Fold title="When the vendors were paid" hint={`${count(report.pay.paidLines)} of ${count(report.spent.lines)} on a run`} defaultOpen>
        <PayRunTable pay={report.pay} onRun={(d) => show({ paidRun: d })} onUnpaid={() => show({ paid: "no" })} onNoDate={() => show({ paid: "nodate" })} />
      </Fold>

      <Fold title="Recon by month" hint={`${money(report.spent.amount)} all in`} defaultOpen>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Month</TableHead>
              <TableHead className="text-right">Lines</TableHead>
              <TableHead className="w-32" />
              <TableHead className="text-right">Spent</TableHead>
              <TableHead className="text-right">Average line</TableHead>
              <TableHead className="text-right">Not paid yet</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.monthly.map((m) => (
              <TableRow key={m.month} className="cursor-pointer" onClick={() => show({ month: m.month })}>
                <TableCell className="font-medium tabular-nums">{m.month}</TableCell>
                <TableCell className={num}>{count(m.lines)}</TableCell>
                <TableCell>
                  <Bar value={m.amount} max={monthMax} />
                </TableCell>
                <TableCell className={num}>{money(m.amount)}</TableCell>
                <TableCell className={num}>{money(m.average)}</TableCell>
                <TableCell className={`${num} ${m.unpaid ? "text-destructive" : ""}`}>{m.unpaid ? money(m.unpaid) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="mt-2 text-xs text-muted-foreground">The last 14 months with work, by the date the work was done. Click a month for its lines.</p>
      </Fold>

      <Fold title="What the money went on" hint={`${count(report.work.count)} kinds of work`}>
        <GroupTable label="Work" countLabel="Lines" groups={report.work.rows} total={report.work.count} onPick={(k) => show({ what: k })} />
      </Fold>

      <Fold title="Vendors" hint={`${count(report.vendors.count)} vendors`}>
        <GroupTable label="Vendor" countLabel="Lines" groups={report.vendors.rows} total={report.vendors.count} onPick={(k) => show({ vendor: k })} showPaid />
      </Fold>

      <Fold title="Heaviest cars" hint={`top ${report.heaviest.length}`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Stock</TableHead>
              <TableHead>Vehicle</TableHead>
              <TableHead>Market</TableHead>
              <TableHead className="text-right">Lines</TableHead>
              <TableHead className="w-28" />
              <TableHead className="text-right">Recon</TableHead>
              <TableHead className="text-right">Total cost</TableHead>
              <TableHead className="text-right">Gross</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.heaviest.map((h) => (
              <TableRow key={h.vehicle_id} className="cursor-pointer" onClick={() => show({ vehicleId: h.vehicle_id }, h.stock_number || h.vin)}>
                <TableCell className="font-mono text-xs">
                  <Link to={`/vehicles/${h.vehicle_id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                    {h.stock_number || h.vin}
                  </Link>
                </TableCell>
                <TableCell>{h.vehicle || <span className="text-muted-foreground">{h.vin}</span>}</TableCell>
                <TableCell>{h.market}</TableCell>
                <TableCell className={num}>{count(h.lines)}</TableCell>
                <TableCell>
                  <Bar value={h.recon} max={heavyMax} />
                </TableCell>
                <TableCell className={num}>{money(h.recon)}</TableCell>
                <TableCell className={num}>{money(h.total_cost)}</TableCell>
                <TableCell className={`${num} ${h.gross !== null && h.gross < 0 ? "text-destructive" : ""}`}>{h.sold ? money(h.gross) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="mt-2 text-xs text-muted-foreground">
          Total cost is purchase + pack + recon + transport; gross is sale − total cost − buy fee (unsold cars show —). Click a row for the car's lines, the stock number to open the car.
        </p>
      </Fold>

      {isTechSupport(user) && <UnmatchedLines area="recon" version={version} />}

      <div ref={lines.ref}>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">Every recon line</CardTitle>
          </CardHeader>
          <CardContent>
            <LineTable key={version} area="recon" market={market} filters={filters} setFilters={setFilters} load={reconReportApi.lines} carLabel={carLabel} />
          </CardContent>
        </Card>
      </div>

      <p className="text-xs text-muted-foreground">
        From the PDI and RETAIL PDI uploads ({count(report.sources.sheet)} lines) and Fleet Command ({count(report.sources.fleetCommand)} lines). Where both have a car's recon, Fleet Command's
        lines are used and the sheet's are set aside, not counted (Settings &gt; Connections). Lines whose stock number matches no car in the book are not counted here; they are listed under "Lines that match no car". The
        retail sheet has no payment-run column, so its lines show "paid date not on the sheet" and are not counted as unpaid (Settings &gt; Book Rules). The vehicle description comes from Fleet Command or the CRM where they have the car.
      </p>

      <CarsTouchedDialog market={market} open={carsOpen} onClose={() => setCarsOpen(false)} />
    </div>
  );
};

export default Recon;
