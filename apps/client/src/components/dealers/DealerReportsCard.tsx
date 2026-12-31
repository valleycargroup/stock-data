import { useEffect, useState } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { HelpTerm } from "@/components/HelpTerm";
import { useToast } from "@/hooks/use-toast";
import { copyText, dealerBookApi, errorText, type DealerReports, type ReportDealer } from "@/lib/dealerBookApi";

// Dealer reports on the Match dealer names page (server: dealerReports in lib/dealerBook.ts):
//   - Possible duplicate dealers on the Auction (Michael, 2026-11-10: "check if one has sales or not").
//     Stock Data only reads dealers; the clean-up happens on the Auction.
//   - Dealers with no billing email (Michael: "leave it blank so we can run a report"): statements never
//     fall back to the general email; it is shown here for information only.

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { timeZone: "UTC" }) : "—");
const place = (d: { city: string | null; state: string | null }) => [d.city, d.state].filter(Boolean).join(", ");

function csv(rows: (string | number | null)[][]): string {
  return rows
    .map((r) =>
      r
        .map((v) => {
          const s = v === null || v === undefined ? "" : String(v);
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(","),
    )
    .join("\n");
}

type Tab = "duplicates" | "billing";

export default function DealerReportsCard({ refreshKey }: { refreshKey: number }) {
  const { toast } = useToast();
  const [data, setData] = useState<DealerReports | null>(null);
  const [tab, setTab] = useState<Tab>("duplicates");
  const [billingAll, setBillingAll] = useState(false);

  useEffect(() => {
    dealerBookApi
      .reports()
      .then(setData)
      .catch((error) => toast({ variant: "destructive", title: "Failed to load the dealer reports", description: errorText(error) }));
  }, [refreshKey, toast]);

  async function copy(text: string, what: string) {
    const ok = await copyText(text);
    toast(ok ? { title: `${what} copied`, description: "Paste it into a spreadsheet or an email." } : { variant: "destructive", title: "Could not copy" });
  }

  if (!data) {
    return <Skeleton className="h-40 w-full" />;
  }

  const billing = billingAll ? data.noBillingEmail.all : data.noBillingEmail.owing;
  const owingTotal = data.noBillingEmail.owing.reduce((s, d) => s + d.book.owedAmt, 0);

  const copyDuplicates = () =>
    copy(
      csv([
        ["Group", "Dealer", "Auction id", "City", "State", "Auction purchases", "All purchase orders", "Last purchase", "Cars in the book", "Owed", "Needs a check"],
        ...data.duplicates.flatMap((g, i) =>
          g.members.map((m) => [
            i + 1,
            m.name,
            m.auctionId,
            m.city,
            m.state,
            m.auction?.purchases ?? null,
            m.auction?.purchasesAll ?? null,
            m.auction?.lastPurchaseAt ? m.auction.lastPurchaseAt.slice(0, 10) : null,
            m.book.cars,
            m.book.owedAmt,
            g.needsCheck.map((n) => `${n.alias} linked to ${n.dealerName} (${n.cars} cars)`).join("; ") || null,
          ]),
        ),
      ]),
      "Duplicates report",
    );

  const copyBilling = () =>
    copy(
      csv([
        ["Dealer", "Auction id", "City", "State", "Cars owed", "Owed", "Cars in the book", "General email (not used for statements)", "On the Auction"],
        ...billing.map((d) => [
          d.name,
          d.auctionId,
          d.city,
          d.state,
          d.book.owedN,
          d.book.owedAmt,
          d.book.cars,
          d.email,
          d.source === "local" ? "local dealer" : d.active ? "yes" : "no longer",
        ]),
      ]),
      "Billing email report",
    );

  const dealerCell = (m: ReportDealer) => (
    <TableCell className="font-medium">
      {m.auctionUrl ? (
        <a href={m.auctionUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
          {m.name}
        </a>
      ) : (
        m.name
      )}
      {m.auctionId && <div className="font-mono text-[10px] font-normal text-muted-foreground">{m.auctionId}</div>}
    </TableCell>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-sm font-semibold text-muted-foreground">Dealer reports</CardTitle>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={tab === "duplicates" ? "default" : "outline"} onClick={() => setTab("duplicates")}>
            Possible duplicate dealers ({data.duplicates.length})
          </Button>
          <Button size="sm" variant={tab === "billing" ? "default" : "outline"} onClick={() => setTab("billing")}>
            No billing email ({data.noBillingEmail.owing.length} owing)
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {tab === "duplicates" ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">Clean these up on the Auction; Stock Data only reads them.</span> Auction
                dealers whose names are the same, or {Math.round(data.duplicateScore * 100)}% alike or more once the store's own city and
                anything in brackets are left out. Two dealers in different cities are never paired. Groups where more than one dealer has
                sales come first. A dealer's name opens it on the Auction.
              </p>
              <Button size="sm" variant="outline" onClick={copyDuplicates} disabled={!data.duplicates.length}>
                Copy as CSV
              </Button>
            </div>
            {data.duplicates.length === 0 && <p className="text-sm text-muted-foreground">No look-alike dealers on the Auction.</p>}
            {data.duplicates.map((g, i) => (
              <div key={g.members.map((m) => m.dealerId).join("-")} className="rounded-md border p-2">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold">Group {i + 1}</span>
                  <span className="text-muted-foreground">{g.sameName ? "exactly the same name" : `${Math.round(g.score * 100)}% alike`}</span>
                  {g.withSales > 1 && <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">sales on {g.withSales} of them</span>}
                </div>
                {g.needsCheck.map((n) => (
                  <div key={n.alias} className="mb-1 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    <HelpTerm text="Needs a check" />: two Auction dealers share this name. {n.alias} was already linked to {n.dealerName} ({n.cars}{" "}
                    cars); the link was kept. Check those cars are under the right dealer on Match dealer names.
                  </div>
                ))}
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Dealer on the Auction</TableHead>
                      <TableHead>City</TableHead>
                      <TableHead className="text-right">
                        <HelpTerm text="Auction purchases" />
                      </TableHead>
                      <TableHead>Last purchase</TableHead>
                      <TableHead className="text-right">
                        <HelpTerm text="In the book" />
                      </TableHead>
                      <TableHead className="text-right">Owed</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {g.members.map((m) => (
                      <TableRow key={m.dealerId}>
                        {dealerCell(m)}
                        <TableCell className="text-xs">{place(m) || "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {m.auction ? m.auction.purchases.toLocaleString() : "—"}
                          {m.auction && m.auction.purchasesAll !== m.auction.purchases && (
                            <span className="text-xs text-muted-foreground"> of {m.auction.purchasesAll}</span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">{day(m.auction?.lastPurchaseAt ?? null)}</TableCell>
                        <TableCell className="text-right tabular-nums">{m.book.cars ? m.book.cars.toLocaleString() : "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{m.book.owedN ? `${money(m.book.owedAmt)} on ${m.book.owedN}` : "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ))}
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Dealers with no billing (payment department) email on the Auction. Their statements leave the To: line blank; the
                dealership's general email is shown here for information only and is never used for a statement. Add the billing email
                on the Auction.{" "}
                <span className="font-semibold text-foreground">
                  {data.noBillingEmail.owing.length} dealers owing {money(owingTotal)} have none.
                </span>
                {data.noBillingEmail.unlinkedOwing.cars > 0 &&
                  ` Another ${data.noBillingEmail.unlinkedOwing.cars} owed cars (${money(data.noBillingEmail.unlinkedOwing.amount)}) are under ${data.noBillingEmail.unlinkedOwing.names} sheet names not linked to a dealer yet, so no email can be known for them.`}
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant={billingAll ? "outline" : "default"} onClick={() => setBillingAll(false)}>
                  Owing us ({data.noBillingEmail.owing.length})
                </Button>
                <Button size="sm" variant={billingAll ? "default" : "outline"} onClick={() => setBillingAll(true)}>
                  All dealers ({data.noBillingEmail.all.length.toLocaleString()})
                </Button>
                <Button size="sm" variant="outline" onClick={copyBilling} disabled={!billing.length}>
                  Copy as CSV
                </Button>
              </div>
            </div>
            <Paged rows={billing} size={50} resetKey={null}>
              {(page) => (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Dealer</TableHead>
                      <TableHead>City</TableHead>
                      <TableHead className="text-right">Owed</TableHead>
                      <TableHead className="text-right">
                        <HelpTerm text="In the book" />
                      </TableHead>
                      <TableHead>
                        <HelpTerm text="General email" />
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {billing.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-muted-foreground">
                          Every dealer here has a billing email.
                        </TableCell>
                      </TableRow>
                    )}
                    {page.map((d) => (
                      <TableRow key={d.dealerId}>
                        <TableCell className="font-medium">
                          <Link to={`/dealers/${encodeURIComponent(`dealer:${d.dealerId}`)}`} className="text-primary hover:underline">
                            {d.name}
                          </Link>
                          {d.source === "local" && <span className="text-xs text-muted-foreground"> · local dealer</span>}
                          {d.source === "auction" && !d.active && <span className="text-xs text-muted-foreground"> · no longer on the Auction</span>}
                        </TableCell>
                        <TableCell className="text-xs">{place(d) || "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{d.book.owedN ? `${money(d.book.owedAmt)} on ${d.book.owedN}` : "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{d.book.cars ? d.book.cars.toLocaleString() : "—"}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{d.email || "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Paged>
          </>
        )}
      </CardContent>
    </Card>
  );
}
