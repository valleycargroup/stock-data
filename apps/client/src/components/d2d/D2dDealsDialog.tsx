import { Link } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { money, type D2dBookDeal } from "@/lib/d2dBookApi";
import FindCarBox, { matchesFind, useFind } from "@/components/FindCarBox";

// what the D2D "Find a deal" boxes search: VIN, stock #, the car, both dealers and both reps
export const dealMatches = (find: string, d: D2dBookDeal) => matchesFind(find, d.vin, d.stock_number, d.vehicle, d.from_dealer, d.sold_to, d.brought_in_by, d.sold_by);

// The deals behind a number on the Dealer to Dealer page (Darren's tiles and rows each opened their deals).
export interface DealsTarget {
  title: string;
  ids: string[];
}

export function D2dDealTag({ d }: { d: D2dBookDeal }) {
  if (d.unwind) return <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">UNWIND</span>;
  if (d.unwound_by) return <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">UNWOUND{d.held_out ? " · LEFT OUT" : ""}</span>;
  return null;
}

// Darren's "every deal" table: sold, stock, vehicle, from, to, brought in, sold by, fees, transport, goodwill,
// gross, commission, net, collected
export function D2dDealsTable({ deals, onOpen }: { deals: D2dBookDeal[]; onOpen?: () => void }) {
  const sorted = deals.slice().sort((a, b) => (b.sale_date || "").localeCompare(a.sale_date || ""));
  const tot = (f: (d: D2dBookDeal) => number) => sorted.filter((d) => !(d.held_out ?? d.unwind)).reduce((s, d) => s + f(d), 0);
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow className="whitespace-nowrap">
            <TableHead>Sold</TableHead>
            <TableHead>Stock #</TableHead>
            <TableHead>Vehicle</TableHead>
            <TableHead>From</TableHead>
            <TableHead>To</TableHead>
            <TableHead>Brought in</TableHead>
            <TableHead>Sold by</TableHead>
            <TableHead className="text-right">Sale fee</TableHead>
            <TableHead className="text-right">Buy fee</TableHead>
            <TableHead className="text-right">Transport</TableHead>
            <TableHead className="text-right">Goodwill</TableHead>
            <TableHead className="text-right">Gross</TableHead>
            <TableHead className="text-right">Commission</TableHead>
            <TableHead className="text-right">Net</TableHead>
            <TableHead>Collected</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.length === 0 && (
            <TableRow>
              <TableCell colSpan={15} className="text-center text-muted-foreground">
                No deals.
              </TableCell>
            </TableRow>
          )}
          {sorted.map((d) => {
            const typedDiffers = d.typed_gross !== null && Math.abs(d.typed_gross - d.gross) > 0.01;
            return (
              <TableRow key={d.id}>
                <TableCell className="whitespace-nowrap">{d.sale_date || "—"}</TableCell>
                <TableCell className="whitespace-nowrap font-medium">
                  <Link to={`/d2d/${d.id}`} className="hover:underline" onClick={onOpen}>
                    {d.stock_number || d.vin}
                  </Link>
                  <D2dDealTag d={d} />
                  {d.from_auction && <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Auction</span>}
                </TableCell>
                <TableCell>{d.vehicle || "—"}</TableCell>
                <TableCell>{d.from_dealer || "—"}</TableCell>
                <TableCell>{d.sold_to || "—"}</TableCell>
                <TableCell>{d.brought_in_by || "—"}</TableCell>
                <TableCell>{d.sold_by || "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{d.sale_fee ? money(d.sale_fee) : "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{d.buy_fee ? money(d.buy_fee) : "—"}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {d.we_hauled ? (d.trans_profit ? money(d.trans_profit) : <span className="text-muted-foreground">no margin</span>) : <span className="text-muted-foreground">they collected</span>}
                  {d.trans_profit_worked && <div className="text-[10px] text-muted-foreground">worked out</div>}
                </TableCell>
                <TableCell className={`text-right tabular-nums ${d.goodwill ? "text-destructive" : ""}`}>{d.goodwill ? `-${money(d.goodwill)}` : "—"}</TableCell>
                <TableCell className={`text-right tabular-nums ${d.gross < 0 && !d.unwind ? "text-destructive" : ""}`}>
                  {money(d.gross)}
                  {typedDiffers && <div className="text-[10px] text-amber-700 dark:text-amber-400">typed {money(d.typed_gross)}</div>}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {d.buyer_comm + d.seller_comm ? money(d.buyer_comm + d.seller_comm) : "—"}
                  {d.comm_by_rule && d.buyer_comm + d.seller_comm > 0 && <div className="text-[10px] text-muted-foreground">by the rule</div>}
                  {!d.comm_by_rule && (d.buyer_comm_worked || d.seller_comm_worked) && <div className="text-[10px] text-muted-foreground">one side worked out</div>}
                </TableCell>
                <TableCell className={`text-right tabular-nums ${d.net < 0 && !d.unwind ? "text-destructive" : ""}`}>{money(d.net)}</TableCell>
                <TableCell className="whitespace-nowrap">{d.sale_paid_at || <span className="text-destructive">not paid</span>}</TableCell>
              </TableRow>
            );
          })}
          {sorted.length > 1 && (
            <TableRow className="font-semibold">
              <TableCell colSpan={7}>Total{sorted.some((d) => d.unwind) ? " (unwinds left out)" : ""}</TableCell>
              <TableCell className="text-right tabular-nums">{money(tot((d) => d.sale_fee))}</TableCell>
              <TableCell className="text-right tabular-nums">{money(tot((d) => d.buy_fee))}</TableCell>
              <TableCell className="text-right tabular-nums">{money(tot((d) => d.trans_profit))}</TableCell>
              <TableCell className="text-right tabular-nums">{money(-tot((d) => d.goodwill))}</TableCell>
              <TableCell className="text-right tabular-nums">{money(tot((d) => d.gross))}</TableCell>
              <TableCell className="text-right tabular-nums">{money(tot((d) => d.buyer_comm + d.seller_comm))}</TableCell>
              <TableCell className="text-right tabular-nums">{money(tot((d) => d.net))}</TableCell>
              <TableCell />
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

const D2dDealsDialog = ({ target, deals, onClose }: { target: DealsTarget | null; deals: D2dBookDeal[]; onClose: () => void }) => {
  // every deal is already on the page, so the box filters those
  const { q, setQ, find } = useFind(target);
  const want = new Set(target?.ids || []);
  const all = deals.filter((d) => want.has(d.id));
  const list = all.filter((d) => dealMatches(find, d));
  const fees = list.reduce((s, d) => s + d.sale_fee + d.buy_fee, 0);
  const gross = list.filter((d) => !(d.held_out ?? d.unwind)).reduce((s, d) => s + d.gross, 0);
  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] w-[95vw] max-w-[95vw] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{target?.title}</DialogTitle>
          <DialogDescription>
            {find ? `${list.length} of ${all.length} ${all.length === 1 ? "deal" : "deals"} ${list.length === 1 ? "matches" : "match"} "${find}"` : `${list.length} deal${list.length === 1 ? "" : "s"}`} · {money(fees)} in fees · {money(gross)} gross. Click a stock number to open the deal.
          </DialogDescription>
        </DialogHeader>
        <FindCarBox id="d2d-deals-search" value={q} onChange={setQ} placeholder="Find a deal: VIN, stock #, dealer or rep" />
        <D2dDealsTable deals={list} onOpen={onClose} />
      </DialogContent>
    </Dialog>
  );
};

export default D2dDealsDialog;
