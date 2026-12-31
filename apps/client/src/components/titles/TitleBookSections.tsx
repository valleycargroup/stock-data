import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { money, type StageRow, type TitleBook, type TitleCar } from "@/lib/titleBookApi";
import { cn } from "@/lib/utils";
import { statusLabel } from "./TitleCarsDialog";
import { Tile } from "./TitleParts";

// Darren's 17 Sept Titles folds (source/part4i_titles.js): inbound by stage and holder, in the post, paid for
// with no title in house, and the certificates of title held.

const Title = ({ children }: { children: React.ReactNode }) => <CardTitle className="text-sm font-semibold text-muted-foreground">{children}</CardTitle>;

function CarLink({ c }: { c: TitleCar }) {
  return (
    <Link to={`/titles/${c.id}`} className="hover:underline">
      {c.stock_number || c.vin}
    </Link>
  );
}

function StageTable({ rows, first, staleDays, open, showMoney }: { rows: StageRow[]; first: string; staleDays: number; open: (t: string, ids: string[]) => void; showMoney: boolean }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{first}</TableHead>
          <TableHead className="text-right">Titles</TableHead>
          <TableHead className="text-right">On owed cars</TableHead>
          {showMoney && <TableHead className="text-right">Money waiting</TableHead>}
          <TableHead className="text-right">Over {staleDays}d</TableHead>
          <TableHead className="text-right">Oldest</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key} className="cursor-pointer" onClick={() => open(`Title inbound: ${r.key}`, r.ids)}>
            <TableCell>
              <div className="font-medium text-primary">{r.key}</div>
              <div className="text-xs text-muted-foreground">{r.why}</div>
            </TableCell>
            <TableCell className="text-right tabular-nums">{r.titles}</TableCell>
            <TableCell className={cn("text-right tabular-nums", r.onOwed > 0 && "text-destructive")}>{r.onOwed || "—"}</TableCell>
            {showMoney && <TableCell className={cn("text-right tabular-nums", (r.moneyWaiting ?? 0) > 0 && "text-destructive")}>{money(r.moneyWaiting)}</TableCell>}
            <TableCell className={cn("text-right tabular-nums", r.stale > 0 && "text-destructive")}>{r.stale || "—"}</TableCell>
            <TableCell className="text-right tabular-nums">{r.oldest}d</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

