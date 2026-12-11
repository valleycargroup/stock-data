import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import StatTile from "@/components/dashboard/StatTile";
import { HelpTerm } from "@/components/HelpTerm";
import {
  copyText,
  dealerBookApi,
  STATEMENT_RULES,
  statementSet,
  statementText,
  type DealerCar,
  type DealerPosition,
  type StatementRule,
} from "@/lib/dealerBookApi";

const money = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `$${Math.round(n).toLocaleString()}`);

type View = "owed" | "over30" | "exposed" | "all";
const VIEW_TITLES: Record<View, string> = {
  owed: "Owed",
  over30: "Owed more than 30 days",
  exposed: "Car and title gone, still not paid",
  all: "Every vehicle sold to this dealer",
};

// "In the book": every car linked to the dealer, the same count Match dealer names shows. When some have no sale date
// yet, the line says how many are sold and names the others, so it is plain why "Every vehicle sold" lists fewer.
function inBookLine(pos: DealerPosition): string {
  const n = pos.linkedCars ?? pos.all.length;
  const missing = pos.noSaleDate ?? [];
  const cars = `${n.toLocaleString()} car${n === 1 ? "" : "s"}`;
  const split = missing.length
    ? ` (${pos.all.length.toLocaleString()} sold; ${missing.length} with no sale date yet: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""})`
    : "";
  return `${cars}${split}${pos.owedN ? `, ${money(pos.owedAmt)} owed on ${pos.owedN}` : ""}`;
}

function InfoLine({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">
        <HelpTerm text={label} />
      </div>
      <div>{value || "—"}</div>
    </div>
  );
}

