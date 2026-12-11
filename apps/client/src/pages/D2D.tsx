import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { d2dApi, type D2dImportResult } from "@/lib/api";
import { d2dBookApi, money, type D2dBook, type D2dPeriod } from "@/lib/d2dBookApi";
import ExportButton from "@/components/ExportButton";
import CsvUploadButton from "@/components/CsvUploadButton";
import D2dDealsDialog, { D2dDealsTable, dealMatches, type DealsTarget } from "@/components/d2d/D2dDealsDialog";
import FindCarBox, { matchesFind, useFind } from "@/components/FindCarBox";
import { cn } from "@/lib/utils";
import { HelpTerm } from "@/components/HelpTerm";
// dashboard-d2d package (2026-12-04)
import GoodwillCard from "@/components/d2d/GoodwillCard";
import D2dCostsCard from "@/components/d2d/D2dCostsCard";

// Dealer to Dealer, as Darren's 17 Sept face had it (source/part4g_d2d.js), plus his 4 Sept grouping fold.
// Everything is worked out on the server (lib/d2dBook.ts) except the commission rate picker, which only
// changes what the fees would pay at another rate and is never saved.

function describeD2dImport(result: D2dImportResult): string {
  return `${result.inserted} new, ${result.updated} updated (${result.withVin} of ${result.rawRows} rows had a VIN).`;
}

const PERIODS: { key: D2dPeriod; label: string }[] = [
  { key: "all", label: "All deals" },
  { key: "ytd", label: "Year to date" },
  { key: "mtd", label: "Month to date" },
];
const PCT_OPTIONS = [0, 5, 7.5, 10, 12.5, 15, 20];
const GROUPS = [
  { key: "month", label: "By month" },
  { key: "buying", label: "Buying dealer" },
  { key: "selling", label: "Selling dealer" },
] as const;

function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("rounded-full border px-3 py-1 text-xs", on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:border-primary")}
    >
      {children}
    </button>
  );
}

function Tile({ label, value, sub, negative, onClick }: { label: string; value: string; sub?: string; negative?: boolean; onClick?: () => void }) {
  const body = (
    <CardContent className="p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground"><HelpTerm text={label} /></div>
      <div className={cn("mt-1 text-2xl font-semibold tabular-nums", negative ? "text-destructive" : "text-foreground")}>{value}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
      {onClick && <div className="mt-1 text-xs text-primary">See the deals</div>}
    </CardContent>
  );
  if (!onClick) return <Card>{body}</Card>;
  return (
    <Card className="transition-colors hover:border-primary">
      <button type="button" onClick={onClick} className="w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {body}
      </button>
    </Card>
  );
}

