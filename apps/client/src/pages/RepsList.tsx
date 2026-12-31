import { can } from "@/lib/api";
import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { repsApi } from "@/lib/api";
import { repsBoardApi, type CommImportResult, type RepBoard, type RepBoardRow } from "@/lib/repsApi";
import { useAuth } from "@/contexts/AuthContext";
import ExportButton from "@/components/ExportButton";
import CsvUploadButton from "@/components/CsvUploadButton";
import CarListDialog, { CarsButton, money, type CarListTarget } from "@/components/reps/CarListDialog";
import { activeMarkets, marketWord, useBookConfig } from "@/lib/bookConfig";

function describeCommImport(result: CommImportResult): string {
  return `${result.inserted} new, ${result.updated} updated${result.removed ? `, ${result.removed} unpaid lines the sheet no longer shows removed` : ""} (${result.unmatchedVehicle} rows had no matching vehicle).`;
}

// Darren's 17 Sept board: GPU greyed when fewer than 5 cars sit behind it
function GpuCell({ n, gpu, min }: { n: number; gpu: number; min: number }) {
  if (!n) return <span className="text-muted-foreground">—</span>;
  if (n < min)
    return (
      <span className="text-muted-foreground">
        {money(gpu)} <span className="text-[10.5px]">({n} car{n === 1 ? "" : "s"})</span>
      </span>
    );
  return <span className={gpu < 0 ? "text-destructive" : ""}>{money(gpu)}</span>;
}

function Fold({ title, summary, defaultOpen, children }: { title: string; summary: string; defaultOpen: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Card>
      <CardHeader className="cursor-pointer select-none" onClick={() => setOpen((o) => !o)}>
        <CardTitle className="flex items-center justify-between gap-4 text-sm font-semibold text-muted-foreground">
          <span>
            {open ? "▾" : "▸"} {title}
          </span>
          <span className="truncate text-xs font-normal">{summary}</span>
        </CardTitle>
      </CardHeader>
      {open && <CardContent className="flex flex-col gap-4">{children}</CardContent>}
    </Card>
  );
}

