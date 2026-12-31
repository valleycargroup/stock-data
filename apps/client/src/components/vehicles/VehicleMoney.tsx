import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { vehicleExtrasApi, type CarMoney, type CommLine } from "@/lib/vehicleExtrasApi";
import { HelpTerm } from "@/components/HelpTerm";

// Darren's Vehicle card, the parts that need the whole car: "What the company made" (gross → seller flat → split →
// buyer's half → Buy Center commission → what the company keeps) and the bands he drew only when the car has that
// story — the lead (Buy Center cars), retail, buyback, kicked. Full admin only: it shows every person's commission.

const money = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const paid = (l: CommLine | null) => (l ? (l.paidAt ? `paid ${l.paidAt}` : "not run") : "");

function Row({ label, amount, sub, total, strong }: { label: string; amount: number | null; sub?: string; total?: boolean; strong?: boolean }) {
  return (
    <TableRow className={total ? "border-t-2 border-border font-semibold" : ""}>
      <TableCell className={strong ? "font-semibold" : ""}>
        {label}
        {sub && <span className="ml-2 text-xs font-normal text-muted-foreground">{sub}</span>}
      </TableCell>
      <TableCell className={`text-right tabular-nums ${amount !== null && amount < 0 ? "text-destructive" : ""}`}>{money(amount)}</TableCell>
    </TableRow>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground"><HelpTerm text={label} /></span>
      <span className="text-sm font-medium">{children}</span>
    </div>
  );
}

