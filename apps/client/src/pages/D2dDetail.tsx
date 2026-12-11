import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { d2dBookApi, money, type D2dDealRecord } from "@/lib/d2dBookApi";
import D2dForm from "@/components/d2d/D2dForm";
import { D2dDealTag } from "@/components/d2d/D2dDealsDialog";
import { cn } from "@/lib/utils";
import { HelpTerm } from "@/components/HelpTerm";

// one line of the worked-out deal, with the typed value beside it when there is one and it differs
function Line({ label, value, typed, negative, strong }: { label: string; value: number; typed?: number | null; negative?: boolean; strong?: boolean }) {
  const differs = typed !== null && typed !== undefined && Math.abs(typed - value) > 0.01;
  return (
    <div className={cn("flex items-baseline justify-between gap-4 py-1 text-sm", strong && "font-semibold")}>
      <span><HelpTerm text={label} /></span>
      <span className={cn("tabular-nums", negative && "text-destructive")}>
        {money(value)}
        {differs && <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-400">typed {money(typed as number)}</span>}
      </span>
    </div>
  );
}

const D2dDetail = () => {
  const { id } = useParams<{ id: string }>();
  const { toast } = useToast();
  const [deal, setDeal] = useState<D2dDealRecord | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [version, setVersion] = useState(0); // bumped after a save, so the form starts again from the saved deal

  // after "Save changes": fetch the deal again in place (no page reload, so the "Deal updated" toast stays)
  const reload = async () => {
    if (!id) return;
    try {
      setDeal(await d2dBookApi.get(id));
      setVersion((v) => v + 1);
    } catch (error) {
      toast({ variant: "destructive", title: "Failed to load deal", description: error instanceof Error ? error.message : undefined });
    }
  };

  useEffect(() => {
    if (!id) return;
    setIsLoading(true);
    d2dBookApi
      .get(id)
      .then(setDeal)
      .catch((error) => {
        toast({ variant: "destructive", title: "Failed to load deal", description: error instanceof Error ? error.message : undefined });
      })
      .finally(() => setIsLoading(false));
  }, [id, toast]);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full max-w-2xl" />
      </div>
    );
  }

  if (!deal) {
    return <p className="text-muted-foreground">Deal not found.</p>;
  }

  const w = deal.worked;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">
          {deal.vin}
          {w && <D2dDealTag d={w} />}
        </h1>
        <p className="text-sm text-muted-foreground">
          Stock #{deal.stock_number ?? "—"}
          {w?.vehicle ? ` · ${w.vehicle}` : ""}
          {w?.unwind ? " · an unwind: a reversal, not a loss, and left out of the D2D totals" : ""}
          {w && !w.unwind && w.held_out ? " · unwound: left out of the D2D totals with its unwind (Settings > Decisions (Dealer to Dealer))" : ""}
        </p>
      </div>
      {w && (
        <Card className="max-w-3xl">
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">Worked out (Darren's rule)</CardTitle>
          </CardHeader>
          <CardContent>
            <Line label="Sale fee (from the dealer we took it from)" value={w.sale_fee} />
            <Line label="Buy fee (from the dealer we sold it to)" value={w.buy_fee} />
            <Line
              label={`${w.we_hauled ? "Transport margin" : "Transport margin (the dealer collected)"}${w.trans_profit_worked ? " (worked out: charged − in − out, the sheet's TRANS PROFIT is blank)" : ""}`}
              value={w.trans_profit}
            />
            {(w.in_trans !== null && w.in_trans !== undefined) || (w.out_trans !== null && w.out_trans !== undefined) || w.charged_trans ? (
              <p className="pb-1 pl-4 text-xs text-muted-foreground">
                Charged {money(w.charged_trans ?? 0)} · in {money(w.in_trans ?? 0)}
                {w.in_from_lines ? " (from AUCTION_IN_TRANS)" : ""} · out {money(w.out_trans ?? 0)}
                {w.out_from_lines ? " (from AUCTION_OUT_TRANS)" : ""}
              </p>
            ) : null}
            {!!w.own_costs && <Line label="The deal's own PDI and kicked transport (AUCTION_PDI, AUCTION_KICK_TRANS)" value={-w.own_costs} negative />}
            <Line
              label={w.goodwill_register ? `Goodwill (${money(w.goodwill_typed ?? 0)} on the deal + ${money(w.goodwill_register)} from the goodwill and assistance list)` : "Goodwill"}
              value={-w.goodwill}
              negative={w.goodwill > 0}
            />
            {(w.goodwill_lines ?? []).map((g, i) => (
              <p key={i} className="pb-1 pl-4 text-xs text-muted-foreground">
                List: {g.type} {money(g.amount)}
                {g.company ? ` · ${g.company}` : ""}
                {g.who ? ` · ${g.who}` : ""}
                {g.note ? ` · ${g.note}` : ""}
                {g.paid ? ` · paid ${g.paid}` : " · not paid"}
              </p>
            ))}
            <Line label="Gross" value={w.gross} typed={w.typed_gross} negative={w.gross < 0 && !w.unwind} strong />
            <Line
              label={`Commission, brought in (${w.brought_in_by || "no rep"})${w.comm_by_rule ? ", 10% of the sale fee" : w.buyer_comm_worked ? ", worked out: 10% of the sale fee (blank on the sheet)" : ""}`}
              value={-w.buyer_comm}
            />
            <Line
              label={`Commission, sold by (${w.sold_by || "no rep"})${w.comm_by_rule ? ", 10% of the buy fee" : w.seller_comm_worked ? ", worked out: 10% of the buy fee (blank on the sheet)" : ""}`}
              value={-w.seller_comm}
            />
            <Line label="Net" value={w.net} typed={w.typed_net} negative={w.net < 0 && !w.unwind} strong />
            <p className="mt-2 text-xs text-muted-foreground">
              Value moved {money(w.vehicle_price)} (the car itself, not our money; never packed). {w.collected ? `Collected ${w.sale_paid_at}.` : "Not collected yet."}
              {w.unwound_by ? ` Unwound by ${w.unwound_by}.` : ""}
              {w.unwind_of ? ` Reverses ${w.unwind_of}.` : ""}
            </p>
            {!!w.cost_lines?.length && (
              <div className="mt-3 text-xs">
                <p className="font-semibold text-muted-foreground">Transport and PDI lines from the AUCTION_ sheets</p>
                {w.cost_lines.map((l, i) => (
                  <p key={i} className="text-muted-foreground">
                    {{ in_trans: "Inbound", out_trans: "Outbound", kick_trans: "Kicked transport", pdi: "PDI" }[l.kind] ?? l.kind} {money(l.amount)}
                    {l.description ? ` · ${l.description}` : ""}
                    {l.vendor ? ` · ${l.vendor}` : ""}
                    {l.date ? ` · ${l.date}` : ""}
                    {l.check ? ` · check ${l.check}` : ""}
                  </p>
                ))}
                {!w.own_costs && !w.in_from_lines && !w.out_from_lines && (
                  <p className="text-muted-foreground">
                    Not counted on this deal: transport lines count only where the deal's own IN / OUT TRANS is blank (never twice), and only while
                    Settings &gt; Decisions (Dealer to Dealer) has the AUCTION_ sheets "Counted in the deal's figures".
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      <D2dForm key={version} mode="edit" deal={deal} onSaved={reload} />
    </div>
  );
};

export default D2dDetail;
