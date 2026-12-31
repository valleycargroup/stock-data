import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";

// Settings > Book setup > Wholesale commission: the seller's flat and the buyer's share of the gross on a sold car, made
// from the Auction's rep and Fleet Command's buyer (server lib/wholesaleRates.ts). Used only while Book Rules
// "Wholesale commission lines from the apps" is on.

interface Missing {
  vehicleId: string;
  vin: string;
  stock: string;
  saleDate: string | null;
  missing: string[];
}
interface View {
  sellerFlat: number;
  buyerPercent: number;
  changedBy: string | null;
  changedAt: string | null;
  starting: { sellerFlat: number; buyerPercent: number };
  on: boolean;
  since: string | null;
  missing: Missing[];
  missingCount: number;
}

export default function WsRatesCard() {
  const { toast } = useToast();
  const [view, setView] = useState<View | null>(null);
  const [flat, setFlat] = useState("");
  const [pct, setPct] = useState("");
  const [busy, setBusy] = useState(false);

  const show = useCallback((v: View) => {
    setView(v);
    setFlat(String(v.sellerFlat));
    setPct(String(v.buyerPercent));
  }, []);
  const load = useCallback(() => {
    api
      .get<{ success: boolean; data: View }>("/api/settings/ws-rates")
      .then((r) => show(r.data.data))
      .catch(() => toast({ variant: "destructive", title: "Failed to load the wholesale commission amounts" }));
  }, [toast, show]);
  useEffect(load, [load]);

  if (!view) return <Skeleton className="h-40 w-full" />;
  const flatChanged = flat.trim() !== "" && Number(flat) !== view.sellerFlat;
  const pctChanged = pct.trim() !== "" && Number(pct) !== view.buyerPercent;
  const bad = !Number.isFinite(Number(flat)) || Number(flat) < 0 || flat.trim() === "" || !Number.isFinite(Number(pct)) || Number(pct) < 0 || Number(pct) > 100 || pct.trim() === "";
  const count = Number(flatChanged) + Number(pctChanged);

  const save = async () => {
    setBusy(true);
    try {
      const r = await api.put<{ success: boolean; data: View }>("/api/settings/ws-rates", {
        ...(flatChanged ? { sellerFlat: Number(flat) } : {}),
        ...(pctChanged ? { buyerPercent: Number(pct) } : {}),
      });
      toast({ title: "Saved", description: "Unpaid lines made by this rule follow the new amounts at the next pull; paid lines keep theirs." });
      show(r.data.data);
    } catch (e) {
      toast({ variant: "destructive", title: "Could not save", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">Wholesale commission</CardTitle>
        <p className="text-sm text-muted-foreground">
          The sales commission on a sold car: the seller (the buying dealership's rep in the Auction) and the buyer (the car's Buyer in Fleet Command, who
          bought it for us). Used while <Link to="/settings?tab=decisions" className="underline">Book Rules &gt; Payroll</Link> "Wholesale commission lines
          from the apps" is on; until then the lines come from the spreadsheet. The starting amounts are the spreadsheet's own: every seller line in it is $
          {view.starting.sellerFlat} and every buyer line is {view.starting.buyerPercent}% of the gross after the seller's commission.
        </p>
        <ul className="ml-5 list-disc text-sm text-muted-foreground">
          <li>No seller line when the buyer sold the car himself, or when the owner is the seller.</li>
          <li>The buyer's line is only on Wholesale cars. It goes below $0 on a car that lost money, as in the spreadsheet.</li>
          <li>The buyer's line is worked out again at every pull until it is paid, because the gross changes as recon and transport costs come in.</li>
          <li>A line typed by hand, and any car the spreadsheet's commission upload has a row for, is left alone.</li>
        </ul>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-6">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Seller, per car</span>
            <span className="flex items-center gap-1">
              <span className="text-muted-foreground">$</span>
              <Input aria-label="Seller, per car" inputMode="decimal" className={`h-8 w-28 text-right tabular-nums ${flatChanged ? "border-orange-400" : ""}`} value={flat} onChange={(e) => setFlat(e.target.value)} />
            </span>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Buyer, share of the gross after the seller's commission</span>
            <span className="flex items-center gap-1">
              <Input aria-label="Buyer percent" inputMode="decimal" className={`h-8 w-24 text-right tabular-nums ${pctChanged ? "border-orange-400" : ""}`} value={pct} onChange={(e) => setPct(e.target.value)} />
              <span className="text-muted-foreground">%</span>
            </span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={busy || bad || !count} onClick={save}>
            Save{count ? ` (${count})` : ""}
          </Button>
          {count > 0 && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => show(view)}>
              Undo
            </Button>
          )}
          {bad && <span className="text-sm text-destructive">The seller needs $0 or more and the buyer 0 to 100%.</span>}
          {view.changedAt && (
            <span className="text-xs text-muted-foreground">
              Last changed by {view.changedBy} on {new Date(view.changedAt).toLocaleDateString()}; every change is in the Change log tab.
            </span>
          )}
        </div>
        {view.on && (
          <div className="rounded-md border p-3 text-sm">
            <div className="font-medium">Sold cars it cannot do yet ({view.missingCount})</div>
            {view.missingCount === 0 ? (
              <p className="text-muted-foreground">Every car sold since {view.since} has its seller and buyer.</p>
            ) : (
              <>
                <p className="text-muted-foreground">
                  Sold since {view.since} with no seller rep on the dealership in the Auction, or no Buyer on the car in Fleet Command. Fill it in
                  there and pull again, or type the line on the car.
                </p>
                <ul className="mt-1 max-h-60 overflow-auto">
                  {view.missing.map((m) => (
                    <li key={m.vehicleId}>
                      <Link to={`/vehicles/${m.vehicleId}`} className="underline">
                        {m.stock || m.vin}
                      </Link>{" "}
                      <span className="text-muted-foreground">
                        sold {m.saleDate}: {m.missing.join(", ")}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