function Band({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold text-muted-foreground">
          {title} <span className="ml-1 font-normal">· {sub}</span>
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

const None = ({ children }: { children: React.ReactNode }) => <span className="text-muted-foreground">{children}</span>;

const VehicleMoney = ({ id }: { id: string }) => {
  const [data, setData] = useState<CarMoney | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    vehicleExtrasApi.money(id).then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, [id]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return <Skeleton className="h-40 w-full" />;
  const w = data.waterfall;

  return (
    <div className="flex flex-col gap-6">
      {w && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">
              What the company made <span className="ml-1 font-normal">· {w.losing ? "a losing car — the buyer carries half the loss" : "gross, less the flat, then split with the buyer"}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Step</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <Row label="Sale price" amount={w.sale} />
                <Row label="less total cost" amount={-w.totalCost} sub={`purchase, pack, recon, transport${data.retail ? " (not retail recon)" : ""}${w.auctionFee ? `, auction fee ${money(w.auctionFee)}` : ""}`} />
                <Row label="less buy fee" amount={-w.buyFee} />
                <Row label="Gross on the car" amount={w.gross} total sub={w.sheetGross !== null && Math.abs(w.sheetGross - w.gross) >= 1 ? `the sheet's GROSS is ${money(w.sheetGross)}` : undefined} />
                <Row label="less seller flat" amount={-(w.seller?.amount || 0)} sub={[w.seller?.name || w.sellerRep || "nobody", paid(w.seller)].filter(Boolean).join(" · ")} />
                <Row label="to split" amount={w.afterFlat} total />
                <Row label="less the buyer's half" amount={-(w.buyer?.amount || 0)} sub={[w.buyer?.name || w.buyerRep || "nobody", paid(w.buyer)].filter(Boolean).join(" · ")} />
                {w.bc.length > 0 && <Row label="less Buy Center commission" amount={-w.bcTotal} sub={`${w.bc.length} line${w.bc.length === 1 ? "" : "s"}`} />}
                <Row label="The company keeps" amount={w.companyKeeps} total strong sub={w.sale ? `${Math.round((w.companyKeeps / w.sale) * 100)}% of the sale` : undefined} />
              </TableBody>
            </Table>
            {w.flatRule && Math.abs((w.seller?.amount || 0) - w.flatRule.amount) > 0.02 && (
              <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                Seller flat is {money(w.seller?.amount || 0)}; the rule gives {money(w.flatRule.amount)} ({w.flatRule.why}).
              </p>
            )}
            {w.buyer && w.buyerRule !== null && Math.abs(w.buyerRule - w.buyer.amount) >= 1 && (
              <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                Buyer commission is {money(w.buyer.amount)}; the rule gives {money(w.buyerRule)} (half of gross less the flat).
              </p>
            )}
            {w.bc.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-semibold text-muted-foreground">Buy Center commission on this car</div>
                <ul className="text-sm">
                  {w.bc.map((l, i) => (
                    <li key={i} className="flex justify-between gap-4 border-b border-border py-1 last:border-0">
                      <span>{l.name}</span>
                      <span className="tabular-nums">
                        {money(l.amount)} <span className="ml-2 text-xs text-muted-foreground">{paid(l)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-muted-foreground">Buy Center commission isn't in the sheet's NET column, so the company keeps less than NET by these lines.</p>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Gross here is the book's own (sale − total cost − buy fee). Buyer's half by the rule: half of (gross − seller flat), worked from the sheet's GROSS where there is one.
            </p>
          </CardContent>
        </Card>
      )}

      {data.lead && (
        <Band title="The lead" sub="how this customer found us — Buy Center only">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Field label="Came from">
              {data.lead.kind === "fleet" ? (
                <span className="text-emerald-700 dark:text-emerald-400">{data.lead.cameFrom} <span className="text-xs font-normal text-muted-foreground">fleet account — no advert, no lead</span></span>
              ) : data.lead.kind === "lead" ? (
                <span>
                  {data.lead.cameFrom} <span className="text-xs font-normal text-muted-foreground">{data.lead.from === "sheet" ? "LEAD_SOURCE sheet" : "from the CRM"}</span>
                </span>
              ) : (
                <span className="text-destructive">not recorded</span>
              )}
            </Field>
            <Field label="Booker">{data.lead.booker || <None>{data.lead.kind === "lead" ? "not recorded" : "no CRM lead"}</None>}</Field>
            <Field label="CRM buyer">{data.lead.crmBuyer || <None>—</None>}</Field>
            <Field label="CRM purchase date">{data.lead.crmPurchaseDate || <None>—</None>}</Field>
          </div>
        </Band>
      )}

      {data.retail && (
        <Band title="Retail" sub="the deal after it left wholesale">
          <p className="mb-2 text-sm">
            Retail recon <b className="tabular-nums">{money(data.retail.retailRecon)}</b>
          </p>
          <Table>
            <TableBody>
              {data.retail.lines.map((l, i) => (
                <TableRow key={i}>
                  <TableCell>{l.line_date ? String(l.line_date).slice(0, 10) : "—"}</TableCell>
                  <TableCell>{l.description || "—"}</TableCell>
                  <TableCell>{l.vendor || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(l.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="mt-2 text-xs text-muted-foreground">Retail recon is not in the car's total cost or gross above: it comes off the retail gross (retail total less retail recon), so it is counted once. The sheet's RETAIL TOTAL, RETAIL GROSS, DOC, RECON FEE and TOTAL GROSS are read by the STOCK_DATA upload and counted on the Dashboard ("Retail: the second leg").</p>
        </Band>
      )}

      {data.buyback && (
        <Band title="Buyback" sub="the car came back to us — and so does the commission">
          {data.buyback.role === "buyback" ? (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
              <Field label="The line this undid">
                {data.buyback.other ? (
                  <Link className="text-primary hover:underline" to={`/vehicles/${data.buyback.other.id}`}>
                    {data.buyback.other.stock || data.buyback.other.vin}
                  </Link>
                ) : (
                  <None>no matching line</None>
                )}
              </Field>
              <Field label="Sold to originally">{data.buyback.originalSoldTo || <None>—</None>}</Field>
              <Field label="Seller on that line">{data.buyback.originalSeller || <None>nobody</None>}</Field>
              <Field label="Seller flat paid">{data.buyback.flatPaid ? `${money(data.buyback.flatPaid.amount)} on ${data.buyback.flatPaid.paidAt}` : <None>never run</None>}</Field>
              <Field label="Charged back">{data.buyback.chargeBack}</Field>
              <Field label="Buyer commission on the original">
                {data.buyback.originalBuyerComm ? (
                  <>
                    {money(data.buyback.originalBuyerComm)} <None>— not charged back, no rule set</None>
                  </>
                ) : (
                  <None>—</None>
                )}
              </Field>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              <Field label="Bought back as">
                <Link className="text-primary hover:underline" to={`/vehicles/${data.buyback.other.id}`}>
                  {data.buyback.other.stock || data.buyback.other.vin}
                </Link>
              </Field>
              <Field label="Sold on after the buyback to">{data.buyback.boughtBackSoldTo || <None>not sold yet</None>}</Field>
            </div>
          )}
        </Band>
      )}

      {data.kicked && (
        <Band title="Kicked" sub="the deal came apart — what it cost">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Field label="Date kicked">{data.kicked.kickedAt ? <span className="font-semibold text-destructive">{data.kicked.kickedAt}</span> : <None>not on the sheet</None>}</Field>
            <Field label="Kicked by">{data.kicked.kickedBy || <None>—</None>}</Field>
            <Field label="Date on ground">{data.kicked.onGround || <None>—</None>}</Field>
            <Field label="Return transport">{data.kicked.returnTransport ? <span className="text-destructive">{money(data.kicked.returnTransport)}</span> : <None>nothing billed</None>}</Field>
          </div>
          {data.kicked.overstock && <p className="mt-2 text-xs text-muted-foreground">Ended at Overstock: pulled for retail, so not counted as a kick.</p>}
          {data.kicked.lines.length > 0 && (
            <Table className="mt-3">
              <TableBody>
                {data.kicked.lines.map((l, i) => (
                  <TableRow key={i}>
                    <TableCell>{l.line_date ? String(l.line_date).slice(0, 10) : "—"}</TableCell>
                    <TableCell>{l.description || "—"}</TableCell>
                    <TableCell>{l.vendor || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(l.amount)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {data.kicked.fleetCommand.length > 0 && (
            <div className="mt-3 text-sm">
              <div className="mb-1 text-xs font-semibold text-muted-foreground">Fleet Command</div>
              {data.kicked.fleetCommand.map((k, i) => (
                <div key={i}>
                  {k.type === "buyback" ? `Bought back ${k.kickedDate || "—"} from` : `Kicked ${k.kickedDate || "—"} by`} {k.dealer || "—"}
                  {k.reason ? ` — ${k.reason}` : ""}
                  {k.backOnGroundDate ? ` · back on the ground ${k.backOnGroundDate}` : ""}
                </div>
              ))}
            </div>
          )}
        </Band>
      )}
    </div>
  );
};

export default VehicleMoney;
