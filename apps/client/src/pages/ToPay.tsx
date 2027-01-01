import { useCallback, useEffect, useState } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can, toPayApi, type ToPayCar } from "@/lib/api";

// Seller Payments (Accounts Payable): every car bought that has no "date we paid for the car" yet, oldest first. Setting the
// date here is the same as on the car's Edit page. For a Buy Center car it is what lets the buyer's commission go on
// a pay run, so it is set once the seller has really been paid.

const money = (v: string | null) => (v === null || v === "" ? "—" : `$${Math.round(Number(v)).toLocaleString()}`);
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm";

export default function ToPay() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canSet = can(user, "vehicles.paid_for");
  const [data, setData] = useState<{ waiting: ToPayCar[]; recent: ToPayCar[] } | null>(null);
  const [show, setShow] = useState<"bc" | "all">("bc");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [undoing, setUndoing] = useState<ToPayCar | null>(null); // "Not paid yet" on a date from an app or the sheet
  const [reason, setReason] = useState("");

  const load = useCallback(() => {
    toPayApi
      .list()
      .then(setData)
      .catch((e) => toast({ variant: "destructive", title: "Could not load", description: e instanceof Error ? e.message : undefined }));
  }, [toast]);
  useEffect(load, [load]);

  async function save(c: ToPayCar, date: string | null, why?: string) {
    setBusy(c.id);
    try {
      await toPayApi.setPaid(c.id, date, why);
      setUndoing(null);
      toast({ title: date ? "Marked paid" : "Paid date cleared", description: `${c.stock_number || c.vin}${date ? `: ${date}` : ""}` });
      setTyped((t) => {
        const { [c.id]: _gone, ...rest } = t;
        return rest;
      });
      load();
    } catch (e) {
      toast({ variant: "destructive", title: "Not saved", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  if (!data) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">Seller Payments</h1>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const waiting = data.waiting.filter((c) => show === "all" || c.buy_center);
  const recent = data.recent.filter((c) => show === "all" || c.buy_center);
  const bcCount = data.waiting.filter((c) => c.buy_center).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Seller Payments</h1>
          <p className="text-sm text-muted-foreground">
            Cars we bought that have no date we paid for them yet, oldest first. Set the date once the seller has been paid: for a Buy Center
            car that is what lets the buyer's commission go on the next pay run.
          </p>
        </div>
        <select className={selectClass} value={show} onChange={(e) => setShow(e.target.value as "bc" | "all")} aria-label="Which cars">
          <option value="bc">Buy Center cars ({bcCount})</option>
          <option value="all">All cars ({data.waiting.length})</option>
        </select>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold text-muted-foreground">
            Not paid for yet · {waiting.length} car{waiting.length === 1 ? "" : "s"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {waiting.length === 0 ? (
            <p className="text-sm text-muted-foreground">Every car here has the date we paid for it.</p>
          ) : (
            <Paged rows={waiting} size={50} resetKey={show}>
              {(page) => (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>VIN</TableHead>
                      <TableHead>Stock</TableHead>
                      <TableHead>Channel</TableHead>
                      <TableHead>Bought from</TableHead>
                      <TableHead>Price</TableHead>
                      <TableHead>Bought</TableHead>
                      <TableHead>Waiting</TableHead>
                      {canSet && <TableHead>Date we paid for it</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.map((c) => {
                      const value = typed[c.id] ?? "";
                      return (
                        <TableRow key={c.id}>
                          <TableCell className="font-mono text-xs">
                            <Link to={`/vehicles/${c.id}`} className="underline">
                              {c.vin}
                            </Link>
                          </TableCell>
                          <TableCell>{c.stock_number || "—"}</TableCell>
                          <TableCell>{c.channel || "—"}</TableCell>
                          <TableCell>{c.from_raw || "—"}</TableCell>
                          <TableCell>{money(c.purchase_price)}</TableCell>
                          <TableCell>{c.purchase_date || "—"}</TableCell>
                          <TableCell className={(c.days_waiting ?? 0) > 7 ? "font-medium text-destructive" : undefined}>
                            {c.days_waiting === null || c.days_waiting === undefined ? "—" : `${c.days_waiting} day${c.days_waiting === 1 ? "" : "s"}`}
                            {c.cfas_funded && <div className="text-xs text-muted-foreground">Funded by CFAS</div>}
                          </TableCell>
                          {canSet && (
                            <TableCell>
                              {c.crm_paid_at && (
                                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                                  <span className="rounded bg-sky-100 px-1.5 py-0.5 text-sky-900">
                                    Buyer paid the seller {c.crm_paid_at}
                                  {c.crm_paid_method ? ` by ${c.crm_paid_method.toLowerCase()}` : ""}
                                    {c.crm_paid_by ? ` (${c.crm_paid_by}, in the CRM)` : " (in the CRM)"}
                                  </span>
                                  <Button size="sm" variant="outline" className="h-7" disabled={busy === c.id} onClick={() => save(c, c.crm_paid_at!)}>
                                    Confirm
                                  </Button>
                                </div>
                              )}
                              <div className="flex flex-wrap items-center gap-2">
                                <Input
                                  type="date"
                                  className="h-8 w-40"
                                  min={c.purchase_date ?? undefined}
                                  max={today()}
                                  value={value}
                                  onChange={(e) => setTyped((t) => ({ ...t, [c.id]: e.target.value }))}
                                />
                                <Button size="sm" disabled={busy === c.id || !value} onClick={() => save(c, value)}>
                                  Save
                                </Button>
                                {c.purchase_date && (
                                  <Button size="sm" variant="outline" disabled={busy === c.id} onClick={() => save(c, c.purchase_date)}>
                                    Paid the day bought
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </Paged>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold text-muted-foreground">Paid in the last 30 days · {recent.length}</CardTitle>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">None yet.</p>
          ) : (
            <Paged rows={recent} size={50} resetKey={show}>
              {(page) => (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>VIN</TableHead>
                      <TableHead>Stock</TableHead>
                      <TableHead>Channel</TableHead>
                      <TableHead>Price</TableHead>
                      <TableHead>Bought</TableHead>
                      <TableHead>Paid</TableHead>
                      <TableHead>Set by</TableHead>
                      {canSet && <TableHead />}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="font-mono text-xs">
                          <Link to={`/vehicles/${c.id}`} className="underline">
                            {c.vin}
                          </Link>
                        </TableCell>
                        <TableCell>{c.stock_number || "—"}</TableCell>
                        <TableCell>{c.channel || "—"}</TableCell>
                        <TableCell>{money(c.purchase_price)}</TableCell>
                        <TableCell>{c.purchase_date || "—"}</TableCell>
                        <TableCell>{c.paid_for_at || "—"}</TableCell>
                        <TableCell className="text-xs">{c.set_by || "the spreadsheet"}</TableCell>
                        {canSet && (
                          <TableCell className="text-right">
                            <Button size="sm" variant="ghost" disabled={busy === c.id} onClick={() => (c.came_in ? (setReason(""), setUndoing(c)) : save(c, null))} title="Put it back on the list">
                              Not paid yet
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Paged>
          )}
        </CardContent>
      </Card>

      {undoing && (
        <Dialog open onOpenChange={(o) => !o && setUndoing(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Put {undoing.stock_number || undoing.vin} back on the list?</DialogTitle>
              <DialogDescription>
                The date we paid ({undoing.paid_for_at}) came from an app or the sheet, so say why it is wrong. The reason is kept in the car&apos;s History.
              </DialogDescription>
            </DialogHeader>
            <label className="flex flex-col gap-1 text-sm">
              <span>Why are you changing it? (required)</span>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. the check has not gone out yet" autoComplete="off" />
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setUndoing(null)}>
                Cancel
              </Button>
              <Button disabled={reason.trim().length < 3 || busy === undoing.id} onClick={() => save(undoing, null, reason.trim())}>
                Not paid yet
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
