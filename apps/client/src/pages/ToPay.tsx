import { useCallback, useEffect, useMemo, useState } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Link } from "react-router-dom";
import FindCarBox, { matchesFind, useFind } from "@/components/FindCarBox";
import { SortHead, useSort } from "@/components/SortHead";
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

// what each column sorts by
const price = (c: ToPayCar) => (c.purchase_price === null || c.purchase_price === "" ? null : Number(c.purchase_price));
const WAITING_SORT = {
  vin: (c: ToPayCar) => c.vin,
  stock: (c: ToPayCar) => c.stock_number,
  channel: (c: ToPayCar) => c.channel,
  from: (c: ToPayCar) => c.from_raw,
  price,
  bought: (c: ToPayCar) => c.purchase_date,
  waiting: (c: ToPayCar) => c.days_waiting,
};
const RECENT_SORT = {
  vin: WAITING_SORT.vin,
  stock: WAITING_SORT.stock,
  channel: WAITING_SORT.channel,
  from: WAITING_SORT.from,
  price,
  bought: WAITING_SORT.bought,
  paid: (c: ToPayCar) => c.paid_for_at,
  by: (c: ToPayCar) => c.set_by || "the spreadsheet",
};

// the "Waiting" filter: only for the cars not paid for yet
const WAITS = {
  late: { label: "Waiting over 7 days", test: (c: ToPayCar) => (c.days_waiting ?? 0) > 7 },
  crm: { label: "Buyer paid the seller (CRM)", test: (c: ToPayCar) => !!c.crm_paid_at },
  cfas: { label: "Funded by CFAS", test: (c: ToPayCar) => !!c.cfas_funded },
};
type Wait = keyof typeof WAITS;

const NO_CARS: ToPayCar[] = [];
// the different values in a column, A to Z
const choices = (cars: ToPayCar[], get: (c: ToPayCar) => string | null) =>
  [...new Set(cars.map(get).filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b));

