import { useEffect, useState } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Link, useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import StatTile from "@/components/dashboard/StatTile";
import { useToast } from "@/hooks/use-toast";
import { can, repsApi, type RepDetail as RepDetailType } from "@/lib/api";
import { repsBoardApi, type RepPage } from "@/lib/repsApi";
import { useAuth } from "@/contexts/AuthContext";
import CarListDialog, { CarsButton, MONTHS, money, type CarListTarget } from "@/components/reps/CarListDialog";
import { bookConfigNow, locationLabel } from "@/lib/bookConfig";

function shortDate(v: string | null): string {
  return v ? v.slice(0, 10) : "—";
}

// One rep's page, Darren's 17 Sept repFace: tiles, his cars by stage, his commission, what is still coming
// in, GPU on buys by market and by month, kicks and buybacks; then every commission line. A rep only ever
// gets their own page, and never pack (the server enforces both).
const RepDetail = () => {
  const { staffId } = useParams<{ staffId: string }>();
  const { toast } = useToast();
  const { user } = useAuth();
  const isRep = can(user, "vehicles.own_only");
  const [year, setYear] = useState<number | undefined>(undefined);
  const [page, setPage] = useState<RepPage | null>(null);
  const [detail, setDetail] = useState<RepDetailType | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [target, setTarget] = useState<CarListTarget | null>(null);

  useEffect(() => {
    if (!staffId) return;
    setIsLoading(true);
    Promise.all([
      repsBoardApi.page(staffId, year).then((p) => {
        setPage(p);
        if (!year) setYear(p.year);
      }),
      repsApi.get(staffId).then(setDetail).catch(() => setDetail(null)), // 404 = no commission lines yet
    ])
      .catch((error) => {
        toast({ variant: "destructive", title: "Failed to load rep", description: error instanceof Error ? error.message : undefined });
      })
      .finally(() => setIsLoading(false));
  }, [staffId, year, toast]);

  if (isLoading && !page) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (!page) return <p className="text-muted-foreground">Nothing found for this rep.</p>;

  const y = page.year;
  const name = page.name;
  const open = (title: string, set: string) => setTarget({ title, load: (q) => repsBoardApi.cars(name, set, y, q) });
  const t = page.tiles;
  const gpuLine = (cars: number, gpu: number, gpuPack?: number) =>
    cars ? `GPU ${money(gpu)}${gpuPack !== undefined ? ` · with pack ${money(gpuPack)}` : ""}${cars < page.minGpuCars ? ` (only ${cars} car${cars === 1 ? "" : "s"})` : ""}` : "";

  const buyerLines = detail?.lines.filter((l) => l.commission_type === "wholesale_buyer") ?? [];
  const sellerLines = detail?.lines.filter((l) => l.commission_type === "wholesale_seller") ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">
          {name} · {y}
        </h1>
        <div className="flex gap-1">
          {page.years.map((yy) => (
            <Button key={yy} size="sm" variant={yy === y ? "default" : "outline"} onClick={() => setYear(yy)} className="h-8">
              {yy}
            </Button>
          ))}
        </div>
      </div>
      <p className="-mt-3 text-sm text-muted-foreground">
        Bought and Sold are cars sold in {y}. Open cars, his commission and what is still coming in cover every year.
      </p>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5">
        <StatTile label="Bought" value={t.bought.cars.toLocaleString()} sublabel={gpuLine(t.bought.cars, t.bought.gpu, t.bought.gpuPack)} onClick={t.bought.cars ? () => open(`${name}: bought`, "bought") : undefined} />
        <StatTile label="Sold" value={t.sold.cars.toLocaleString()} sublabel={gpuLine(t.sold.cars, t.sold.gpu, t.sold.gpuPack)} onClick={t.sold.cars ? () => open(`${name}: sold`, "sold") : undefined} />
        <StatTile label="Gross on buys" value={money(t.grossBuys.gross)} negative={t.grossBuys.gross < 0} sublabel={t.grossBuys.pack ? `with pack ${money(t.grossBuys.grossPack)}` : undefined} />
        <StatTile label="Gross on sales" value={money(t.grossSales.gross)} negative={t.grossSales.gross < 0} sublabel={t.grossSales.pack ? `with pack ${money(t.grossSales.grossPack)}` : undefined} />
        <StatTile label="Open cars" value={t.open.cars.toLocaleString()} sublabel={`${money(t.open.atCost)} at cost${isRep ? " (no pack)" : ""}`} onClick={t.open.cars ? () => open(`${name}: open cars`, "open") : undefined} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">His cars</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>His cars</TableHead>
                <TableHead className="text-right">Vehicles</TableHead>
                <TableHead className="text-right">At cost</TableHead>
                <TableHead className="text-right">Over 60 days</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.boxes.map((b) => (
                <TableRow key={b.key}>
                  <TableCell>
                    <span style={{ paddingLeft: b.level * 18 }} className={b.level >= 3 ? "text-muted-foreground" : ""}>
                      {b.label}
                      {b.estimate && <span className="ml-2 rounded bg-muted px-1 text-[10px] uppercase">est</span>}
                    </span>
                  </TableCell>
                  <TableCell className="text-right">
                    <CarsButton n={b.cars} onClick={() => open(`${name}: ${b.label}`, `box:${b.key}`)} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{money(b.atCost)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${b.over60 ? "text-destructive" : ""}`}>{b.over60 || "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="mt-3 text-xs text-muted-foreground">
            Indented lines sit inside the line above. On ground = the sheet's D.O.G. date, or Fleet Command has it on the ground. <b>est</b> = from
            recon dollars posted, not a recon-complete flag: check before dispatching. Days count from the purchase date.
            {isRep ? " At cost leaves out pack." : ""}
          </p>
        </CardContent>
      </Card>

      <div>
        <h2 className="mb-2 text-sm font-semibold text-muted-foreground">His commission</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <StatTile label="Paid to date" value={money(page.commission.paid)} sublabel={`${page.commission.paidSides} sides run`} onClick={page.commission.paidSides ? () => open(`${name}: already paid`, "paid") : undefined} />
          <StatTile label="On the next run" value={money(page.commission.due)} sublabel={page.commission.dueSides ? `${page.commission.dueSides} sides past the gate` : "nothing eligible"} />
          <StatTile label="Waiting on the gate" value={money(page.commission.waiting)} sublabel={`${page.commission.waitingSides} sides`} />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          "On the next run" is earned, not yet paid, and through its gate, the same as Due on Payroll: delivered and the dealer has paid (a retail
          car: funded; a Buy Center car: we paid for it). Waiting is earned but not through the gate, so it is not owed yet. Bonuses and chargebacks
          are on the pay run, not added here.
        </p>
      </div>

      <div>
        <h2 className="mb-2 text-sm font-semibold text-muted-foreground">Still coming in</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <StatTile label="Sold, not paid for" value={page.stillComingIn.owed.cars.toLocaleString()} sublabel={money(page.stillComingIn.owed.amount)} onClick={page.stillComingIn.owed.cars ? () => open(`${name}: sold and not paid for`, "owed") : undefined} />
          <StatTile label="Sold, not delivered" value={page.stillComingIn.undelivered.cars.toLocaleString()} sublabel={money(page.stillComingIn.undelivered.amount)} onClick={page.stillComingIn.undelivered.cars ? () => open(`${name}: sold and not delivered`, "undelivered") : undefined} />
          <StatTile label="Owed, title not sent" value={page.stillComingIn.noTitle.cars.toLocaleString()} sublabel={money(page.stillComingIn.noTitle.amount)} onClick={page.stillComingIn.noTitle.cars ? () => open(`${name}: owed with no title sent`, "notitle") : undefined} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {page.byMarket.length > 1 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-semibold text-muted-foreground">GPU on buys by market</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Market</TableHead>
                    <TableHead className="text-right">Bought</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">GPU</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.byMarket.map((m) => (
                    <TableRow key={m.market}>
                      <TableCell>{locationLabel(bookConfigNow(), m.market)}</TableCell>
                      <TableCell className="text-right">
                        <CarsButton n={m.bought} onClick={() => open(`${name}: bought, ${locationLabel(bookConfigNow(), m.market)}`, `market:${m.market}`)} />
                      </TableCell>
                      <TableCell className={`text-right tabular-nums ${m.gross < 0 ? "text-destructive" : ""}`}>{money(m.gross)}</TableCell>
                      <TableCell className={`text-right tabular-nums ${m.gpu < 0 ? "text-destructive" : ""}`}>{money(m.gpu)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">By month (his buys, by the month they sold)</CardTitle>
          </CardHeader>
          <CardContent>
            {page.byMonth.length === 0 ? (
              <p className="text-sm text-muted-foreground">No buys sold in {y}.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Month</TableHead>
                    <TableHead className="text-right">Bought</TableHead>
                    <TableHead className="text-right">Sold</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">GPU</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.byMonth.map((m) => (
                    <TableRow key={m.month}>
                      <TableCell>{MONTHS[m.month]}</TableCell>
                      <TableCell className="text-right">
                        <CarsButton n={m.bought} onClick={() => open(`${name}: bought, ${MONTHS[m.month]}`, `month:${m.month}`)} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{m.sold}</TableCell>
                      <TableCell className={`text-right tabular-nums ${m.gross < 0 ? "text-destructive" : ""}`}>{money(m.gross)}</TableCell>
                      <TableCell className={`text-right tabular-nums ${m.gpu < 0 ? "text-destructive" : ""}`}>{money(m.gpu)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <div>
        <div className="grid grid-cols-2 gap-4 md:w-1/2">
          <StatTile label="Countable kicks" value={page.kicks.toLocaleString()} onClick={page.kicks ? () => open(`${name}: kicks`, "kicks") : undefined} />
          <StatTile label="Buybacks" value={page.buybacks.toLocaleString()} onClick={page.buybacks ? () => open(`${name}: buybacks`, "buybacks") : undefined} />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Every year, his cars as buyer or seller. A kick: Fleet Command recorded a kick on the car, or the sheet's KICKED date is set. A buyback:
          the car's BB row. A car that ended up at Overstock counts as neither (pulled for retail, not rejected).
        </p>
      </div>

      {[
        { title: "Commission lines as buyer", lines: buyerLines },
        { title: "Commission lines as seller", lines: sellerLines },
      ].map(({ title, lines }) => (
        <Card key={title}>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">
              {title} ({lines.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {lines.length === 0 ? (
              <p className="text-sm text-muted-foreground">None.</p>
            ) : (
              <Paged rows={lines} size={50} resetKey={title}>
                {(page) => (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>VIN</TableHead>
                        <TableHead>Stock #</TableHead>
                        <TableHead className="text-right">Sale price</TableHead>
                        <TableHead>Sale date</TableHead>
                        <TableHead className="text-right">Commission</TableHead>
                        <TableHead>Paid</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {page.map((line) => (
                        <TableRow key={line.id}>
                          <TableCell>
                            <Link to={`/vehicles/${line.vehicle_id}`} className="hover:underline">
                              {line.vin}
                            </Link>
                          </TableCell>
                          <TableCell>{line.stock_number ?? "—"}</TableCell>
                          <TableCell className="text-right tabular-nums">{line.sale_price ? money(Number(line.sale_price)) : "—"}</TableCell>
                          <TableCell>{shortDate(line.sale_date)}</TableCell>
                          <TableCell className={`text-right tabular-nums ${Number(line.amount) < 0 ? "text-destructive" : ""}`}>{money(Number(line.amount))}</TableCell>
                          <TableCell>{shortDate(line.paid_at)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </Paged>
            )}
          </CardContent>
        </Card>
      ))}

      <CarListDialog target={target} onClose={() => setTarget(null)} />
    </div>
  );
};

export default RepDetail;
