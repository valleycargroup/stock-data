import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import StatTile from "@/components/dashboard/StatTile";
import type { CarsTarget } from "@/components/dashboard/CarsBehindDialog";
import { retailApi, type DashboardRetail } from "@/lib/dashboardD2dApi";

// Darren's "GPU + back-end" and "GPU with both" tiles, and "Retail: the second leg" (his 17 Sept Main). The
// back-end is the retail gross, doc fees and recon fees the STOCK_DATA sheet keeps beside the wholesale gross.
// When the book has no retail figures the tiles say so instead of showing $0.

const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString()}`;

const RetailBackEnd = ({ year, show }: { year: number; show: (t: CarsTarget) => void }) => {
  const [data, setData] = useState<DashboardRetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    retailApi.get(year).then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, [year]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return null;
  const none = !data.backEnd && !data.leg;
  const noneText = data.anyRetailInBook ? `No retail sales in ${year}` : "No retail sales in the book yet";
  const leg = data.leg;
  const per = (x: number) => (leg && leg.cars ? x / leg.cars : 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        <StatTile
          label="GPU + back-end"
          value={none ? "—" : money(data.gpuBackEnd)}
          sublabel={none ? noneText : `whole book · +${money(data.backEndPerCar)} a car`}
          onClick={none ? undefined : () => show({ set: "retail", title: `Cars carrying retail back-end in ${year}` })}
        />
        <StatTile label="GPU with both" value={none ? "—" : money(data.gpuBoth)} sublabel={none ? noneText : `${money(data.gross + data.pack + data.backEnd)} gross`} />
      </div>
      {!none && (
        <p className="text-xs text-muted-foreground">
          <b>Four numbers, one base: read them as two separate additions, not a ladder.</b> GPU {money(data.bookGpu)} is the wholesale gross per car, with the pack charged. GPU with pack puts the {money(data.packPerCar)} pack
          back. GPU + back-end adds the {money(data.backEndPerCar)} retail back-end (retail gross {money(data.backEndParts.retailGross)}, doc {money(data.backEndParts.doc)}, recon fees {money(data.backEndParts.reconFee)},{" "}
          {money(data.backEnd)} across {data.backEndCars.toLocaleString()} retailed cars) while the pack stays charged. GPU with both has everything in it. All four are the whole book of {data.units.toLocaleString()} cars, not
          the GPU on a retail car, which is far higher and is in "Retail: the second leg" below.
          {data.retailPdiInBookGross > 0 &&
            ` The book's gross already takes off ${money(data.retailPdiInBookGross)} of retail PDI on these cars; the retail gross takes it off too, so it is put back here and counted once, in the retail leg.`}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Retail: the second leg</CardTitle>
          <CardDescription>
            {leg ? `${leg.cars.toLocaleString()} cars sold in ${year} · ${money(per(leg.totalGross))} a car, both legs` : `${year}`}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {!leg ? (
            <p className="text-sm text-muted-foreground">
              {noneText}. A retailed car earns twice: the wholesale gross when it moves to the retail arm, then a retail gross on top. These figures fill in once a STOCK_DATA upload carries the sheet's
              RETAIL TOTAL, RETAIL PDI, RETAIL GROSS, DOC, RECON FEE and TOTAL GROSS columns for the year's cars.
            </p>
          ) : (
            <>
              <p className="rounded-md border px-4 py-3 text-sm">
                <b>A retailed car earns twice.</b> It books a wholesale gross when it moves to the retail arm, then a retail gross on top. <b>TOTAL GROSS is both legs added together</b>: the real number on these cars, not
                the {money(data.gpuBackEnd)} above, which spreads this money across all {data.units.toLocaleString()} cars.
              </p>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>The two legs</TableHead>
                    <TableHead className="text-right">Per car</TableHead>
                    <TableHead className="text-right">{leg.cars.toLocaleString()} cars</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(
                    [
                      ["Wholesale leg: gross when it moved to retail", leg.gross, false],
                      ["Retail total: the front end", leg.retailTotal, false],
                      ["less retail PDI: what the recon cost", -leg.retailPdi, true],
                      ["Retail gross: front end after PDI", leg.retailGross, false],
                      ["Doc fee", leg.doc, false],
                      ["Recon fee charged", leg.reconFee, false],
                    ] as [string, number, boolean][]
                  ).map(([label, v, indent]) => (
                    <TableRow key={label}>
                      <TableCell className={indent ? "pl-8 text-muted-foreground" : ""}>{label}</TableCell>
                      <TableCell className={`text-right tabular-nums ${v < 0 ? "text-destructive" : ""}`}>{money(per(v))}</TableCell>
                      <TableCell className={`text-right tabular-nums ${v < 0 ? "text-destructive" : ""}`}>{money(v)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="border-t-2 font-semibold">
                    <TableCell>TOTAL GROSS: both legs</TableCell>
                    <TableCell className="text-right tabular-nums">{money(per(leg.totalGross))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(leg.totalGross)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
              <p className="text-xs text-muted-foreground">
                Against the wholesale book at {money(data.bookGpu)} a car, retail runs {money(per(leg.totalGross))}. Retail gross is RETAIL TOTAL less RETAIL PDI
                {leg.retailGrossOff ? `; on ${leg.retailGrossOff} of these cars it is not, worth a look` : `, true on all ${leg.cars.toLocaleString()} of these cars`}. TOTAL GROSS from the sheet is {money(leg.totalGross)}; the wholesale
                leg in the book plus the retail parts give {money(leg.workedTotalGross)}. <b>No finance income is in here</b>: the sheet has no column for reserve, VSC, GAP or other products, so this is the floor, not the whole
                deal.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default RetailBackEnd;