const DealerDetail = () => {
  const { dealer } = useParams<{ dealer: string }>();
  const { toast } = useToast();
  const [pos, setPos] = useState<DealerPosition | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [view, setView] = useState<View>("owed");
  const [email, setEmail] = useState<{ to: string | null; subject: string; body: string } | null>(null);

  useEffect(() => {
    if (!dealer) return;
    setIsLoading(true);
    setView("owed");
    setEmail(null);
    dealerBookApi
      .position(dealer)
      .then(setPos)
      .catch((error) => {
        setPos(null);
        toast({
          variant: "destructive",
          title: "Failed to load dealer",
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setIsLoading(false));
  }, [dealer, toast]);

  const shown: DealerCar[] = useMemo(() => {
    if (!pos) return [];
    if (view === "all") return pos.all;
    if (view === "over30") return pos.owed.filter((c) => (c.days ?? 0) > 30);
    if (view === "exposed") return pos.owed.filter((c) => c.exposed);
    return pos.owed;
  }, [pos, view]);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!pos) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-muted-foreground">No cars sold to this dealer.</p>
        <Link to="/dealers" className="text-sm text-primary hover:underline">
          Back to Dealers
        </Link>
      </div>
    );
  }

  async function copyStatement(rule: StatementRule) {
    if (!pos) return;
    const { text } = statementText(pos.dealer, pos.asOf, statementSet(pos.owed, rule.key), rule, { internal: true });
    const ok = await copyText(text);
    toast(
      ok
        ? { title: "Statement copied", description: `${rule.label}: paste it anywhere. It includes the chase notes.` }
        : { variant: "destructive", title: "Could not copy", description: "Your browser blocked the clipboard. Use Email text and copy from the box." },
    );
  }

  function showEmail(rule: StatementRule) {
    if (!pos) return;
    const set = statementSet(pos.owed, rule.key);
    const { text, total } = statementText(pos.dealer, pos.asOf, set, rule, { internal: false });
    setEmail({
      to: pos.dealerInfo?.billingEmail ?? null,
      subject: `Outstanding balance — ${pos.dealer} — $${total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${rule.label.toLowerCase()})`,
      body: text,
    });
  }

  const info = pos.dealerInfo;
  const owedTotal = shown.filter((c) => c.owed).reduce((s, c) => s + (c.sale_price || 0), 0);
  const goneRows = shown.filter((c) => c.owed && c.exposed);
  const oldestShown = shown.reduce((m, c) => Math.max(m, c.owed ? c.days ?? 0 : 0), 0);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link to="/dealers" className="text-sm text-primary hover:underline">
          ← Dealers
        </Link>
        <h1 className="text-2xl font-semibold">{pos.dealer}</h1>
        <p className="text-sm text-muted-foreground">
          {pos.bought.toLocaleString()} bought · GPU {money(pos.gpu)} · days owed counted to {pos.asOf}
        </p>
      </div>

      {info && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
            <CardTitle className="text-sm font-semibold text-muted-foreground">
              {info.source === "auction" ? "On the Auction" : "Local dealer"}
            </CardTitle>
            {info.source === "auction" && !info.active && (
              <span className="text-xs text-destructive">No longer in the Auction's list of dealerships</span>
            )}
          </CardHeader>
          <CardContent className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
            {info.source === "auction" ? (
              <>
                <InfoLine label="City" value={[info.city, info.state].filter(Boolean).join(", ")} />
                <InfoLine label="Phone" value={info.phone} />
                <InfoLine label="Billing contact" value={info.billingContact} />
                <InfoLine label="Billing email" value={info.billingEmail || "none on the Auction"} />
                <InfoLine
                  label="Auction purchases"
                  value={
                    info.auction
                      ? `${info.auction.purchases.toLocaleString()}${info.auction.purchasesAll !== info.auction.purchases ? ` (of ${info.auction.purchasesAll.toLocaleString()} purchase orders)` : ""}`
                      : "not sent by the Auction yet"
                  }
                />
                <InfoLine
                  label="Last purchase"
                  value={info.auction?.lastPurchaseAt ? new Date(info.auction.lastPurchaseAt).toLocaleDateString(undefined, { timeZone: "UTC" }) : info.auction ? "none" : null}
                />
                {info.auction && info.auction.vehiclesSold > 0 && <InfoLine label="Sold on the Auction" value={info.auction.vehiclesSold.toLocaleString()} />}
                <InfoLine
                  label="In the book"
                  value={inBookLine(pos)}
                />
              </>
            ) : (
              <p className="text-muted-foreground sm:col-span-2 lg:col-span-4">
                A sheet name kept as a dealer of our own; it is not on the Auction.
              </p>
            )}
            {pos.aka && pos.aka.length > 0 && (
              <div className="sm:col-span-2 lg:col-span-4">
                <span className="text-muted-foreground">
                  <HelpTerm text="Also known as" />:{" "}
                </span>
                {pos.aka.join(", ")}
              </div>
            )}
            {info.source === "auction" && (
              <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-4">
                Copied from the Auction{info.pulledAt ? ` (last pulled ${new Date(info.pulledAt).toLocaleString()})` : ""}. Change
                these details on the Auction; Stock Data does not edit them.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <StatTile label="Owes on" value={pos.owedN.toLocaleString()} sublabel={money(pos.owedAmt)} onClick={() => setView("owed")} />
        <StatTile
          label="Over 30 days"
          value={pos.o30N.toLocaleString()}
          sublabel={money(pos.o30Amt)}
          negative={pos.o30N > 0}
          onClick={() => setView("over30")}
        />
        <StatTile
          label="Car and title gone"
          value={pos.expN.toLocaleString()}
          sublabel={`${money(pos.expAmt)} · no leverage left`}
          negative={pos.expN > 0}
          onClick={() => setView("exposed")}
        />
        <StatTile label="Oldest" value={pos.owedN ? `${pos.oldest}d` : "—"} negative={pos.oldest > 30} />
        <StatTile label="All time" value={pos.bought.toLocaleString()} sublabel={`${money(pos.revenue)} revenue`} onClick={() => setView("all")} />
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm font-semibold text-muted-foreground">
            {VIEW_TITLES[view]} ({shown.length})
          </CardTitle>
          {view !== "owed" && (
            <Button variant="ghost" size="sm" onClick={() => setView("owed")}>
              Show everything owed
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing outstanding.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Stock #</TableHead>
                  <TableHead>VIN</TableHead>
                  <TableHead>Sold</TableHead>
                  <TableHead className="text-right">Days</TableHead>
                  <TableHead className="text-right">{view === "all" ? "Sale" : "Owed"}</TableHead>
                  <TableHead>Car delivered</TableHead>
                  <TableHead>Title</TableHead>
                  <TableHead>Title shipped</TableHead>
                  <TableHead>Market</TableHead>
                  {view === "all" && <TableHead>Paid</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((c) => {
                  const shade = c.owed && c.exposed ? "bg-destructive/5" : undefined;
                  return [
                    <TableRow key={c.id} className={shade}>
                      <TableCell className="font-mono text-xs">{c.stock_number || "—"}</TableCell>
                      <TableCell>
                        <Link to={`/vehicles/${c.id}`} className="hover:underline">
                          {c.vin}
                        </Link>
                      </TableCell>
                      <TableCell>{c.sale_date || "—"}</TableCell>
                      <TableCell className={`text-right tabular-nums ${(c.days ?? 0) > 30 ? "text-destructive" : ""}`}>
                        {c.owed ? c.days ?? "—" : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(c.sale_price)}</TableCell>
                      <TableCell className={c.delivered_at ? "text-destructive" : "text-muted-foreground"}>
                        {c.delivered_at || "not delivered"}
                      </TableCell>
                      <TableCell>{c.title_status || "—"}</TableCell>
                      <TableCell className={c.title_shipped_at ? "" : "text-muted-foreground"}>{c.title_shipped_at || "—"}</TableCell>
                      <TableCell>{c.location}</TableCell>
                      {view === "all" && <TableCell>{c.owed ? <span className="text-destructive">owed</span> : "paid"}</TableCell>}
                    </TableRow>,
                    c.chase_note && c.owed ? (
                      <TableRow key={`${c.id}-note`} className={shade}>
                        <TableCell />
                        <TableCell colSpan={view === "all" ? 9 : 8} className="pt-0 text-xs text-muted-foreground">
                          <span className="mr-2 rounded bg-amber-100 px-1.5 py-0.5 font-semibold uppercase text-amber-800">chase</span>
                          {c.chase_note}
                        </TableCell>
                      </TableRow>
                    ) : null,
                  ];
                })}
                {view !== "all" && (
                  <TableRow className="border-t-2 font-semibold">
                    <TableCell>Total</TableCell>
                    <TableCell>
                      {shown.length} vehicle{shown.length === 1 ? "" : "s"}
                    </TableCell>
                    <TableCell />
                    <TableCell className={`text-right tabular-nums ${oldestShown > 30 ? "text-destructive" : ""}`}>{oldestShown}d oldest</TableCell>
                    <TableCell className="text-right tabular-nums">{money(owedTotal)}</TableCell>
                    <TableCell colSpan={4} className="font-normal">
                      {goneRows.length ? (
                        <span className="text-destructive">
                          {goneRows.length} of them, {money(goneRows.reduce((s, c) => s + (c.sale_price || 0), 0))}, car and title both gone
                        </span>
                      ) : (
                        <span className="text-muted-foreground">still holding the car or the title on every one</span>
                      )}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            A delivered date in red means the car has already left us: leverage gone. Shaded rows are cars where the car and the
            title are both gone and the dealer still has not paid.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Send a statement</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            Pick the rule this dealer pays on. Every line, the count and the total come from the cars owed above. Copy includes
            Michelle's chase notes for our own use; Email text leaves them out. Nothing is sent from Stock Data.
          </p>
          {pos.owedN === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing outstanding.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>What to bill for</TableHead>
                  <TableHead className="text-right">Vehicles</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {STATEMENT_RULES.map((rule) => {
                  const set = statementSet(pos.owed, rule.key);
                  const amt = set.reduce((s, c) => s + (c.sale_price || 0), 0);
                  return (
                    <TableRow key={rule.key}>
                      <TableCell>
                        <div className="font-medium">{rule.label}</div>
                        <div className="text-xs text-muted-foreground">{rule.note}</div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{set.length}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{money(amt)}</TableCell>
                      <TableCell className="text-right">
                        {set.length ? (
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="outline" onClick={() => showEmail(rule)}>
                              Email text
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => copyStatement(rule)}>
                              Copy as text
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">nothing due on this rule</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
          {email && (
            <div className="flex flex-col gap-2 rounded-md border p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm">
                  {email.to ? (
                    <div>
                      <span className="text-muted-foreground">To: </span>
                      {email.to}
                    </div>
                  ) : (
                    <div className="text-amber-700 dark:text-amber-400">No billing email on the Auction</div>
                  )}
                  <span className="text-muted-foreground">Subject: </span>
                  {email.subject}
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const ok = await copyText(`${email.to ? `To: ${email.to}\n` : ""}Subject: ${email.subject}\n\n${email.body}`);
                      toast(ok ? { title: "Email text copied" } : { variant: "destructive", title: "Could not copy; select the text in the box" });
                    }}
                  >
                    Copy
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEmail(null)}>
                    Close
                  </Button>
                </div>
              </div>
              <Textarea readOnly value={email.body} rows={Math.min(20, email.body.split("\n").length + 1)} className="font-mono text-xs" />
              <p className="text-xs text-muted-foreground">Paste this into your own email to the dealer. Stock Data does not send it.</p>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            The billing rule tests the sheet's DATE TITLE SENT. The book doesn't hold that date yet, so "title sent" here is the same
            test as Fully exposed: a title shipped date or title status Clear. Check the title before billing on the strictest rule.
          </p>
        </CardContent>
      </Card>
    </div>
  );
};

export default DealerDetail;
