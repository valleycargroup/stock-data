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
            <Line label={w.we_hauled ? "Transport margin" : "Transport margin (the dealer collected)"} value={w.trans_profit} />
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
            <Line label={`Commission, brought in (${w.brought_in_by || "no rep"})${w.comm_by_rule ? ", 10% of the sale fee" : ""}`} value={-w.buyer_comm} />
            <Line label={`Commission, sold by (${w.sold_by || "no rep"})${w.comm_by_rule ? ", 10% of the buy fee" : ""}`} value={-w.seller_comm} />
            <Line label="Net" value={w.net} typed={w.typed_net} negative={w.net < 0 && !w.unwind} strong />
            <p className="mt-2 text-xs text-muted-foreground">
              Value moved {money(w.vehicle_price)} (the car itself, not our money; never packed). {w.collected ? `Collected ${w.sale_paid_at}.` : "Not collected yet."}
              {w.unwound_by ? ` Unwound by ${w.unwound_by}.` : ""}
              {w.unwind_of ? ` Reverses ${w.unwind_of}.` : ""}
            </p>
          </CardContent>
        </Card>
      )}
      <D2dForm mode="edit" deal={deal} />
    </div>
  );
};

export default D2dDetail;