const RepsList = () => {
  const { toast } = useToast();
  const { user } = useAuth();
  const [year, setYear] = useState<number | undefined>(undefined);
  const [board, setBoard] = useState<RepBoard | null>(null);
  const book = useBookConfig();
  const [isLoading, setIsLoading] = useState(true);
  const [target, setTarget] = useState<CarListTarget | null>(null);

  const isRep = can(user, "vehicles.own_only");

  function refresh() {
    return repsBoardApi
      .board(year)
      .then((b) => {
        setBoard(b);
        if (!year) setYear(b.year);
      })
      .catch((error) => {
        toast({ variant: "destructive", title: "Failed to load the board", description: error instanceof Error ? error.message : undefined });
      });
  }

  useEffect(() => {
    if (isRep) return; // a rep never gets the board (Darren, 8 Sept): they go straight to their own page
    setIsLoading(true);
    refresh().finally(() => setIsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast, isRep, year]);

  if (isRep) return <Navigate to="/reps/me" replace />;

  const y = board?.year ?? year ?? new Date().getFullYear();
  const open = (title: string, who: string, set: string) => setTarget({ title, load: (q) => repsBoardApi.cars(who, set, y, q) });
  const min = board?.minGpuCars ?? 5;

  const repRow = (r: RepBoardRow, total = false) => (
    <TableRow key={r.name} className={total ? "border-t-2 font-semibold" : ""}>
      <TableCell className="font-medium">
        {total ? (
          r.name
        ) : (
          <Link to={`/reps/${encodeURIComponent(r.name)}`} className="hover:underline">
            {r.name}
          </Link>
        )}
      </TableCell>
      <TableCell className="text-right tabular-nums">{r.bought.toLocaleString()}</TableCell>
      <TableCell className="text-right tabular-nums">
        <GpuCell n={r.bought} gpu={r.gpuBuys} min={min} />
      </TableCell>
      <TableCell className="text-right tabular-nums">
        <GpuCell n={r.bought} gpu={r.gpuBuysPack} min={min} />
      </TableCell>
      <TableCell className="text-right tabular-nums">{r.sold.toLocaleString()}</TableCell>
      <TableCell className="text-right tabular-nums">
        <GpuCell n={r.sold} gpu={r.gpuSales} min={min} />
      </TableCell>
      <TableCell className="text-right tabular-nums">
        <GpuCell n={r.sold} gpu={r.gpuSalesPack} min={min} />
      </TableCell>
      <TableCell className="text-right tabular-nums">{money(r.packOnBuys)}</TableCell>
      <TableCell className="text-right">
        <CarsButton n={r.open} onClick={() => (total ? open("Every open car on the board", "", "boardopen") : open(`${r.name}: open cars`, r.name, "open"))} />
      </TableCell>
    </TableRow>
  );

  const mk = board?.market;
  // Darren's head-to-head: the first two markets in Settings > Book setup (Phoenix, then Dallas)
  const [mA, mB] = activeMarkets(book);
  const wA = mA ? marketWord(mA) : "";
  const wB = mB ? marketWord(mB) : "";
  const phx = mA && mk?.markets.find((m) => m.market === mA.name);
  const dal = mB && mk?.markets.find((m) => m.market === mB.name);
  const mkLabel = (m: string) => {
    const x = book.markets.find((k) => k.name === m);
    return x ? `${marketWord(x)}${x.state ? ` (${x.state})` : ""}` : m;
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Buyers &amp; Sellers{board ? ` · ${board.year}` : ""}</h1>
        <div className="flex flex-wrap items-center gap-2">
          {board?.years.map((yy) => (
            <Button key={yy} size="sm" variant={yy === board.year ? "default" : "outline"} onClick={() => setYear(yy)} className="h-8">
              {yy}
            </Button>
          ))}
          {can(user, "reps.upload_comm") && (
            <CsvUploadButton permission="reps.upload_comm" label="Import STOCK_DATA CSV (commissions)" onUpload={repsApi.import} describeResult={describeCommImport} onSuccess={refresh} />
          )}
          <ExportButton sheet="stock_data" tab="STOCK_DATA" permission="vehicles.export_stock_data" />
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        GPU belongs to the buyer: he sets the price, and the money is made in the buy. The board counts cars <b>sold in {y}</b>: "Bought" is
        those he bought, "Sold" those he sold. On the board: anyone paid a commission on 5 or more of them, most cars first. Gross is the
        book's (sale less total cost less buy fee), so a GPU can differ a little from the sheet's GROSS column.
      </p>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">The board</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rep</TableHead>
                <TableHead className="text-right">Bought</TableHead>
                <TableHead className="text-right">GPU on buys</TableHead>
                <TableHead className="text-right">with pack</TableHead>
                <TableHead className="text-right">Sold</TableHead>
                <TableHead className="text-right">GPU on sales</TableHead>
                <TableHead className="text-right">with pack</TableHead>
                <TableHead className="text-right">Pack on his buys</TableHead>
                <TableHead className="text-right">Open cars</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading &&
                Array.from({ length: 6 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 9 }).map((__, j) => (
                      <TableCell key={j}>
                        <Skeleton className="h-4 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              {!isLoading && board && board.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="text-center text-muted-foreground">
                    Nobody on the board for {board.year}.
                  </TableCell>
                </TableRow>
              )}
              {!isLoading && board && board.rows.map((r) => repRow(r))}
              {!isLoading && board && board.rows.length > 0 && repRow(board.total, true)}
            </TableBody>
          </Table>
          {board && (
            <p className="mt-3 text-xs text-muted-foreground">
              GPU greyed under {min} cars on a side. <b>GPU</b> is the rep's number, pack already charged against the car; <b>with pack</b> adds
              it back: what the company kept on the same cars. The gap is not flat ({board.packNote}), so a rep's gap reads his market mix.
              Each car has one buyer and one seller, so neither side double-counts. Open cars: not yet sold and delivered, and the dealer
              has not paid. Pack columns are for admins only; reps never see them.
            </p>
          )}
        </CardContent>
      </Card>

      {mk && mA && mB && phx && dal && (
        <Fold
          title={`${wA} against ${wB}`}
          summary={`${mkLabel(mA.name)} ${money(phx.bought.gpuPack)} on ${phx.bought.n} · ${mkLabel(mB.name)} ${money(dal.bought.gpuPack)} on ${dal.bought.n}`}
          defaultOpen
        >
          <p className="text-sm text-muted-foreground">
            Cars <b>sold in {y}</b> on the <b>wholesale channel only</b>, bought by somebody on this board. Buy Center, fleet and trade cars
            are held out: {wA} absorbs nearly all of them and they carry a much fatter GPU. Read the <b>with pack</b> column: {wA} packs{" "}
            {money(phx.bought.packPer)} and {wB} {money(dal.bought.packPer)}, so raw GPU charges {wB} {money(dal.bought.packPer - phx.bought.packPer)} a
            car before anyone has done anything.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Market</TableHead>
                <TableHead className="text-right">Bought</TableHead>
                <TableHead className="text-right">GPU</TableHead>
                <TableHead className="text-right">with pack</TableHead>
                <TableHead className="text-right">Pack</TableHead>
                <TableHead className="text-right">Sold</TableHead>
                <TableHead className="text-right">GPU</TableHead>
                <TableHead className="text-right">with pack</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mk.markets.map((m) => (
                <TableRow key={m.market}>
                  <TableCell className="font-medium">{mkLabel(m.market)}</TableCell>
                  <TableCell className="text-right">
                    <CarsButton n={m.bought.n} onClick={() => open(`${mkLabel(m.market)}: bought, wholesale`, "", `mkt:${m.market}:bought`)} />
                  </TableCell>
                  <TableCell className={`text-right tabular-nums ${m.bought.gpu < 0 ? "text-destructive" : ""}`}>{money(m.bought.gpu)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{money(m.bought.gpuPack)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(m.bought.packPer)}</TableCell>
                  <TableCell className="text-right">
                    <CarsButton n={m.sold.n} onClick={() => open(`${mkLabel(m.market)}: sold, wholesale`, "", `mkt:${m.market}:sold`)} />
                  </TableCell>
                  <TableCell className={`text-right tabular-nums ${m.sold.gpu < 0 ? "text-destructive" : ""}`}>{money(m.sold.gpu)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{money(m.sold.gpuPack)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <h3 className="text-sm font-semibold">Where the gap comes from</h3>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Market</TableHead>
                <TableHead className="text-right">Made money</TableHead>
                <TableHead className="text-right">GPU on those (with pack)</TableHead>
                <TableHead className="text-right">Lost money</TableHead>
                <TableHead className="text-right">What they cost</TableHead>
                <TableHead className="text-right">Drag per car</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mk.markets.map((m) => (
                <TableRow key={m.market}>
                  <TableCell className="font-medium">{mkLabel(m.market)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {m.bought.win.toLocaleString()} <span className="text-muted-foreground">{m.bought.winPct.toFixed(0)}%</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{money(m.bought.winGpuPack)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    <CarsButton n={m.bought.los} onClick={() => open(`${mkLabel(m.market)}: cars that lost money`, "", `mkt:${m.market}:losers`)} />{" "}
                    <span className="text-muted-foreground">{m.bought.losPct.toFixed(0)}%</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-destructive">{money(m.bought.lossTot)}</TableCell>
                  <TableCell className="text-right tabular-nums text-destructive">{money(m.bought.lossPerCar)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">
            {wB}'s good deals are worth {money(phx.bought.winGpuPack - dal.bought.winGpuPack)} less than {wA}'s. The {money(mk.gap)} gap is mostly
            the loser rate: {wB} loses money on <b>{dal.bought.losPct.toFixed(0)}%</b> of its cars against {wA}'s {phx.bought.losPct.toFixed(0)}%. Hold
            {wB}'s own deals steady and just take it to {wA}'s loser rate and it earns about {money(mk.dallasAtPhxLossRate)} a car.
          </p>

          {mk.sameBuyer.length > 0 && (
            <>
              <h3 className="text-sm font-semibold">The same buyer in both markets</h3>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Buyer</TableHead>
                    <TableHead className="text-right">{wA}</TableHead>
                    <TableHead className="text-right">GPU with pack</TableHead>
                    <TableHead className="text-right">{wB}</TableHead>
                    <TableHead className="text-right">GPU with pack</TableHead>
                    <TableHead className="text-right">Difference</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {mk.sameBuyer.map((b) => (
                    <TableRow key={b.name}>
                      <TableCell>{b.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{b.phoenix}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(b.phoenixGpuPack)}</TableCell>
                      <TableCell className="text-right">
                        <CarsButton n={b.dallas} onClick={() => open(`${b.name}: his ${wB} cars`, "", `mktb:${b.name}`)} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(b.dallasGpuPack)}</TableCell>
                      <TableCell className={`text-right tabular-nums ${b.difference < 0 ? "text-destructive" : ""}`}>
                        {b.difference >= 0 ? "+" : ""}
                        {money(b.difference)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="text-xs text-muted-foreground">
                Both columns add pack back, so the pack difference is out of it.{" "}
                {mk.sameBuyer.every((b) => b.difference < 0) ? (
                  <b>Every one of the {mk.sameBuyer.length} buyers who works both markets does worse in {wB}.</b>
                ) : (
                  <b>
                    {mk.sameBuyer.filter((b) => b.difference < 0).length} of {mk.sameBuyer.length} buyers who work both markets do worse in {wB}.
                  </b>
                )}{" "}
                Needs {mk.minEachMarket}+ cars in each market to appear.
              </p>
            </>
          )}
        </Fold>
      )}

      {board && board.notOnBoard.length > 0 && (
        <Fold title="Not on the board" summary={board.notOnBoard.map((r) => `${r.name} ${r.cars}`).join(" · ")} defaultOpen={false}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name on the car</TableHead>
                <TableHead className="text-right">Cars</TableHead>
                <TableHead className="text-right">GPU</TableHead>
                <TableHead>Why</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {board.notOnBoard.map((r) => (
                <TableRow key={r.name}>
                  <TableCell>{r.name}</TableCell>
                  <TableCell className="text-right">
                    <CarsButton n={r.cars} onClick={() => open(`${r.name} (${r.side})`, "", `att:${r.name}`)} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.gpu === null ? "—" : money(r.gpu)}</TableCell>
                  <TableCell className="text-muted-foreground">{r.why}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">
            Names that sit on 5 or more cars sold in {y} with no commission paid on any of them. The owner's own name is a placeholder: as buyer it
            means a Buy Center car, as seller it means no rep wholesaled it (his real buys from CUDA INC stay his).
          </p>
        </Fold>
      )}

      <CarListDialog target={target} onClose={() => setTarget(null)} />
    </div>
  );
};

export default RepsList;
