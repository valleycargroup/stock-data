import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import StatTile from "@/components/dashboard/StatTile";
import FeedChangesCard from "@/components/feeds/FeedChangesCard";
import PingLine from "@/components/feeds/PingLine";
import { useFeedRows } from "@/components/feeds/FeedRowFilter";
import { PauseButton, PausedBanner } from "@/components/feeds/PauseControl";
import { fleetCommandApi, type CameBack, type FeedDifference, type FleetCommandSummary } from "@/lib/api";

function money(v: number | null): string {
  return v === null ? "—" : `$${Math.round(v).toLocaleString()}`;
}

function when(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString() : "never";
}

const NEXT_LABEL: Record<CameBack["next"], string> = {
  done: "Buyback record exists",
  none: "Kick: nothing to create",
  create: "Back on the ground: ready for a buyback record",
  waiting: "Bought back, not back on the ground yet",
  check: "Bought back; Fleet Command has no return trip to go by",
};

const DifferenceTable = ({
  title,
  note,
  total,
  rows,
  showOwner = false,
}: {
  title: string;
  note: string;
  total: number;
  rows: FeedDifference[];
  showOwner?: boolean;
}) => {
  const { box, shown, note: matchNote, pager } = useFeedRows(rows, total, `feed-filter-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold text-muted-foreground">
          {title} ({total})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-3 text-xs text-muted-foreground">{note}</p>
        {box}
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">No row matches that.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>VIN</TableHead>
                <TableHead>Stock #</TableHead>
                <TableHead>The book says</TableHead>
                <TableHead>Fleet Command says</TableHead>
                {showOwner && <TableHead>Book value is</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.vin}>
                  <TableCell className="font-medium">{r.vin}</TableCell>
                  <TableCell>{r.stock ?? "—"}</TableCell>
                  <TableCell>{r.book}</TableCell>
                  <TableCell>{r.fleetCommand}</TableCell>
                  {showOwner && <TableCell className="text-muted-foreground">{r.owner || "—"}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {pager}
        {matchNote && <p className="mt-3 text-xs text-muted-foreground">{matchNote}</p>}
      </CardContent>
    </Card>
  );
};

// What Fleet Command last said about each car, beside the book. A pull writes
// the delivered date into the book; the "Create buyback record" button adds a
// BB row. The rules behind every list are in the server's lib/fleetCommandFeed.ts.
const FleetCommandFeed = () => {
  const { toast } = useToast();
  const [summary, setSummary] = useState<FleetCommandSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  function refresh() {
    return fleetCommandApi
      .summary()
      .then(setSummary)
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load the Fleet Command feed",
          description: error instanceof Error ? error.message : undefined,
        });
      });
  }

  useEffect(() => {
    refresh().finally(() => setIsLoading(false));
  }, [toast]);

  async function pullNow() {
    setBusy("pull");
    try {
      const result = await fleetCommandApi.pull();
      const made = result.buybacksCreated.length;
      toast({
        title: "Pulled from Fleet Command",
        description: `${result.vehicles} vehicles read; ${result.fieldsWritten} delivered date${result.fieldsWritten === 1 ? "" : "s"} written.${made ? ` ${made} buyback record${made === 1 ? "" : "s"} created.` : ""}`,
      });
      await refresh();
    } catch (error) {
      toast({ variant: "destructive", title: "Pull failed", description: error instanceof Error ? error.message : undefined });
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function createBuyback(car: CameBack) {
    setBusy(car.baseVin);
    try {
      const created = await fleetCommandApi.createBuyback(car.baseVin);
      toast({ title: "Buyback record created", description: `${created.vin}, stock ${created.stock ?? "—"}.` });
      await refresh();
    } catch (error) {
      toast({ variant: "destructive", title: "Not created", description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  if (isLoading || !summary) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  const { status, comparison } = summary;
  const last = status.lastRun;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Fleet Command</h1>
        <div className="flex gap-2">
          <PauseButton app="Fleet Command" pause={summary.pause} setPaused={fleetCommandApi.setPaused} onChanged={refresh} />
          <Button onClick={pullNow} disabled={!status.configured || busy !== null || !!summary.pause?.paused} className="gap-2">
            <RefreshCw className="h-4 w-4" />
            {busy === "pull" ? "Pulling…" : "Pull now"}
          </Button>
        </div>
      </div>
      <PausedBanner app="Fleet Command" pause={summary.pause} />
      <p className="text-sm text-muted-foreground">
        Where Fleet Command says each car is, read straight from Fleet Command and set beside the book. A pull writes
        two things into the book. First, each car's recon and transport costs: a recon job once it is done and approved
        for payment, a transport leg once it has a cost (they show on the car, and on the Recon and Transport pages).
        Second, the delivered date, from the day Fleet Command marked outbound transport delivered. A
        blank is filled, a date from the spreadsheet is replaced and a date Fleet Command set before is kept up to date; a
        date edited here by a person is never overwritten. It is not written when the car has been kicked since, is on its way back, or has no sale in the
        book. The delivered date is one of the commission gates, so filling it can make a commission payable. Sales
        come from the Auction; the lists below are where the two disagree.{" "}
        {status.pullMinutes ? `Pulled automatically every ${status.pullMinutes} minutes.` : "Pulled only when you press Pull now."}
      </p>
      <PingLine app="Fleet Command" ping={summary.ping} />

      {!status.configured && (
        <Card>
          <CardContent className="p-4 text-sm text-destructive">
            The feed is not set up on this server: the Fleet Command address or the key is missing.
          </CardContent>
        </Card>
      )}
      {last && last.ok === false && (
        <Card>
          <CardContent className="p-4 text-sm text-destructive">
            The last pull failed ({when(last.startedAt)}): {last.error ?? "no reason recorded"}. What is shown below is
            from the last pull that worked, {when(status.lastGoodRun)}.
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatTile
          label="Last good pull"
          value={status.lastGoodRun ? new Date(status.lastGoodRun).toLocaleDateString() : "Never"}
          sublabel={last?.ok ? `${last.bookChanges ?? 0} delivered dates written` : when(status.lastGoodRun)}
        />
        <StatTile label="In Fleet Command" value={comparison.fleetCommandVehicles.toLocaleString()} sublabel={`${comparison.matched.toLocaleString()} found in the book`} />
        <StatTile label="Not in the book" value={comparison.notInBook.toLocaleString()} sublabel="in Fleet Command only" />
        <StatTile label="Came back" value={comparison.cameBack.length.toLocaleString()} sublabel="kicked or bought back" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Came back ({comparison.cameBack.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">
            Cars that came back from a dealer. Kicks and buybacks are entered in Fleet Command: <b>Kicked</b> when the
            dealer sends the car back before paying us, <b>Buyback</b> when they had paid and we buy it back (only
            possible once the car was delivered to them). The buying dealer stays on the car here until it is sold
            again. A buyback gets its own record (the VIN with BB on the end) by itself once the car is back on the
            ground, and the original sale is left as it is.
          </p>
          <p className="mb-3 text-xs text-muted-foreground">
            A kick entered before Fleet Command had the Buyback button, or through its spreadsheet upload, doesn't say
            which it was. For those the book decides: paid <i>and</i> delivered is a buyback; otherwise a kick
            ("Decided by" says "the book").{" "}
            {status.autoBuyback ? "Their records are created automatically too." : "Their buyback record is only created when you press the button."}
          </p>
          {comparison.cameBack.length === 0 ? (
            <p className="text-sm text-muted-foreground">Fleet Command shows no kicked cars that are in the book.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>VIN</TableHead>
                  <TableHead>Sold to</TableHead>
                  <TableHead>Sold</TableHead>
                  <TableHead>Came back</TableHead>
                  <TableHead>Kick or buyback</TableHead>
                  <TableHead>Decided by</TableHead>
                  <TableHead>Back on the ground</TableHead>
                  <TableHead>Dealer paid</TableHead>
                  <TableHead>Price</TableHead>
                  <TableHead>Where it stands</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {comparison.cameBack.map((car) => (
                  <TableRow key={car.baseVin}>
                    <TableCell className="font-medium">
                      {car.baseVin}
                      <span className="ml-2 text-xs text-muted-foreground">{car.stock ?? ""}</span>
                    </TableCell>
                    <TableCell>{car.dealer ?? "—"}</TableCell>
                    <TableCell>{car.soldDate ?? "—"}</TableCell>
                    <TableCell>{car.kickedDate ?? "—"}</TableCell>
                    <TableCell>{car.kind === "buyback" ? "Buyback" : "Kick"}</TableCell>
                    <TableCell>{car.kindFrom === "fleet_command" ? "Fleet Command" : "the book (paid date)"}</TableCell>
                    <TableCell>{car.backOnGroundDate ?? (car.backOnGround === true ? "yes" : car.backOnGround === false ? "on its way back" : "not known")}</TableCell>
                    <TableCell>{car.dealerPaid ?? "not paid"}</TableCell>
                    <TableCell>{money(car.salePrice)}</TableCell>
                    <TableCell>
                      {NEXT_LABEL[car.next]}
                      {car.buybackVin && <span className="ml-2 text-xs text-muted-foreground">{car.buybackVin}</span>}
                    </TableCell>
                    <TableCell className="text-right">
                      {car.kind === "buyback" && car.next !== "done" && (
                        <Button size="sm" variant={car.next === "create" ? "default" : "outline"} disabled={busy !== null} onClick={() => createBuyback(car)}>
                          {busy === car.baseVin ? "Creating…" : "Create buyback record"}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <DifferenceTable
        title="Delivered in Fleet Command, no delivered date in the book"
        note="A delivery the pull could not write, with the reason. Delivered gates the wholesale commission, so each of these is a date the book is missing."
        total={comparison.counts.deliveredOnlyInFleetCommand}
        rows={comparison.deliveredOnlyInFleetCommand}
      />
      <DifferenceTable
        title="Delivered date differs"
        note="Not overwritten, because the book's date was edited here by a person (or Settings has the spreadsheet winning)."
        total={comparison.counts.deliveredDateDiffers}
        rows={comparison.deliveredDateDiffers}
        showOwner
      />
      <DifferenceTable
        title="Delivered in the book, not in Fleet Command"
        note="The book has a delivered date and Fleet Command does not show the car delivered. Either the date was keyed ahead of the car, or Fleet Command was never updated."
        total={comparison.counts.deliveredOnlyInBook}
        rows={comparison.deliveredOnlyInBook}
      />
      <DifferenceTable
        title="Sold in the book, not in Fleet Command"
        note="Fleet Command learns of a sale from the spreadsheet upload, so these have usually just not been uploaded there yet."
        total={comparison.counts.soldOnlyInBook}
        rows={comparison.soldOnlyInBook}
      />
      <DifferenceTable
        title="Sold in Fleet Command, not in the book"
        note="Fleet Command shows a buyer and the book shows the car unsold: a sale undone in the book that Fleet Command still carries, or the other way round."
        total={comparison.counts.soldOnlyInFleetCommand}
        rows={comparison.soldOnlyInFleetCommand}
      />

      <FeedChangesCard feed="Fleet Command" rows={comparison.recentChanges} />
    </div>
  );
};

export default FleetCommandFeed;
