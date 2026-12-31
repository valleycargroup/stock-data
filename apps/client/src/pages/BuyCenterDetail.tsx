import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import StatTile from "@/components/dashboard/StatTile";
import { useToast } from "@/hooks/use-toast";
import { bcBoardApi, type BcPerson } from "@/lib/buyCenterApi";
import CarListDialog, { CarsButton, MONTHS, money, type CarListTarget } from "@/components/reps/CarListDialog";
import BcEntryDialog from "@/components/buyCenter/BcEntryDialog";

// One Buy Center person, Darren's 17 Sept face: tiles, month to date, by month, the bonus ladder
// (reference only), then every commission line with who typed it in when it was entered by hand.
const BuyCenterDetail = () => {
  const { staffId } = useParams<{ staffId: string }>();
  const { toast } = useToast();
  const [year, setYear] = useState<number | undefined>(undefined);
  const [page, setPage] = useState<BcPerson | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [target, setTarget] = useState<CarListTarget | null>(null);
  const [entryOpen, setEntryOpen] = useState(false);

  function load() {
    if (!staffId) return Promise.resolve();
    return bcBoardApi
      .person(staffId, year)
      .then((p) => {
        setPage(p);
        if (!year) setYear(p.year);
      })
      .catch((error) => {
        toast({ variant: "destructive", title: "Failed to load Buy Center person", description: error instanceof Error ? error.message : undefined });
      });
  }

  useEffect(() => {
    setIsLoading(true);
    load().finally(() => setIsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffId, year, toast]);

  async function remove(id: string) {
    if (!window.confirm("Remove this commission line? Only lines typed in by hand can be removed.")) return;
    try {
      await bcBoardApi.removeEntry(id);
      toast({ title: "Commission line removed" });
      load();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not remove it", description: e instanceof Error ? e.message : undefined });
    }
  }

  if (isLoading && !page) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (!page) return <p className="text-muted-foreground">No Buy Center commission lines found for this person.</p>;

  const y = page.year;
  const name = page.name;
  const t = page.tiles;
  const open = (title: string, set: string) => setTarget({ title, load: (q) => bcBoardApi.cars(name, set, y, q) });
  const mtd = t.monthToDate;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">
          {name} · {y}
        </h1>
        <div className="flex flex-wrap gap-1">
          {page.years.map((yy) => (
            <Button key={yy} size="sm" variant={yy === y ? "default" : "outline"} onClick={() => setYear(yy)} className="h-8">
              {yy}
            </Button>
          ))}
          <Button size="sm" variant="outline" className="h-8" onClick={() => setEntryOpen(true)}>
            Add a commission
          </Button>
        </div>
      </div>
      {!page.onBoard && (
        <p className="-mt-3 text-sm text-muted-foreground">Fewer than 3 Buy Center cars sold in {y}, so not on the board.</p>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Cars" value={t.cars.toLocaleString()} onClick={t.cars ? () => open(`${name}: cars`, "cars") : undefined} />
        <StatTile label="Gross" value={money(t.gross)} negative={t.gross < 0} />
        <StatTile label="GPU" value={money(t.gpu)} sublabel="pack charged against the car" negative={t.gpu < 0} />
        <StatTile label="GPU with pack" value={money(t.gpuPack)} sublabel={`${money(t.pack)} pack added back`} />
        <StatTile label="Commission" value={money(t.commission)} sublabel={`on cars sold in ${y}`} />
        <StatTile
          label={`${MONTHS[mtd.month]} month to date`}
          value={mtd.cars.toLocaleString()}
          sublabel={`${mtd.gpu !== null ? `GPU ${money(mtd.gpu)} · ` : ""}book's last sale ${mtd.lastSale || "—"}`}
          onClick={mtd.cars ? () => open(`${name}: ${MONTHS[mtd.month]}`, `mtd:${mtd.month}`) : undefined}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">By month (month the car sold)</CardTitle>
          </CardHeader>
          <CardContent>
            {page.byMonth.length === 0 ? (
              <p className="text-sm text-muted-foreground">No cars sold in {y}.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Month</TableHead>
                    <TableHead className="text-right">Cars</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">GPU</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.byMonth.map((m) => (
                    <TableRow key={m.month}>
                      <TableCell>{MONTHS[m.month]}</TableCell>
                      <TableCell className="text-right">
                        <CarsButton n={m.cars} onClick={() => open(`${name}: ${MONTHS[m.month]}`, `month:${m.month}`)} />
                      </TableCell>
                      <TableCell className={`text-right tabular-nums ${m.gross < 0 ? "text-destructive" : ""}`}>{money(m.gross)}</TableCell>
                      <TableCell className={`text-right tabular-nums ${m.gpu < 0 ? "text-destructive" : ""}`}>{money(m.gpu)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">Bonus ladder (reference only)</CardTitle>
          </CardHeader>
          <CardContent>
            {page.ladder.length === 0 ? (
              <p className="text-sm text-muted-foreground">No cars sold in {y}.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Month</TableHead>
                    <TableHead className="text-right">Ladder-eligible cars</TableHead>
                    <TableHead className="text-right">Ladder pays</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.ladder.map((m) => (
                    <TableRow key={m.month}>
                      <TableCell>{MONTHS[m.month]}</TableCell>
                      <TableCell className="text-right">
                        <CarsButton n={m.cars} onClick={() => open(`${name}: ${MONTHS[m.month]}, ladder-eligible`, `ladder:${m.month}`)} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{m.pays ? money(m.pays) : "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              15 cars = $500, 21 = $1,500, in a calendar month, fleet excluded. Counted on the month the car sold, as the spreadsheet did. Reference
              only: Buy Center commission is entered by hand, and nothing here is paid.
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Commission lines, every year ({page.lines.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {page.lines.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>VIN</TableHead>
                  <TableHead>Stock #</TableHead>
                  <TableHead>Purchase date</TableHead>
                  <TableHead>Sale date</TableHead>
                  <TableHead className="text-right">Commission</TableHead>
                  <TableHead>Paid</TableHead>
                  <TableHead>Entered</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell>
                      <Link to={`/vehicles/${line.vehicle_id}`} className="hover:underline">
                        {line.vin}
                      </Link>
                    </TableCell>
                    <TableCell>{line.stock_number ?? "—"}</TableCell>
                    <TableCell>{line.purchase_date || "—"}</TableCell>
                    <TableCell>{line.sale_date || "—"}</TableCell>
                    <TableCell className={`text-right tabular-nums ${line.amount < 0 ? "text-destructive" : ""}`}>{money(line.amount)}</TableCell>
                    <TableCell>{line.paid_at || (line.paid_for ? "due" : "waiting")}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {line.added_by ? (
                        <span title={line.note || undefined}>
                          by hand: {line.added_by}, {line.added_at?.slice(0, 10)}
                          {line.note ? ` · ${line.note}` : ""}
                        </span>
                      ) : (
                        "upload"
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {line.added_by && (
                        <Button size="sm" variant="ghost" className="h-7 text-destructive" onClick={() => remove(line.id)}>
                          Remove
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            Paid: the date it was paid; "due" when the car has been paid for (the Buy Center gate) and the line is not paid yet; otherwise
            waiting.
          </p>
        </CardContent>
      </Card>

      <CarListDialog target={target} onClose={() => setTarget(null)} />
      <BcEntryDialog open={entryOpen} onClose={() => setEntryOpen(false)} onSaved={load} person={name} />
    </div>
  );
};

export default BuyCenterDetail;
