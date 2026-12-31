import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { vehicleLookupApi, type VehicleLookup } from "@/lib/api";
import { bookConfigNow, locationLabel } from "@/lib/bookConfig";

// Darren's one carve-out for reps (8 Sept): look up ANY car by full VIN, stock # or the last six of the
// VIN and see what we are in it and whose it is. Since 16 Dec also where it is in Fleet Command (recon done or not). Exact match only, one car at a time; no pack, no sale
// price, no one's commission.
const money = (n: number | null) => (n === null ? "—" : `$${Math.round(n).toLocaleString()}`);

const RepCarLookup = () => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<VehicleLookup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function find(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setResults(await vehicleLookupApi.find(query.trim()));
    } catch (err) {
      setResults(null);
      setError(err instanceof Error ? err.message : "Lookup failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">Look up any car</CardTitle>
        <p className="text-sm text-muted-foreground">Full VIN, stock number, or the last six of the VIN. Shows what we are in it, whose it is, where it is and whether recon is done.</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <form onSubmit={find} className="flex flex-wrap gap-2">
          <Input id="rep-lookup" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. 348893" className="w-64" />
          <Button type="submit" disabled={busy || query.trim().length < 5}>
            Look up
          </Button>
        </form>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {results && results.length === 0 && <p className="text-sm text-muted-foreground">No car with that VIN, stock number or last six.</p>}
        {results?.map((r) => (
          <div key={r.vin} className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-md border p-4 text-sm md:grid-cols-4">
            <div className="col-span-2 md:col-span-4 font-medium">
              {r.car || "Car"} · {r.vin} · stock {r.stock_number || "—"}
            </div>
            <div><span className="block text-xs text-muted-foreground">We are in it</span>{money(r.in_it)}</div>
            <div><span className="block text-xs text-muted-foreground">Buyer</span>{r.buyer || "—"}</div>
            <div><span className="block text-xs text-muted-foreground">Seller</span>{r.seller || "—"}</div>
            <div><span className="block text-xs text-muted-foreground">Status</span>{r.sold ? `Sold${r.sold_to ? ` to ${r.sold_to}` : ""}` : "Not sold"}</div>
            <div><span className="block text-xs text-muted-foreground">Location</span>{locationLabel(bookConfigNow(), r.location) || r.fleet_command_location || "—"}</div>
            <div><span className="block text-xs text-muted-foreground">Channel</span>{r.channel || "—"}</div>
            <div><span className="block text-xs text-muted-foreground">Bought</span>{r.purchase_date ? String(r.purchase_date).slice(0, 10) : "—"}</div>
            <div><span className="block text-xs text-muted-foreground">Title</span>{r.title_status || "—"}</div>
            <div className="col-span-2"><span className="block text-xs text-muted-foreground">Fleet Command</span>{r.fleet_command}</div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
};

export default RepCarLookup;
