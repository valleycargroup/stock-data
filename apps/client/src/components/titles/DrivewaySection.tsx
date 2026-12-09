import { useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { money, type DrivewayLine, type DrivewayRegister } from "@/lib/titleBookApi";
import { cn } from "@/lib/utils";
import { CheckLine, Tile } from "./TitleParts";
import { bookConfigNow, kindLabel } from "@/lib/bookConfig";

// Darren's Driveway tab (source/part4f_driveway.js): the register, and what the book says about it.
// The register raises a chase; the book closes it.

function RegisterTable({ lines, money: showMoney, sale = true }: { lines: DrivewayLine[]; money?: boolean; sale?: boolean }) {
  const sorted = lines.slice().sort((a, b) => (b.sold_date || "").localeCompare(a.sold_date || ""));
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Sold</TableHead>
            <TableHead>Stock #</TableHead>
            <TableHead>Vehicle</TableHead>
            <TableHead>To</TableHead>
            <TableHead>State</TableHead>
            <TableHead>Seller</TableHead>
            {showMoney && sale && <TableHead className="text-right">Sale</TableHead>}
            {showMoney && <TableHead>Dealer paid</TableHead>}
            <TableHead>Picked up</TableHead>
            <TableHead>Book delivery</TableHead>
            <TableHead className="text-right">Standing</TableHead>
            <TableHead>Register note</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.length === 0 && (
            <TableRow>
              <TableCell colSpan={12} className="text-center text-muted-foreground">
                None.
              </TableCell>
            </TableRow>
          )}
          {sorted.map((l) => {
            const late = !l.marked_delivered && l.days_standing !== null && l.days_standing > 14;
            return (
              <TableRow key={l.id}>
                <TableCell className="whitespace-nowrap">{l.sold_date || "—"}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {l.car_id ? (
                    <Link to={`/titles/${l.car_id}`} className="hover:underline">
                      {l.stock_number || l.vin}
                    </Link>
                  ) : (
                    <span className="text-destructive">{l.before_this_book ? "before this book" : "not in the book"}</span>
                  )}
                </TableCell>
                <TableCell>{l.vehicle || "—"}</TableCell>
                <TableCell>{l.sold_to || "—"}</TableCell>
                <TableCell>{l.state || "—"}</TableCell>
                <TableCell>{l.seller || "—"}</TableCell>
                {showMoney && sale && <TableCell className="text-right tabular-nums">{money(l.sale_price)}</TableCell>}
                {showMoney && <TableCell className="whitespace-nowrap">{l.dealer_paid_at || <span className="text-muted-foreground">not yet</span>}</TableCell>}
                <TableCell className="whitespace-nowrap">
                  {l.marked_delivered ? (
                    l.pickup_date || <span className="text-muted-foreground">ticked, no date</span>
                  ) : l.pickup_date ? (
                    <b className="text-amber-700 dark:text-amber-400">booked {l.pickup_date}</b>
                  ) : (
                    <b className="text-destructive">{l.pickup_text || "—"}</b>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap">{l.book_delivered_at || "—"}</TableCell>
                <TableCell className={cn("text-right tabular-nums", late && "font-semibold text-destructive")}>{l.days_standing === null ? "—" : `${l.days_standing}d`}</TableCell>
                <TableCell className="text-xs">{l.note || ""}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

const DrivewaySection = ({ reg, open }: { reg: DrivewayRegister; open: (title: string, ids: string[]) => void }) => {
  const [showAll, setShowAll] = useState(false);
  const t = reg.tiles;
  const ck = reg.checks;
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Driveway: the register, and what the book says about it</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
            <Tile label="On the register" value={t.onRegister.lines.toLocaleString()} sub={`${t.onRegister.matched} matched to a car`} onClick={() => open("Every driveway deal on the register", t.onRegister.ids)} />
            <Tile label="Still standing" value={t.stillStanding.lines.toLocaleString()} sub="not ticked, no delivery in the book" negative={t.stillStanding.lines > 0} onClick={t.stillStanding.ids.length ? () => open("Still standing", t.stillStanding.ids) : undefined} />
            <Tile label="Gone, register not ticked" value={t.goneNotTicked.lines.toLocaleString()} sub="the book has a delivery date" onClick={t.goneNotTicked.ids.length ? () => open("Delivered per the book, still open on the register", t.goneNotTicked.ids) : undefined} />
            <Tile label="Paid for and still here" value={t.paidStillHere.lines.toLocaleString()} sub={t.paidStillHere.collected !== null ? `${money(t.paidStillHere.collected)} collected` : undefined} negative={t.paidStillHere.lines > 0} onClick={t.paidStillHere.ids.length ? () => open("Dealer paid, car not picked up", t.paidStillHere.ids) : undefined} />
            <Tile label="Tagged in the book" value={t.taggedInBook.cars.toLocaleString()} sub={`channel ${kindLabel(bookConfigNow(), "driveway")}`} onClick={() => open(`Cars on channel ${kindLabel(bookConfigNow(), "driveway")} in the book`, t.taggedInBook.ids)} />
            <Tile label="Ticked, no delivery date" value={t.tickedNoDelivery.lines.toLocaleString()} sub={t.tickedNoDelivery.amount !== null ? `${money(t.tickedNoDelivery.amount)} in sales` : undefined} negative={t.tickedNoDelivery.lines > 0} onClick={t.tickedNoDelivery.ids.length ? () => open("Ticked off the register, no delivery date in the book", t.tickedNoDelivery.ids) : undefined} />
          </div>

          <div>
            <h3 className="mb-1 text-sm font-semibold">Not picked up</h3>
            <p className="mb-2 text-xs text-muted-foreground">
              The register is not ticked and the book has no delivery date. The note is what is written on the register; it is the only record of who is chasing it.
              {t.paidStillHere.lines ? ` ${t.paidStillHere.lines} of these have already been paid for${t.paidStillHere.collected !== null ? `: ${money(t.paidStillHere.collected)} of a dealer's money against a car on our ground` : ""}.` : ""}
            </p>
            {reg.notPickedUp.length ? <RegisterTable lines={reg.notPickedUp} money sale={reg.showMoney} /> : <p className="rounded-md border px-4 py-3 text-sm">Nothing is still standing: every car on the register is ticked off on it or carries a delivery date in the book.</p>}
          </div>

          {reg.goneNotTicked.length > 0 && (
            <div>
              <h3 className="mb-1 text-sm font-semibold">Gone, but still open on the register</h3>
              <p className="mb-2 text-xs text-muted-foreground">
                {reg.goneNotTicked.length} were open only because nobody ticked the register: the book carries a delivery date for every one. <b>The book closes a row; the register only raises one.</b>
              </p>
              <RegisterTable lines={reg.goneNotTicked} money sale={reg.showMoney} />
            </div>
          )}

          {reg.tickedNoDelivery.length > 0 && (
            <div>
              <h3 className="mb-1 text-sm font-semibold">Ticked off the register, no delivery date in the book</h3>
              <p className="mb-2 text-xs text-muted-foreground">
                This gap costs money rather than time: the wholesale commission gate needs the delivery date, so until it is entered the seller is not paid on a car that has already gone.
              </p>
              <RegisterTable lines={reg.tickedNoDelivery} money sale={reg.showMoney} />
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">The register against the book (joined on VIN)</CardTitle>
        </CardHeader>
        <CardContent className="divide-y">
          <CheckLine ok={!ck.taggedNotOnRegister.count} badge={String(ck.taggedNotOnRegister.count)} title={`On ${kindLabel(bookConfigNow(), "driveway")} in the book, not on the register`}>
            {ck.taggedNotOnRegister.count ? (
              <>
                The book says driveway and the register has never seen them, so nobody is chasing the delivery.{" "}
                <button type="button" className="text-primary hover:underline" onClick={() => open(`${kindLabel(bookConfigNow(), "driveway")} in the book, not on the register`, ck.taggedNotOnRegister.ids)}>
                  See them
                </button>
              </>
            ) : (
              "Every driveway car in the book is on the register."
            )}
          </CheckLine>
          <CheckLine ok={!ck.notInBook.length} badge={String(ck.notInBook.length)} title="On the register, no such VIN in the book">
            {ck.notInBook.length ? `${ck.notInBook.map((l) => l.vehicle || l.vin).join(" · ")}: a mistyped VIN or a car that never got entered.` : "Every register row finds its car."}
          </CheckLine>
          {ck.beforeThisBook > 0 && (
            <CheckLine ok badge={String(ck.beforeThisBook)} title="Before this book began">
              Marked OLD SD on the register: deals that predate the current Stock Data. Absent on purpose, not missing.
            </CheckLine>
          )}
          <CheckLine ok={!ck.notTagged.count} badge={String(ck.notTagged.count)} title={`On the register, not on channel ${kindLabel(bookConfigNow(), "driveway")} in the book`}>
            {ck.notTagged.count ? (
              <>
                These fall into the wrong channel in every count.{" "}
                <button type="button" className="text-primary hover:underline" onClick={() => open("On the register, another channel in the book", ck.notTagged.ids)}>
                  See them
                </button>
              </>
            ) : (
              `Every register car is on ${kindLabel(bookConfigNow(), "driveway")}.`
            )}
          </CheckLine>
          <CheckLine ok={!ck.dateGap.count} badge={String(ck.dateGap.count)} title="Pickup date and the book's delivery date disagree">
            {ck.dateGap.count ? (
              <>
                Both records carry a date and they are not the same day. The book's delivery date drives the payroll gate, so where they differ it is the book that pays people.{" "}
                <button type="button" className="text-primary hover:underline" onClick={() => open("Pickup date disagrees with the book's delivery date", ck.dateGap.ids)}>
                  See them
                </button>
              </>
            ) : (
              "Every matched date agrees."
            )}
          </CheckLine>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">
            Who sells driveway, and how fast they move · {t.onRegister.lines} deals · {reg.sellers.length} people
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">Days to pickup is measured from the sale to whichever date exists: the register's pickup or the book's delivery. A median, so one car that sat for two months does not move the number.</p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Seller</TableHead>
                <TableHead className="text-right">Deals</TableHead>
                <TableHead className="text-right">Still standing</TableHead>
                <TableHead className="text-right">Median days to pickup</TableHead>
                {reg.showGross && <TableHead className="text-right">Gross</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {reg.sellers.map((s) => (
                <TableRow key={s.name} className="cursor-pointer" onClick={() => open(`Driveway: ${s.name}`, s.ids)}>
                  <TableCell className="font-medium text-primary">{s.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.deals}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", s.stillStanding > 0 && "font-semibold text-destructive")}>{s.stillStanding || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.medianDaysToPickup === null ? "—" : `${s.medianDaysToPickup}d`}</TableCell>
                  {reg.showGross && <TableCell className="text-right tabular-nums">{money(s.gross)}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {reg.showGross && <p className="text-xs text-muted-foreground">Gross is the book's gross on the matched cars (sale − total cost − buy fee), shown to full admins only.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-semibold text-muted-foreground">The whole register · {reg.register.length} deals</CardTitle>
          <Button size="sm" variant="outline" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Hide" : "Show"}
          </Button>
        </CardHeader>
        {showAll && (
          <CardContent>
            <RegisterTable lines={reg.register} money sale={reg.showMoney} />
          </CardContent>
        )}
      </Card>
    </>
  );
};

export default DrivewaySection;
