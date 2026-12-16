import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { buyCenterApi, type BuyCenterCommResult, matchNote } from "@/lib/api";
import { bcBoardApi, type BcBoard, type BcBoardRow, type ChannelCell } from "@/lib/buyCenterApi";
import ExportButton from "@/components/ExportButton";
import CsvUploadButton from "@/components/CsvUploadButton";
import CarListDialog, { CarsButton, money, type CarListTarget } from "@/components/reps/CarListDialog";
import BcEntryDialog from "@/components/buyCenter/BcEntryDialog";
import UnsoldBcLinesCard from "@/components/buyCenter/UnsoldBcLinesCard";
import { kindLabel, useBookConfig } from "@/lib/bookConfig";

function describeBcImport(result: BuyCenterCommResult): string {
  return `${result.inserted} lines loaded, replacing the ${result.replaced} from the last upload. ${result.skippedDuplicate} identical lines in the file counted once; ${result.unmatchedVehicle} rows had no matching vehicle.${matchNote(result)} Lines typed in by hand are kept.`;
}

// Darren's 17 Sept Buy Center board (renderBC). Full admin only; "not visible to them".
const BuyCenter = () => {
  const { toast } = useToast();
  const [year, setYear] = useState<number | undefined>(undefined);
  const [board, setBoard] = useState<BcBoard | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [target, setTarget] = useState<CarListTarget | null>(null);
  const [entryOpen, setEntryOpen] = useState(false);
  const [saved, setSaved] = useState(0); // a line typed in or removed: the not-sold-yet card loads again

  function refresh() {
    return bcBoardApi
      .board(year)
      .then((b) => {
        setBoard(b);
        if (!year) setYear(b.year);
      })
      .catch((error) => {
        toast({ variant: "destructive", title: "Failed to load the Buy Center board", description: error instanceof Error ? error.message : undefined });
      });
  }

  useEffect(() => {
    setIsLoading(true);
    refresh().finally(() => setIsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast, year]);

  const book = useBookConfig(); // the Regular / Fleet / Driveway columns' channels (Settings > Book setup)
  const y = board?.year ?? year ?? new Date().getFullYear();
  const open = (title: string, who: string, set: string) => setTarget({ title, load: (q) => bcBoardApi.cars(who, set, y, q) });

  const chCell = (r: BcBoardRow, key: "regular" | "fleet" | "driveway", channel: string, total: boolean) => {
    const c: ChannelCell = r[key];
    if (!c.cars) return <span className="text-muted-foreground">—</span>;
    return (
      <span className="tabular-nums">
        <CarsButton n={c.cars} onClick={() => open(`${total ? "Board" : r.name}: ${channel}`, total ? "" : r.name, `channel:${key}`)} /> @ {money(c.gpu)}
      </span>
    );
  };

  const row = (r: BcBoardRow, total = false) => (
    <TableRow key={r.name} className={total ? "border-t-2 font-semibold" : ""}>
      <TableCell className="font-medium">
        {total ? (
          r.name
        ) : (
          <Link to={`/buy-center/${encodeURIComponent(r.name)}`} className="hover:underline">
            {r.name}
          </Link>
        )}
      </TableCell>
      <TableCell className="text-right">
        <CarsButton n={r.cars} onClick={() => (total ? open("Every car on the board", "", "total") : open(`${r.name}: cars`, r.name, "cars"))} />
      </TableCell>
      <TableCell className={`text-right tabular-nums ${r.gpu < 0 ? "text-destructive" : ""}`}>{money(r.gpu)}</TableCell>
      <TableCell className={`text-right tabular-nums ${r.gpuPack < 0 ? "text-destructive" : ""}`}>{money(r.gpuPack)}</TableCell>
      <TableCell className="text-right tabular-nums">{money(r.pack)}</TableCell>
      <TableCell className="text-right">{chCell(r, "regular", kindLabel(book, "regular"), total)}</TableCell>
      <TableCell className="text-right">{chCell(r, "fleet", kindLabel(book, "fleet"), total)}</TableCell>
      <TableCell className="text-right">{chCell(r, "driveway", kindLabel(book, "driveway"), total)}</TableCell>
      <TableCell className="text-right tabular-nums">{money(r.commission)}</TableCell>
    </TableRow>
  );

  const p = board?.provenance;
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "—");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">
          Buy Center{board ? ` · ${board.year}` : ""} <span className="text-sm font-normal text-muted-foreground">not visible to them</span>
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          {board?.years.map((yy) => (
            <Button key={yy} size="sm" variant={yy === board.year ? "default" : "outline"} onClick={() => setYear(yy)} className="h-8">
              {yy}
            </Button>
          ))}
          <Button size="sm" variant="outline" onClick={() => setEntryOpen(true)}>
            Add a commission
          </Button>
          <CsvUploadButton permission="buy_center.upload" label="Import BUY_CENTER_COMM" onUpload={buyCenterApi.import} describeResult={describeBcImport} onSuccess={refresh} />
          <ExportButton sheet="buy_center_comm" tab="BUY_CENTER_COMM" permission="buy_center.export" />
        </div>
      </div>

      {p && (
        <div className="rounded-md border bg-muted/40 p-3 text-sm">
          <b>Where these numbers come from.</b> The Buy Center commission lines (the BUY_CENTER_COMM upload plus any typed in by hand), joined to the
          car. {p.linesInBook.toLocaleString()} lines in the book
          {p.excluded ? `, less ${p.excluded.toLocaleString()} on ${p.excludedNames.join(", ")} (left off: a manager on almost every Buy Center car, not a buyer)` : ""}
          , {p.otherYear.toLocaleString()} on cars not sold in {y} → <b>{p.counted.toLocaleString()} counted</b>. The board then shows people with{" "}
          <b>{board!.minCars} or more cars</b> ({p.heldOff ? `${p.heldOff} held off, ${p.heldOffCars} cars` : "nobody held off"}). Upload lines with no
          matching car are reported by the upload and not kept.
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">By person</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead className="text-right">Cars</TableHead>
                <TableHead className="text-right">GPU</TableHead>
                <TableHead className="text-right">GPU with pack</TableHead>
                <TableHead className="text-right">Pack</TableHead>
                <TableHead className="text-right">Regular</TableHead>
                <TableHead className="text-right">Fleet</TableHead>
                <TableHead className="text-right">Driveway</TableHead>
                <TableHead className="text-right">Commission</TableHead>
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
                    Nobody with {board.minCars} or more Buy Center cars sold in {board.year}.
                  </TableCell>
                </TableRow>
              )}
              {!isLoading && board && board.rows.map((r) => row(r))}
              {!isLoading && board && board.rows.length > 0 && row(board.total, true)}
            </TableBody>
          </Table>
          {board && (
            <div className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
              <p>
                <b>GPU</b> is the rep's number, pack already charged against the car. <b>GPU with pack</b> adds it back: what the company kept on the
                same cars, since pack is an internal charge, not money that left. The total counts each car <b>once</b> even where two people are
                named on it: {board.total.cars.toLocaleString()} cars against {board.personCarLines.toLocaleString()} person-car lines. Gross is the
                book's (sale less total cost less buy fee).
              </p>
              <p>
                Named on{" "}
                <CarsButton n={board.coverage.named} onClick={() => open(`Buy Center cars sold in ${y} with a commission line`, "", "named")} /> of{" "}
                {board.coverage.bcCars.toLocaleString()} BC cars ({pct(board.coverage.named, board.coverage.bcCars)}).{" "}
                {board.coverage.bcCars > board.coverage.named && (
                  <>
                    <CarsButton n={board.coverage.bcCars - board.coverage.named} onClick={() => open(`Buy Center cars sold in ${y} with nobody named`, "", "notnamed")} /> have
                    nobody named.
                  </>
                )}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <UnsoldBcLinesCard reloadKey={saved} onChanged={refresh} />

      <CarListDialog target={target} onClose={() => setTarget(null)} />
      <BcEntryDialog
        open={entryOpen}
        onClose={() => setEntryOpen(false)}
        onSaved={() => {
          setSaved((n) => n + 1);
          refresh();
        }}
      />
    </div>
  );
};

export default BuyCenter;
