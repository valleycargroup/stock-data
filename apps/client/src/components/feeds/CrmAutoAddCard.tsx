import { useState } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { crmAutoAddApi, type CrmAddedCar, type CrmAutoAdd } from "@/lib/api";
import { bookConfigNow } from "@/lib/bookConfig";

// "Add new purchases from the CRM" (VB-811): when the CRM marks a car Purchased, Stock Data adds it to the
// book by itself, from the day this is turned on. Below it, the cars it added, to check (channel above all).
const CrmAutoAddCard = ({ autoAdd, added, onChanged }: { autoAdd?: CrmAutoAdd; added?: CrmAddedCar[]; onChanged: () => void }) => {
  const { toast } = useToast();
  const [fromDate, setFromDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  if (!autoAdd) return null;
  // the newest few only, so the card stays short; "Show all" opens the rest (the server sends the last 100)
  const SHORT = 5;
  const shown = added ? (showAll ? added : added.slice(0, SHORT)) : [];

  async function save(enabled: boolean) {
    setSaving(true);
    try {
      const state = await crmAutoAddApi.set(enabled, enabled && fromDate ? fromDate : undefined);
      toast({ title: enabled ? `New CRM purchases from ${state.fromDate} are added to the book` : "New CRM purchases are no longer added" });
      onChanged();
    } catch (error) {
      toast({ variant: "destructive", title: "Could not save", description: error instanceof Error ? error.message : undefined });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-sm font-semibold">Add new purchases from the CRM</CardTitle>
        <div className="flex items-center gap-2">
          {!autoAdd.enabled && (
            <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-8 w-40" title="From this day (blank: today)" />
          )}
          <Button size="sm" variant={autoAdd.enabled ? "outline" : "default"} disabled={saving} onClick={() => save(!autoAdd.enabled)}>
            {autoAdd.enabled ? "Turn off" : "Turn on"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {autoAdd.enabled
            ? `On since ${autoAdd.fromDate}: a car the CRM marks Purchased on or after that day is added to the book by itself (VIN, stock number, price, date; channel ${bookConfigNow().crmChannel}, or the driveway channel when the buyer says so, as Book Rules sets it; change it on the car if it is wrong).`
            : "Off: cars the CRM buys are only updated in the book, not added. Turn on to add new ones from a day (blank: today); older CRM purchases are never added in bulk."}{" "}
          Auction and trade purchases are added on the Vehicles page (Fleet Command lists the ones waiting), and the STOCK_DATA CSV upload still works.
        </p>
        {added && added.length > 0 && (
          <>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              {showAll || added.length <= SHORT
                ? `The ${added.length === 1 ? "car" : `${added.length.toLocaleString()} cars`} added most recently${added.length >= 100 ? " (the last 100)" : ""}.`
                : `The ${SHORT} added most recently, of ${added.length >= 100 ? "the last 100" : added.length.toLocaleString()}.`}{" "}
              Every car is on Vehicles.
            </span>
            {added.length > SHORT && (
              <Button variant="ghost" size="sm" onClick={() => setShowAll(!showAll)}>
                {showAll ? "Show fewer" : `Show all ${added.length.toLocaleString()}`}
              </Button>
            )}
          </div>
          <Paged rows={shown} size={25} resetKey={showAll}>
            {(page) => (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Added</TableHead>
                    <TableHead>VIN</TableHead>
                    <TableHead>Stock #</TableHead>
                    <TableHead>Price</TableHead>
                    <TableHead>Bought</TableHead>
                    <TableHead>Channel</TableHead>
                    <TableHead>Buy center</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>{new Date(c.created_at).toLocaleDateString()}</TableCell>
                      <TableCell className="font-mono text-xs">
                        <Link to={`/vehicles/${c.id}`} className="underline">
                          {c.vin}
                        </Link>
                      </TableCell>
                      <TableCell>{c.stock_number || "—"}</TableCell>
                      <TableCell>{c.purchase_price ? `$${Math.round(Number(c.purchase_price)).toLocaleString()}` : "—"}</TableCell>
                      <TableCell>{c.purchase_date ? c.purchase_date.slice(0, 10) : "—"}</TableCell>
                      <TableCell>{c.channel || "—"}</TableCell>
                      <TableCell>{c.from_raw || "—"}</TableCell>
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
};

export default CrmAutoAddCard;
