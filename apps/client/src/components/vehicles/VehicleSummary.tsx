import { useEffect, useState } from "react";
import { Check, Circle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { HelpTerm } from "@/components/HelpTerm";
import { vehicleExtrasApi, type CarMoney } from "@/lib/vehicleExtrasApi";

// The car page's quick summary, at the top: what we paid, what it cost, what it sold for, the gross and where the car
// is in its life (bought, paid for, sold, delivered, dealer paid). The gross and what the company keeps come from the
// same figures as "What the company made" further down, so they only show to people who can see the car's money.

const money = (n: number | null | undefined) =>
  n === null || n === undefined || !Number.isFinite(n) ? "—" : `${n < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString()}`;
const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));
const day = (v: string | null | undefined) => (v ? v.slice(0, 10) : null);

function Tile({ label, value, sub, bad }: { label: string; value: string; sub?: string | null; bad?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground"><HelpTerm text={label} /></span>
      <span className={`text-xl font-semibold tabular-nums ${bad ? "text-destructive" : ""}`}>{value}</span>
      {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
    </div>
  );
}

function Step({ done, label, date }: { done: boolean; label: string; date?: string | null }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${done ? "border-green-600/40 bg-green-600/10 text-green-700" : "text-muted-foreground"}`}>
      {done ? <Check className="h-3 w-3" /> : <Circle className="h-3 w-3" />}
      {label}
      {done && date ? <span className="opacity-80">{date}</span> : null}
    </span>
  );
}

export interface SummaryCar {
  id: string;
  purchase_price: string | null;
  purchase_date: string | null;
  pack_amount: string | null;
  sale_price: string | null;
  sale_date: string | null;
  costLines: { amount: string; cost_type: string }[];
  paid_for_at?: string | null;
  sold_to?: string | null;
  delivered_at?: string | null;
  dealer_paid_at?: string | null;
  cfas_flag?: boolean;
  cfas_funded_at?: string | null;
}

const VehicleSummary = ({ car, showPack, showMoney }: { car: SummaryCar; showPack: boolean; showMoney: boolean }) => {
  const [m, setM] = useState<CarMoney | null>(null);
  useEffect(() => {
    setM(null);
    if (showMoney) vehicleExtrasApi.money(car.id).then(setM).catch(() => undefined);
  }, [car.id, showMoney]);

  const costLines = car.costLines.filter((l) => l.cost_type !== "retail_pdi"); // retail PDI comes off retail gross, not here
  const retailPdi = car.costLines.reduce((s, l) => s + (l.cost_type === "retail_pdi" ? Number(l.amount) || 0 : 0), 0);
  const lines = costLines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
  const pack = showPack ? num(car.pack_amount) ?? 0 : 0;
  const sold = !!car.sale_date;
  const w = m?.waterfall ?? null;
  const cfas = !!car.cfas_flag || !!car.cfas_funded_at;

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-5">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Tile label="Purchase price" value={money(num(car.purchase_price))} sub={day(car.purchase_date) ? `bought ${day(car.purchase_date)}` : null} />
          <Tile
            label="Costs"
            value={money(lines + pack)}
            sub={`${money(lines)} recon and transport (${costLines.length} line${costLines.length === 1 ? "" : "s"})${showPack ? ` + ${money(pack)} pack` : ""}${retailPdi ? `; ${money(retailPdi)} retail PDI not included` : ""}`}
          />
          <Tile label="Sale price" value={sold ? money(num(car.sale_price)) : "Not sold"} sub={sold ? `${car.sold_to ?? "buyer not known"}, ${day(car.sale_date)}` : null} />
          {showMoney && (
            <Tile
              label="Gross"
              value={w ? money(w.gross) : sold ? "…" : "—"}
              bad={!!w && w.gross < 0}
              sub={w ? `company keeps ${money(w.companyKeeps)} after commissions` : sold ? null : "once the car is sold"}
            />
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Step done={!!car.purchase_date} label="Bought" date={day(car.purchase_date)} />
          <Step done={!!car.paid_for_at || cfas} label={!car.paid_for_at && cfas ? "Paid for (CFAS)" : "Paid for"} date={day(car.paid_for_at)} />
          <Step done={sold} label="Sold" date={day(car.sale_date)} />
          <Step done={!!car.delivered_at} label="Delivered" date={day(car.delivered_at)} />
          <Step done={!!car.dealer_paid_at} label="Dealer paid us" date={day(car.dealer_paid_at)} />
        </div>
      </CardContent>
    </Card>
  );
};

export default VehicleSummary;