function CheckLine({ ok, badge, title, children }: { ok: boolean; badge: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2">
      <span className={cn("min-w-[72px] rounded px-2 py-0.5 text-center text-xs font-semibold tabular-nums", ok ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" : "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200")}>
        {badge}
      </span>
      <div className="text-sm">
        <div className="font-medium">{title}</div>
        {children && <div className="text-xs text-muted-foreground">{children}</div>}
      </div>
    </div>
  );
}

const SectionTitle = ({ children }: { children: React.ReactNode }) => <CardTitle className="text-sm font-semibold text-muted-foreground">{children}</CardTitle>;

const D2D = () => {
  const { toast } = useToast();
  const [period, setPeriod] = useState<D2dPeriod>("all");
  const [book, setBook] = useState<D2dBook | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [target, setTarget] = useState<DealsTarget | null>(null);
  const [pct, setPct] = useState(10);
  const [pctText, setPctText] = useState("10");
  const [groupBy, setGroupBy] = useState<(typeof GROUPS)[number]["key"]>("month");
  // By dealer: the "Find a dealer or car" box keeps a dealer whose name matches, or who has a deal that does
  const dealerFind = useFind();

  function refresh(p = period) {
    return d2dBookApi
      .book(p)
      .then(setBook)
      .catch((error) => {
        toast({ variant: "destructive", title: "Failed to load the D2D book", description: error instanceof Error ? error.message : undefined });
      });
  }

  useEffect(() => {
    setIsLoading(true);
    refresh(period).finally(() => setIsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, toast]);

  // dashboard-d2d package (2026-12-04): held_out = the BB leg, and its original too when that setting is on
  const live = useMemo(() => (book ? book.deals.filter((d) => !(d.held_out ?? d.unwind)) : []), [book]);
  const dealerRows = useMemo(() => {
    if (!book) return [];
    const f = dealerFind.find;
    if (!f) return book.dealers;
    const byId = new Map(book.deals.map((d) => [d.id, d]));
    return book.dealers.filter((r) => matchesFind(f, r.name) || r.ids.some((id) => {
      const d = byId.get(id);
      return !!d && dealMatches(f, d);
    }));
  }, [book, dealerFind.find]);
  const unwinds = useMemo(() => (book ? book.deals.filter((d) => d.unwind || d.held_out) : []), [book]);

  if (isLoading || !book) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  const t = book.totals;
  const rate = pct / 100;
  const open = (title: string, ids: string[]) => setTarget({ title, ids });
  // the match check at the picked rate (deals with no commission recorded are worked out by the 10% rule, so
  // they are left out of it)
  const recorded = live.filter((d) => !d.comm_by_rule);
  const commOff = recorded.filter((d) => Math.abs(d.buyer_comm - d.sale_fee * rate) > 0.01 || Math.abs(d.seller_comm - d.buy_fee * rate) > 0.01);
  const totRecorded = book.reps.reduce((s, r) => s + r.commission, 0);
  const totAtRate = book.reps.reduce((s, r) => s + (r.saleFees + r.buyFees) * rate, 0);
  const groupRows = book.groups[groupBy];
  const groupLabel = GROUPS.find((g) => g.key === groupBy)?.label || "";
  const c = book.check;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Dealer to Dealer</h1>
          <p className="text-sm text-muted-foreground">One dealer's car to another dealer, direct. We are paid in fees, not in the car.</p>
        </div>
        <div className="flex gap-2">
          <CsvUploadButton permission="d2d.upload" label="Import AUCTION CSV" onUpload={d2dApi.import} describeResult={describeD2dImport} onSuccess={() => refresh()} />
          <ExportButton sheet="auction" tab="AUCTION" permission="d2d.export" />
          <Button asChild>
            <Link to="/d2d/new">Add Deal</Link>
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {PERIODS.map((p) => (
          <Pill key={p.key} on={period === p.key} onClick={() => setPeriod(p.key)}>
            {p.label}
          </Pill>
        ))}
        <span className="ml-2 text-xs text-muted-foreground">
          Month to date: {book.mtd.deals} deals, {money(book.mtd.gross)} gross, {money(book.mtd.net)} net · Year to date: {book.ytd.deals} deals, {money(book.ytd.gross)} gross, {money(book.ytd.net)} net (as of {book.today}, by sale date)
        </span>
      </div>

      {!!book.fromAuctionMissingFee && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
          {book.fromAuctionMissingFee} {book.fromAuctionMissingFee === 1 ? "deal" : "deals"} from the Auction still {book.fromAuctionMissingFee === 1 ? "needs" : "need"} a sale fee.
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Tile label="Deals" value={t.deals.toLocaleString()} sub={book.unwindCount ? `${book.unwindCount} unwound as well` : undefined} onClick={() => open("Every dealer-to-dealer deal", book.sets.live)} />
        <Tile label="Gross" value={money(t.gross)} sub={`fees + transport${t.goodwill ? " − goodwill" : ""}`} negative={t.gross < 0} onClick={() => open("Every deal", book.sets.live)} />
        <Tile label="Net" value={money(t.net)} sub={`after ${money(t.commission)} commission`} negative={t.net < 0} />
        <Tile label="Value moved" value={money(t.valueMoved)} sub="the cars themselves, not our money" />
        <Tile
          label="Not collected"
          value={book.notCollected.deals.toLocaleString()}
          sub={book.notCollected.deals ? `${money(book.notCollected.gross)} owed` : "all in"}
          negative={book.notCollected.deals > 0}
          onClick={book.notCollected.deals ? () => open("Not collected", book.sets.notCollected) : undefined}
        />
        <Tile label="Sale fees" value={money(t.saleFees)} sub={`${book.withSaleFee} deals`} />
        <Tile label="Buy fees" value={money(t.buyFees)} sub={`${book.withBuyFee} deals`} />
        <Tile
          label="Losing deals"
          value={book.losing.deals.toLocaleString()}
          sub={book.losing.deals ? money(book.losing.gross) : `none · goodwill ${money(t.goodwill)}`}
          negative={book.losing.deals > 0}
          onClick={book.losing.deals ? () => open("Losing deals", book.sets.losing) : undefined}
        />
      </div>

      <Card>
        <CardHeader>
          <SectionTitle>Where the money comes from</SectionTitle>
        </CardHeader>
        <CardContent className="divide-y">
          <CheckLine ok badge={money(t.saleFees)} title="Sale fees">
            Charged to the dealer we took the car from · {book.withSaleFee} deals
          </CheckLine>
          <CheckLine ok badge={money(t.buyFees)} title="Buy fees">
            Charged to the dealer we sold it to · {book.withBuyFee} deals
          </CheckLine>
          <CheckLine ok={!!t.transProfit} badge={money(t.transProfit)} title="Transport margin">
            {book.hauled} of {t.deals} deals we hauled; on the rest the dealer collected its own. Billed less what the carrier cost us.
          </CheckLine>
          <CheckLine ok={!t.goodwill} badge={t.goodwill ? `-${money(t.goodwill)}` : "$0"} title="Goodwill">
            {t.goodwill ? "Given back to settle a complaint. It comes off the gross on that deal." : "Nothing given back. Goodwill belongs on its deal (type it on the deal), not in overhead."}
          </CheckLine>
          <CheckLine ok badge="$0" title="Pack">
            A dealer-to-dealer car never packs. We never owned it; the vehicle price is a pass-through, not cost.
          </CheckLine>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <SectionTitle>
            Who gets paid, and on what · {money(t.commission)} on {t.deals} deals
          </SectionTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="rounded-md border px-4 py-3 text-sm">
            <div className="font-medium">Commission rate on a fee</div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {PCT_OPTIONS.map((o) => (
                <Pill
                  key={o}
                  on={Math.abs(pct - o) < 0.001}
                  onClick={() => {
                    setPct(o);
                    setPctText(String(o));
                  }}
                >
                  {o}%
                </Pill>
              ))}
              <Input type="number" step="0.5" min="0" max="100" value={pctText} onChange={(e) => setPctText(e.target.value)} className="h-8 w-24" placeholder="other" />
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const n = Number(pctText);
                  if (Number.isFinite(n)) setPct(Math.max(0, Math.min(100, n)));
                }}
              >
                Set
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Currently <b>{pct}%</b>. Nothing is saved: the rate lives on this page while it is open, so try one and read the numbers before agreeing it.
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            <b>10% of a fee goes to the person who earned that fee.</b> The rep who <b>brought the car in</b> is paid on the <b>sale fee</b> (the fee the selling dealer paid). The rep who <b>sold it</b> is paid on the{" "}
            <b>buy fee</b> (the fee the buying dealer paid). Commission is on the fees only; the car is not ours. Nothing pays until the money is in.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rep</TableHead>
                <TableHead className="text-right">Brought in</TableHead>
                <TableHead className="text-right">Sold</TableHead>
                <TableHead className="text-right">Fees earned on</TableHead>
                <TableHead className="text-right">Commission</TableHead>
                <TableHead className="text-right">At {pct}%</TableHead>
                <TableHead className="text-right">Not yet run</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {book.reps.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-muted-foreground">
                    No rep is named on these deals.
                  </TableCell>
                </TableRow>
              )}
              {book.reps.map((r) => {
                const at = (r.saleFees + r.buyFees) * rate;
                const diff = at - r.commission;
                return (
                  <TableRow key={r.name} className="cursor-pointer" onClick={() => open(`${r.name}: D2D deals`, r.ids)}>
                    <TableCell className="font-medium text-primary">{r.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.broughtIn || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.sold || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.saleFees + r.buyFees)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.commission)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <b>{money(at)}</b>
                      {Math.abs(diff) > 0.5 && <span className={cn("ml-1 text-[11px]", diff > 0 ? "text-destructive" : "text-muted-foreground")}>{diff > 0 ? "+" : ""}{money(diff)}</span>}
                    </TableCell>
                    <TableCell className={cn("text-right tabular-nums", r.notRun > 0 && "text-destructive")}>{r.notRun ? money(r.notRun) : "—"}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">
            <b>Commission</b> is what the book records for each side (or 10% of the fee where nothing is recorded); <b>not yet run</b> is commission with no paid date. <b>At {pct}%</b> is what the same fees would pay at the rate
            picked above. Across everyone: {money(totRecorded)} against {money(totAtRate)} at {pct}%{Math.abs(totAtRate - totRecorded) > 0.5 ? `, a difference of ${money(totAtRate - totRecorded)}` : ", the same"}.
          </p>
          <CheckLine ok={!commOff.length} badge={`${recorded.length - commOff.length} / ${recorded.length}`} title={`Commission matches ${pct}% of its own fee`}>
            {commOff.length
              ? `${commOff.map((d) => d.stock_number || d.vin).join(", ")} do not: worth a look.`
              : "Every deal, both sides. The deals with unequal fees (sale fee to the rep who brought it in, buy fee to the rep who sold it) are what settle which side is paid on which."}
            {book.check.commByRule ? ` ${book.check.commByRule} deal${book.check.commByRule === 1 ? " has" : "s have"} no commission recorded and are worked out at 10%, so they are not in this check.` : ""}
          </CheckLine>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <SectionTitle>By dealer, and the loss ratio · {book.dealers.length} dealers on one side or the other</SectionTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            A dealer we have both bought from and sold to is counted on both sides. The loss ratio is deals that came out negative over deals done: the number that says whether a relationship is worth keeping. Goodwill is
            counted here too. Each dealer's gross is the gross of its own deals, so the column is not added up across dealers.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <FindCarBox id="d2d-dealer-search" value={dealerFind.q} onChange={dealerFind.setQ} placeholder="Find a dealer or car: name, VIN or stock #" />
            {dealerFind.find && (
              <span className="text-xs text-muted-foreground">
                {dealerRows.length} of {book.dealers.length} dealers {dealerRows.length === 1 ? "matches" : "match"} "{dealerFind.find}"
              </span>
            )}
          </div>
          <Table>
            <TableHeader>
              <TableRow className="whitespace-nowrap">
                <TableHead>Dealer</TableHead>
                <TableHead className="text-right">Bought from</TableHead>
                <TableHead className="text-right">Sold to</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Goodwill</TableHead>
                <TableHead className="text-right">Losing deals</TableHead>
                <TableHead className="text-right">Loss ratio</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dealerRows.map((r) => (
                <TableRow key={r.name} className="cursor-pointer" onClick={() => open(`${r.name}: dealer to dealer`, r.ids)}>
                  <TableCell className="font-medium text-primary">{r.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.boughtFrom || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.soldTo || "—"}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", r.gross < 0 && "text-destructive")}>{money(r.gross)}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", r.goodwill > 0 && "text-destructive")}>{r.goodwill ? `-${money(r.goodwill)}` : "—"}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", r.losing > 0 && "text-destructive")}>{r.losing || "—"}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", r.lossRatio > 0 ? "text-destructive" : "text-emerald-700 dark:text-emerald-400")}>{r.lossRatio ? `${Math.round(r.lossRatio * 100)}%` : "clean"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <SectionTitle>Grouped</SectionTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex gap-2">
            {GROUPS.map((g) => (
              <Pill key={g.key} on={groupBy === g.key} onClick={() => setGroupBy(g.key)}>
                {g.label}
              </Pill>
            ))}
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{groupLabel}</TableHead>
                <TableHead className="text-right">Deals</TableHead>
                <TableHead className="text-right">Value moved</TableHead>
                <TableHead className="text-right">Fees</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Net</TableHead>
                <TableHead className="text-right">Not collected</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groupRows.map((g) => (
                <TableRow key={g.key} className="cursor-pointer" onClick={() => open(`D2D · ${g.label}`, g.ids)}>
                  <TableCell className="font-medium text-primary">{g.label}</TableCell>
                  <TableCell className="text-right tabular-nums">{g.deals}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(g.price)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(g.fees)}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", g.gross < 0 && "text-destructive")}>{money(g.gross)}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", g.net < 0 && "text-destructive")}>{money(g.net)}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", g.notCollected > 0 && "text-destructive")}>{g.notCollected || "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">Unwinds are left out here, as in every figure above.</p>
        </CardContent>
      </Card>

      {unwinds.length > 0 && (
        <Card>
          <CardHeader>
            <SectionTitle>Unwinds · {unwinds.length}</SectionTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="rounded-md border px-4 py-3 text-sm">
              An arbitration unwind is a <b>reversal, not a loss</b>. The car goes back the way it came (the two dealers swap sides) and the fees are given back. Darren's book marks the return leg with a stock number ending
              in <b>BB</b>. It is held out of every figure above; counting it as a losing deal would show a loss that never happened. The deal it reverses is tagged UNWOUND.
              {book.unwindBothHalves
                ? " The deal it reverses is held out too (Settings > Decisions (Dealer to Dealer)), so it is listed here and counts nowhere."
                : " The deal it reverses still counts, as in Darren's book (a setting in Settings > Decisions (Dealer to Dealer) can hold it out too)."}
            </p>
            <D2dDealsTable deals={unwinds} />
            {unwinds.map((u) =>
              u.unwind && u.typed_gross !== null ? (
                <p key={u.id} className="text-xs text-muted-foreground">
                  {u.stock_number}: reverses {u.unwind_of || "a deal that could not be found (the dealers do not swap)"}; the sheet's own gross on the return leg is {money(u.typed_gross)}.
                </p>
              ) : null,
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <SectionTitle>
            Every deal · {t.deals} · {money(t.gross)} gross
          </SectionTitle>
        </CardHeader>
        <CardContent>
          <D2dDealsTable deals={live} />
        </CardContent>
      </Card>

      {/* dashboard-d2d package (2026-12-04) */}
      <GoodwillCard onChange={() => refresh()} />
      <D2dCostsCard onChange={() => refresh()} />

      <Card>
        <CardHeader>
          <SectionTitle>Data check: the D2D book against itself</SectionTitle>
        </CardHeader>
        <CardContent className="divide-y">
          <CheckLine ok={!c.grossOff.length} badge={`${c.withTypedGross - c.grossOff.length} / ${c.withTypedGross}`} title="Gross = sale fee + buy fee + transport margin − goodwill">
            {c.grossOff.length ? c.grossOff.map((x) => `${x.stock} reads ${money(x.typed)}, the parts give ${money(x.worked)}`).join(" · ") : "Every deal with a typed gross."}
          </CheckLine>
          <CheckLine ok={!c.netOff.length} badge={`${c.withTypedNet - c.netOff.length} / ${c.withTypedNet}`} title="Net = gross − both commissions">
            {c.netOff.length ? c.netOff.map((x) => `${x.stock} reads ${money(x.typed)}, worked out ${money(x.worked)}`).join(" · ") : "Every deal with a typed net."}
          </CheckLine>
          <CheckLine ok={!c.commOff.length} badge={`${recorded.length - c.commOff.length} / ${recorded.length}`} title="Commission is 10% of its own fee">
            {c.commOff.length ? `${c.commOff.map((x) => x.stock).join(", ")} do not.` : "Every deal with commission recorded."}
          </CheckLine>
          <CheckLine ok={!c.missingSaleFee} badge={String(c.missingSaleFee)} title="Deals with no sale fee">
            A D2D deal normally carries a fee on both sides. The Auction does not know the selling dealer's fee, so a deal it adds needs one typed in.
          </CheckLine>
          <CheckLine ok={!c.noFromDealer} badge={String(c.noFromDealer)} title="Deals with no dealer we took the car from">
            Without it the sale fee cannot be put against a dealer in By dealer.
          </CheckLine>
          <CheckLine ok={!c.unlinkedUnwinds.length} badge={String(c.unlinkedUnwinds.length)} title="Unwinds that do not match a deal">
            {c.unlinkedUnwinds.length ? c.unlinkedUnwinds.join(", ") : "Every unwind finds the deal it reverses, with the dealers swapped."}
          </CheckLine>
          {/* dashboard-d2d package (2026-12-04) */}
          {!!(c.marginWorked || c.commWorked) && (
            <CheckLine ok badge={String((c.marginWorked ?? 0) + (c.commWorked ?? 0))} title="Blank values worked out">
              {c.marginWorked ?? 0} deal{c.marginWorked === 1 ? "" : "s"} with a blank transport margin worked out as charged − in − out; {c.commWorked ?? 0} with one side's
              blank commission worked out as 10% of its fee. Typed values are never replaced; each is marked "worked out" on the deal (Settings &gt;
              Decisions, Dealer to Dealer).
            </CheckLine>
          )}
          {!!c.withCostLines && (
            <CheckLine
              ok={!c.costLinesOff?.length}
              badge={`${c.withCostLines - (c.costLinesOff?.length ?? 0)} / ${c.withCostLines}`}
              title="Transport lines agree with the deal's own IN / OUT TRANS"
            >
              {c.costLinesOff?.length
                ? c.costLinesOff
                    .map((x) => `${x.stock}: ${x.typedIn !== null && x.lineIn !== null ? `IN TRANS ${money(x.typedIn)}, lines ${money(x.lineIn)}` : ""}${x.typedOut !== null && x.lineOut !== null ? ` OUT TRANS ${money(x.typedOut)}, lines ${money(x.lineOut)}` : ""}`)
                    .join(" · ") + ". The deal's own figure is used."
                : "Every deal with transport lines from the AUCTION_ sheets: where the deal has its own IN / OUT TRANS, the lines say the same."}
            </CheckLine>
          )}
          <CheckLine ok badge={String(t.deals)} title="No pack on any of them">
            Correct: a D2D car is never ours to recondition, and the D2D book has no pack.
          </CheckLine>
        </CardContent>
      </Card>

      <D2dDealsDialog target={target} deals={book.deals} onClose={() => setTarget(null)} />
    </div>
  );
};

export default D2D;