const TitleBookSections = ({ book, open }: { book: TitleBook; open: (title: string, ids: string[]) => void }) => {
  const stale = book.staleDays;
  const postOwed = book.inPost.filter((c) => c.status === "owed");
  const presOwed = book.atAuction.filter((c) => c.status === "owed");
  const cert = book.certificates;
  const m = book.showMoney; // false: title staff without "See a car's money": every money column is left out
  return (
    <>
      <Card>
        <CardHeader>
          <Title>
            Inbound · {book.tiles.inbound.cars} titles on their way · {book.inboundStages.reduce((s, r) => s + r.onOwed, 0)} on cars we are owed for
          </Title>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {!book.feedsLoaded.shipped && !book.feedsLoaded.present ? (
            <p className="text-sm text-muted-foreground">No title notices loaded. Import TITLE_PRESENT and TITLES_SHIPPED and this fills in.</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                <b>Two stages, two phone calls.</b> At the auction means they have our paper and have not posted it: that call goes to the auction. In the post means it is moving with a tracking number: that call goes to the
                carrier. A car appears once, at the furthest stage it has reached. Days are counted to the book's date ({book.today}), the newest date in the book.
              </p>
              <StageTable rows={book.inboundStages} first="Stage" staleDays={stale} open={open} showMoney={m} />
              <h3 className="text-sm font-semibold">By holder</h3>
              <StageTable rows={book.inboundHolders} first="Who has it" staleDays={stale} open={open} showMoney={m} />
              {book.atAuction.length > 0 && (
                <>
                  <h3 className="text-sm font-semibold">Sitting at the auction</h3>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Stock #</TableHead>
                          <TableHead>Since</TableHead>
                          <TableHead className="text-right">Days</TableHead>
                          <TableHead>Who has it</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Sold to</TableHead>
                          {m && <TableHead className="text-right">Owed</TableHead>}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {book.atAuction.map((c) => {
                          const old = (c.stage_days || 0) > stale;
                          return (
                            <TableRow key={c.id} className={old ? "bg-red-50 dark:bg-red-950/30" : ""}>
                              <TableCell className="font-medium">
                                <CarLink c={c} />
                              </TableCell>
                              <TableCell className="whitespace-nowrap">{c.present_at}</TableCell>
                              <TableCell className={cn("text-right tabular-nums", old && "text-destructive")}>{c.stage_days}</TableCell>
                              <TableCell>
                                {c.present_source || "—"}
                                {c.present_held_at && <span className="ml-1 text-xs text-muted-foreground">{c.present_held_at}</span>}
                              </TableCell>
                              <TableCell className={c.status === "owed" ? "text-destructive" : ""}>{statusLabel(c)}</TableCell>
                              <TableCell>{c.sold_to || "—"}</TableCell>
                              {m && <TableCell className="text-right tabular-nums">{c.status === "owed" ? money(c.at_stake) : "—"}</TableCell>}
                            </TableRow>
                          );
                        })}
                        <TableRow className="font-semibold">
                          <TableCell colSpan={4}>
                            Total: {book.atAuction.length} at the auction{presOwed.length ? `, ${presOwed.length} on cars a dealer owes us for` : ", none on an owed car"}
                          </TableCell>
                          <TableCell colSpan={2} />
                          {m && <TableCell className="text-right tabular-nums">{money(presOwed.some((c) => c.at_stake === null) ? null : presOwed.reduce((s, c) => s + (c.at_stake ?? 0), 0))}</TableCell>}
                        </TableRow>
                      </TableBody>
                    </Table>
                  </div>
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <Title>
            In the post · {book.inPost.length} shipped, not marked in{book.inPost.filter((c) => (c.stage_days || 0) > stale).length ? ` · ${book.inPost.filter((c) => (c.stage_days || 0) > stale).length} over ${stale} days` : ""}
          </Title>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {!book.feedsLoaded.shipped ? (
            <p className="text-sm text-muted-foreground">No title-shipped notices loaded. Import TITLES_SHIPPED and this fills in.</p>
          ) : book.inPost.length === 0 ? (
            <p className="text-sm text-muted-foreground">Every shipped title has been marked received. Nothing outstanding.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Stock #</TableHead>
                    <TableHead>Shipped</TableHead>
                    <TableHead className="text-right">Days</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead>Addressed to</TableHead>
                    <TableHead>Tracking</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Sold to</TableHead>
                    {m && <TableHead className="text-right">Owed</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {book.inPost.map((c) => {
                    const old = (c.stage_days || 0) > stale;
                    return (
                      <TableRow key={c.id} className={old ? "bg-red-50 dark:bg-red-950/30" : ""}>
                        <TableCell className="font-medium">
                          <CarLink c={c} />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{c.shipped_at}</TableCell>
                        <TableCell className={cn("text-right tabular-nums", old && "text-destructive")}>{c.stage_days}</TableCell>
                        <TableCell>{c.ship_source || "—"}</TableCell>
                        <TableCell>{c.ship_to || "—"}</TableCell>
                        <TableCell className="font-mono text-xs">{c.ship_tracking || "—"}</TableCell>
                        <TableCell className={c.status === "owed" ? "text-destructive" : ""}>{statusLabel(c)}</TableCell>
                        <TableCell>{c.sold_to || "—"}</TableCell>
                        {m && <TableCell className="text-right tabular-nums">{c.status === "owed" ? money(c.at_stake) : "—"}</TableCell>}
                      </TableRow>
                    );
                  })}
                  <TableRow className="font-semibold">
                    <TableCell colSpan={6}>
                      Total: {book.inPost.length} in the post{postOwed.length ? `, ${postOwed.length} on cars a dealer owes us for` : ", none on an owed car"}
                    </TableCell>
                    <TableCell colSpan={2} />
                    {m && <TableCell className="text-right tabular-nums">{money(postOwed.some((c) => c.at_stake === null) ? null : postOwed.reduce((s, c) => s + (c.at_stake ?? 0), 0))}</TableCell>}
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          )}
          {book.feedsLoaded.shipped > 0 && (
            <p className="text-xs text-muted-foreground">
              Red rows have been in the post more than {stale} days: lost, sent to the wrong desk, or arrived and not marked. The tracking number is the auction's, so it can be looked up directly.
              {book.feedsLoaded.shipDetails < book.feedsLoaded.shipped ? ` From, addressed to and tracking are kept from the TITLES_SHIPPED import on; ${book.feedsLoaded.shipped - book.feedsLoaded.shipDetails} shipped dates came in before that and show a dash until the file is imported again.` : ""}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <Title>
            Paid for, no title in house · {book.tiles.paidNoTitle.cars} cars{book.showMoney && <> · {money(book.tiles.soldOwed.owed)} owed, {money(book.tiles.unsold.atCost)} unsold</>}
          </Title>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-xs text-muted-foreground">
            <b>Money already out of the door.</b> Every car here has been paid for (a paid-for date, or a CFAS payment date) and has no title in house. Sold and owed is the worst of it: a dealer is holding our money waiting on
            paper. Unsold is not much better: the car cannot be moved without it.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead />
                <TableHead className="text-right">Cars</TableHead>
                {m && <TableHead className="text-right">Money</TableHead>}
                <TableHead className="text-right">Paid over 30d ago</TableHead>
                <TableHead className="text-right">Oldest</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {book.exposure.map((r) => (
                <TableRow key={r.key} className="cursor-pointer" onClick={() => open(`${r.key}: no title in house`, r.ids)}>
                  <TableCell>
                    <div className="font-medium text-primary">{r.key}</div>
                    <div className="text-xs text-muted-foreground">{r.why}</div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.cars}</TableCell>
                  {m && <TableCell className={cn("text-right tabular-nums", r.key !== "Sold and settled" && "text-destructive")}>{money(r.money)}</TableCell>}
                  <TableCell className={cn("text-right tabular-nums", r.over30 > 0 && "text-destructive")}>{r.over30 || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.oldest}d</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <h3 className="text-sm font-semibold">Longest since we paid</h3>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Stock #</TableHead>
                  <TableHead>We paid</TableHead>
                  <TableHead className="text-right">Days</TableHead>
                  <TableHead>Bought from</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Sold to</TableHead>
                  {m && <TableHead className="text-right">At stake</TableHead>}
                  <TableHead>Title</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {book.longestSincePaid.map((c) => {
                  const age = c.days_since_paid || 0;
                  return (
                    <TableRow key={c.id} className={age > 60 ? "bg-red-50 dark:bg-red-950/30" : ""}>
                      <TableCell className="font-medium">
                        <CarLink c={c} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {c.paid_on}
                        {c.paid_by_cfas && <div className="text-[10px] text-muted-foreground">CFAS</div>}
                      </TableCell>
                      <TableCell className={cn("text-right tabular-nums", age > 30 && "text-destructive")}>{age}</TableCell>
                      <TableCell>{c.bought_from || "—"}</TableCell>
                      <TableCell className={c.status === "owed" ? "text-destructive" : ""}>{statusLabel(c)}</TableCell>
                      <TableCell>{c.sold_to || "—"}</TableCell>
                      {m && <TableCell className="text-right tabular-nums">{money(c.at_stake)}</TableCell>}
                      <TableCell className="whitespace-nowrap">{c.stage === "in the post" ? `in the post ${c.shipped_at}` : c.stage === "at the auction" ? `at the auction ${c.present_at}` : <span className="text-destructive">no notice</span>}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">
            The {book.longestSincePaid.length} longest of {book.tiles.paidNoTitle.cars}, by how long our money has been out. <b>No notice</b> means nothing has told us the title is even moving: those are the ones to ring about.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <Title>
            Certificates of title held · {cert.onFile} on file · {cert.confirm} confirm the book{cert.sheetSaysNo ? ` · ${cert.sheetSaysNo} the book has not marked` : ""}
          </Title>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-xs text-muted-foreground">
            <b>Paper in hand, and the number to find it by.</b> A car with a title number (from TITLES_IN_HOUSE or typed on its title page) counts as held here, because somebody has the certificate. Without the number nobody can look a
            title up at the MVD.
          </p>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Tile label="On file" value={cert.onFile.toLocaleString()} sub="cars with a title number" onClick={() => open("Certificates of title held", cert.ids.onFile)} />
            <Tile label="Confirm the book" value={cert.confirm.toLocaleString()} sub={cert.onFile ? `${Math.round((cert.confirm / cert.onFile) * 100)}% of them` : undefined} onClick={() => open("Certificate agrees with the title status", cert.ids.confirm)} />
            <Tile label="Book says no, we hold the paper" value={cert.sheetSaysNo.toLocaleString()} sub={cert.sheetSaysNo ? "set the status to In House" : "none"} negative={cert.sheetSaysNo > 0} onClick={cert.sheetSaysNo ? () => open("Certificate held, status not In House or Clear", cert.ids.sheetSaysNo) : undefined} />
            <Tile label="Title numbers to query" value={cert.toQuery.toLocaleString()} sub="malformed or repeated" negative={cert.toQuery > 0} />
          </div>
          {cert.sheetSaysNoList.length > 0 && (
            <>
              <h3 className="text-sm font-semibold">The book says no title, the certificate says otherwise</h3>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Stock #</TableHead>
                      <TableHead>Title #</TableHead>
                      <TableHead>State</TableHead>
                      <TableHead>Title status</TableHead>
                      <TableHead>Status</TableHead>
                      {m && <TableHead className="text-right">At stake</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {cert.sheetSaysNoList.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="font-medium">
                          <CarLink c={c} />
                        </TableCell>
                        <TableCell className="font-mono text-xs">{c.title_number}</TableCell>
                        <TableCell>{c.title_state || "—"}</TableCell>
                        <TableCell>{c.title_status || "blank"}</TableCell>
                        <TableCell className={c.status === "owed" ? "text-destructive" : ""}>{statusLabel(c)}</TableCell>
                        {m && <TableCell className="text-right tabular-nums">{money(c.at_stake)}</TableCell>}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">Counted as held, because we are holding the paper. Set the title status to In House on the car's title page and the two records agree again.</p>
            </>
          )}
          {cert.toQueryList.length > 0 && (
            <>
              <h3 className="text-sm font-semibold">Title numbers that will not look up</h3>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Title #</TableHead>
                    <TableHead>Problem</TableHead>
                    <TableHead>Stock #</TableHead>
                    <TableHead>VIN</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cert.toQueryList.map((q) => (
                    <TableRow key={q.id}>
                      <TableCell className="font-mono text-xs">{q.title_number}</TableCell>
                      <TableCell className="text-destructive">{q.problem}</TableCell>
                      <TableCell>
                        <Link to={`/titles/${q.id}`} className="hover:underline">
                          {q.stock_number || "—"}
                        </Link>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{q.vin}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="text-xs text-muted-foreground">
                Arizona writes a title number as <b>A</b> followed by nine digits; anything shorter, longer or with a stray full stop was mistyped and will not find the record (only AZ, or no state, is tested). A number on two cars is
                worse: one of them is wrong and nothing in the data says which.
              </p>
            </>
          )}
          {cert.owners.length > 1 && (
            <>
              <h3 className="text-sm font-semibold">Registered owner on the certificate</h3>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Owner</TableHead>
                    <TableHead className="text-right">Titles</TableHead>
                    <TableHead className="text-right">Unsold</TableHead>
                    <TableHead className="text-right">Still owed</TableHead>
                    {m && <TableHead className="text-right">Value</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cert.owners.map((o) => (
                    <TableRow key={o.owner} className="cursor-pointer" onClick={() => open(`Titled to ${o.owner}`, o.ids)}>
                      <TableCell className="font-medium text-primary">{o.owner}</TableCell>
                      <TableCell className="text-right tabular-nums">{o.titles}</TableCell>
                      <TableCell className="text-right tabular-nums">{o.unsold || "—"}</TableCell>
                      <TableCell className={cn("text-right tabular-nums", o.owed > 0 && "text-destructive")}>{o.owed || "—"}</TableCell>
                      {m && <TableCell className="text-right tabular-nums">{money(o.value)}</TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="text-xs text-muted-foreground">The paper names the owning company, and it is not the same company on every car. The book has no owner column; this comes from the TITLES_IN_HOUSE file.</p>
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
};

export default TitleBookSections;