export default function ToPay() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canSet = can(user, "vehicles.paid_for");
  const [data, setData] = useState<{ waiting: ToPayCar[]; recent: ToPayCar[] } | null>(null);
  const [show, setShow] = useState<"bc" | "all">("bc");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [manyDate, setManyDate] = useState(today);
  const [undoing, setUndoing] = useState<ToPayCar | null>(null); // "Not paid yet" on a date from an app or the sheet
  const [reason, setReason] = useState("");

  const { q, setQ, find } = useFind();
  const [channel, setChannel] = useState("");
  const [from, setFrom] = useState("");
  const [wait, setWait] = useState<Wait | "">("");

  const shown = useMemo(() => {
    const inGroup = (c: ToPayCar) => show === "all" || c.buy_center;
    const waitingAll = (data?.waiting ?? NO_CARS).filter(inGroup);
    const recentAll = (data?.recent ?? NO_CARS).filter(inGroup);
    const match = (c: ToPayCar) =>
      matchesFind(find, c.vin, c.stock_number, c.from_raw) && (!channel || c.channel === channel) && (!from || c.from_raw === from);
    const both = [...waitingAll, ...recentAll];
    return {
      waitingAll,
      recentAll,
      waiting: waitingAll.filter((c) => match(c) && (!wait || WAITS[wait].test(c))),
      recent: recentAll.filter(match),
      channels: choices(both, (c) => c.channel),
      sellers: choices(both, (c) => c.from_raw),
    };
  }, [data, show, find, channel, from, wait]);
  const waitingSort = useSort(shown.waiting, WAITING_SORT);
  const recentSort = useSort(shown.recent, RECENT_SORT);
  const filtered = !!(find || channel || from || wait);
  const clear = () => {
    setQ("");
    setChannel("");
    setFrom("");
    setWait("");
  };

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

  // only cars still on the list as shown: a filter can hide a ticked car, and a hidden car is never saved
  const tickedCars = shown.waiting.filter((c) => ticked.has(c.id));
  const tick = (cars: ToPayCar[], on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      for (const c of cars) if (on) next.add(c.id); else next.delete(c.id);
      return next;
    });
  async function saveMany() {
    setBusy("many");
    try {
      await toPayApi.setPaidMany(tickedCars.map((c) => c.id), manyDate);
      toast({ title: "Marked paid", description: `${tickedCars.length} car${tickedCars.length === 1 ? "" : "s"}: ${manyDate}` });
      setTicked(new Set());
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

  const waiting = waitingSort.sorted;
  const recent = recentSort.sorted;
  const pageKey = [show, find, channel, from, wait, waitingSort.sort?.key, waitingSort.sort?.dir, recentSort.sort?.key, recentSort.sort?.dir].join("|");
  const countOf = (n: number, all: number) => (n === all ? `${all}` : `${n} of ${all}`);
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
        <select
          className={selectClass}
          value={show}
          onChange={(e) => {
            setShow(e.target.value as "bc" | "all");
            setChannel("");
            setFrom("");
          }}
          aria-label="Which cars"
        >
          <option value="bc">Buy Center cars ({bcCount})</option>
          <option value="all">All cars ({data.waiting.length})</option>
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <FindCarBox id="to-pay-search" value={q} onChange={setQ} placeholder="Find a car: VIN, stock # or bought from" />
        <select className={selectClass} value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="Channel">
          <option value="">Any channel</option>
          {shown.channels.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <select className={`${selectClass} max-w-64`} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Bought from">
          <option value="">Bought from anyone</option>
          {shown.sellers.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <select className={selectClass} value={wait} onChange={(e) => setWait(e.target.value as Wait | "")} aria-label="Waiting">
          <option value="">Any wait</option>
          {(Object.keys(WAITS) as Wait[]).map((k) => (
            <option key={k} value={k}>
              {WAITS[k].label}
            </option>
          ))}
        </select>
        {(filtered || q) && (
          <Button size="sm" variant="ghost" onClick={clear}>
            Clear
          </Button>
        )}
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold text-muted-foreground">
            Not paid for yet · {countOf(waiting.length, shown.waitingAll.length)} car{shown.waitingAll.length === 1 ? "" : "s"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {waiting.length === 0 ? (
            <p className="text-sm text-muted-foreground">{filtered && shown.waitingAll.length > 0 ? "No car on this list matches." : "Every car here has the date we paid for it."}</p>
          ) : (
            <>
            {canSet && (
              <form
                className="sticky top-0 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-md border bg-background p-3 text-sm shadow-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (tickedCars.length && manyDate) void saveMany();
                }}
              >
                {tickedCars.length === 0 ? (
                  <span className="text-muted-foreground">Several sellers paid on the same day? Tick the cars, then set the date once.</span>
                ) : (
                  <>
                    <span>
                      <b>{tickedCars.length}</b> car{tickedCars.length === 1 ? "" : "s"} ticked · <b className="tabular-nums">{money(String(tickedCars.reduce((a, c) => a + Number(c.purchase_price || 0), 0)))}</b>
                    </span>
                    <label className="flex items-center gap-1">
                      Date we paid
                      <Input type="date" className="h-8 w-40" max={today()} value={manyDate} onChange={(e) => setManyDate(e.target.value)} />
                    </label>
                    <Button type="submit" size="sm" disabled={busy !== null || !manyDate || tickedCars.length > 500}>
                      Save on {tickedCars.length === 1 ? "this car" : `all ${tickedCars.length}`}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setTicked(new Set())}>
                      Clear ticks
                    </Button>
                    {tickedCars.length > 500 && <span className="text-destructive">At most 500 at once.</span>}
                  </>
                )}
              </form>
            )}
            <Paged rows={waiting} size={50} resetKey={pageKey}>
              {(page) => (
                <Table>
                  <TableHeader>
                    <TableRow>
                      {canSet && (
                        <TableHead className="w-8">
                          <input type="checkbox" aria-label="Tick every car on this page" checked={page.length > 0 && page.every((c) => ticked.has(c.id))} onChange={(e) => tick(page, e.target.checked)} />
                        </TableHead>
                      )}
                      <SortHead k="vin" label="VIN" sort={waitingSort.sort} onSort={waitingSort.toggle} />
                      <SortHead k="stock" label="Stock" sort={waitingSort.sort} onSort={waitingSort.toggle} />
                      <SortHead k="channel" label="Channel" sort={waitingSort.sort} onSort={waitingSort.toggle} />
                      <SortHead k="from" label="Bought from" sort={waitingSort.sort} onSort={waitingSort.toggle} />
                      <SortHead k="price" label="Price" sort={waitingSort.sort} onSort={waitingSort.toggle} />
                      <SortHead k="bought" label="Bought" sort={waitingSort.sort} onSort={waitingSort.toggle} />
                      <SortHead k="waiting" label="Waiting" sort={waitingSort.sort} onSort={waitingSort.toggle} />
                      {canSet && <TableHead>Date we paid for it</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.map((c) => {
                      const value = typed[c.id] ?? "";
                      return (
                        <TableRow key={c.id} data-state={ticked.has(c.id) ? "selected" : undefined}>
                          {canSet && (
                            <TableCell>
                              <input type="checkbox" aria-label={`Tick ${c.stock_number || c.vin}`} checked={ticked.has(c.id)} onChange={(e) => tick([c], e.target.checked)} />
                            </TableCell>
                          )}
                          <TableCell className="font-mono text-xs">
                            <Link to={`/vehicles/${c.id}`} className="underline">
                              {c.vin}
                            </Link>
                          </TableCell>
                          <TableCell>{c.stock_number || "—"}</TableCell>
                          <TableCell>{c.channel || "—"}</TableCell>
                          <TableCell>{c.from_raw || "—"}</TableCell>
                          <TableCell>{money(c.purchase_price)}</TableCell>
                          <TableCell className="whitespace-nowrap">{c.purchase_date || "—"}</TableCell>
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
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold text-muted-foreground">Paid in the last 30 days · {countOf(recent.length, shown.recentAll.length)}</CardTitle>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">{filtered && shown.recentAll.length > 0 ? "No car on this list matches." : "None yet."}</p>
          ) : (
            <Paged rows={recent} size={50} resetKey={pageKey}>
              {(page) => (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <SortHead k="vin" label="VIN" sort={recentSort.sort} onSort={recentSort.toggle} />
                      <SortHead k="stock" label="Stock" sort={recentSort.sort} onSort={recentSort.toggle} />
                      <SortHead k="channel" label="Channel" sort={recentSort.sort} onSort={recentSort.toggle} />
                      <SortHead k="from" label="Bought from" sort={recentSort.sort} onSort={recentSort.toggle} />
                      <SortHead k="price" label="Price" sort={recentSort.sort} onSort={recentSort.toggle} />
                      <SortHead k="bought" label="Bought" sort={recentSort.sort} onSort={recentSort.toggle} />
                      <SortHead k="paid" label="Paid" sort={recentSort.sort} onSort={recentSort.toggle} />
                      <SortHead k="by" label="Set by" sort={recentSort.sort} onSort={recentSort.toggle} />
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
                        <TableCell>{c.from_raw || "—"}</TableCell>
                        <TableCell>{money(c.purchase_price)}</TableCell>
                        <TableCell className="whitespace-nowrap">{c.purchase_date || "—"}</TableCell>
                        <TableCell className="whitespace-nowrap">{c.paid_for_at || "—"}</TableCell>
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
