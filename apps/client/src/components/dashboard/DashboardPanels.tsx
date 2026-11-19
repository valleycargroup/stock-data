import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import StatTile from "@/components/dashboard/StatTile";
import type { CarsTarget } from "@/components/dashboard/CarsBehindDialog";
import { dashboardPanelsApi, type DashboardPanels as Panels, type DashRoll } from "@/lib/api";
import { bookConfigNow, locationLabel } from "@/lib/bookConfig";

// a market's label from Settings > Book setup (set up as the name itself)
const marketShown = (k: string) => locationLabel(bookConfigNow(), k);

// The rest of Darren's "Main" tab, rebuilt 2026-11-10: channel and market, month by month with a
// breakdown, money on the street, pipeline, buy fees, kicks and buybacks, and D2D. Every number that is a
// set of cars opens the list of those cars.

const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString()}`;
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });

// Kicks and buybacks: which dealers, most first (the top five, then "and N more")
function DealerCounts({ title, rows }: { title: string; rows: { dealer: string; count: number }[] }) {
  const top = rows.slice(0, 5);
  const rest = rows.length - top.length;
  return (
    <div>
      <div className="text-xs text-muted-foreground">{title}</div>
      {top.length === 0 ? (
        <div className="text-xs text-muted-foreground">None</div>
      ) : (
        <ul className="text-xs">
          {top.map((r) => (
            <li key={r.dealer} className="flex justify-between gap-2">
              <span className="truncate" title={r.dealer}>{r.dealer}</span>
              <span className="tabular-nums">{r.count}</span>
            </li>
          ))}
          {rest > 0 && <li className="text-muted-foreground">and {rest} more</li>}
        </ul>
      )}
    </div>
  );
}

function RollTable({ rows, label, onPick, show = (k) => k }: { rows: DashRoll[]; label: string; onPick?: (key: string) => void; show?: (key: string) => string }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{label}</TableHead>
          <TableHead className="text-right">Units</TableHead>
          <TableHead className="text-right">Revenue</TableHead>
          <TableHead className="text-right">Gross</TableHead>
          <TableHead className="text-right">GPU</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key}>
            <TableCell className="font-medium">
              {onPick ? (
                <button type="button" className="text-primary hover:underline" onClick={() => onPick(r.key)}>
                  {show(r.key)}
                </button>
              ) : (
                show(r.key)
              )}
            </TableCell>
            <TableCell className="text-right tabular-nums">{r.units.toLocaleString()}</TableCell>
            <TableCell className="text-right tabular-nums">{money(r.revenue)}</TableCell>
            <TableCell className={`text-right tabular-nums ${r.gross < 0 ? "text-destructive" : ""}`}>{money(r.gross)}</TableCell>
            <TableCell className={`text-right tabular-nums ${r.gpu < 0 ? "text-destructive" : ""}`}>{money(r.gpu)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

const DashboardPanels = ({ year, show }: { year: number; show: (t: CarsTarget) => void }) => {
  const [data, setData] = useState<Panels | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setMonth(null);
    dashboardPanelsApi.panels(year).then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, [year]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return <Skeleton className="h-64 w-full" />;
  const picked = data.months.find((m) => m.month === month) || null;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Money on the street</CardTitle>
          <CardDescription>Today, whatever year is picked. Click a tile for its cars.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatTile label="Unsold — we own it" value={data.street.unsold.units.toLocaleString()} sublabel={`${money(data.street.unsold.amount)} at cost`} onClick={() => show({ set: "unsold", title: "Unsold — we own it" })} />
          <StatTile label="Owed to us" value={data.street.owed.units.toLocaleString()} sublabel={`${money(data.street.owed.amount)} sold, not paid`} onClick={() => show({ set: "owed", title: "Sold, the dealer hasn't paid" })} />
          <StatTile label="Owed over 30 days" value={data.street.owed30.units.toLocaleString()} sublabel={money(data.street.owed30.amount)} negative={data.street.owed30.units > 0} onClick={() => show({ set: "owed30", title: "Owed for more than 30 days" })} />
          <StatTile label="Fully exposed" value={data.street.exposed.units.toLocaleString()} sublabel={`${money(data.street.exposed.amount)} car and title gone`} negative={data.street.exposed.units > 0} onClick={() => show({ set: "exposed", title: "Fully exposed: delivered, title gone, not paid" })} />
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">By channel</CardTitle>
            <CardDescription>Sales in {year}. Click a channel for its cars.</CardDescription>
          </CardHeader>
          <CardContent>
            <RollTable rows={data.byChannel} label="Channel" onPick={(k) => show({ set: `channel:${k}`, title: `${k} sales in ${year}` })} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">By market</CardTitle>
            <CardDescription>Sales in {year}.</CardDescription>
          </CardHeader>
          <CardContent>
            <RollTable rows={data.byMarket} label="Market" show={marketShown} onPick={(k) => show({ set: `market:${k}`, title: `${marketShown(k)} sales in ${year}` })} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Month by month</CardTitle>
          <CardDescription>Click a month for its breakdown by channel and market.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Month</TableHead>
                <TableHead className="text-right">Units</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">GPU</TableHead>
                <TableHead className="text-right">Buy fees</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.months.map((m) => (
                <TableRow key={m.month} className={m.month === month ? "bg-muted" : ""}>
                  <TableCell className="font-medium">
                    <button type="button" className="text-primary hover:underline" onClick={() => setMonth(m.month === month ? null : m.month)}>
                      {monthName(m.month)}
                    </button>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{m.units.toLocaleString()}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(m.gross)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(m.units ? m.gross / m.units : 0)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(m.buyFees)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {picked && (
            <div className="flex flex-col gap-3 rounded-md border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{monthName(picked.month)} {year}</span>
                <button type="button" className="text-sm text-primary hover:underline" onClick={() => show({ set: `month:${picked.month}`, title: `Sales in ${monthName(picked.month)} ${year}` })}>
                  See the {picked.units} cars
                </button>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <RollTable rows={picked.byChannel} label="Channel" />
                <RollTable rows={picked.byMarket} label="Market" show={marketShown} />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Pipeline</CardTitle>
          <CardDescription>Unsold cars by market and age. Age counts from the purchase date until the book holds Darren's ENTER DATE. Click a number for its cars.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Market</TableHead>
                <TableHead className="text-right">Unsold</TableHead>
                <TableHead className="text-right">0–30 days</TableHead>
                <TableHead className="text-right">31–60 days</TableHead>
                <TableHead className="text-right">Over 60 days</TableHead>
                <TableHead className="text-right">Cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.pipeline.map((p) => (
                <TableRow key={p.location}>
                  <TableCell className="font-medium">{marketShown(p.location)}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.units}</TableCell>
                  {(["0-30", "31-60", "60+"] as const).map((b) => (
                    <TableCell key={b} className={`text-right tabular-nums ${b === "60+" && p[b] > 0 ? "text-destructive" : ""}`}>
                      {p[b] ? (
                        <button type="button" className="hover:underline" onClick={() => show({ set: `age:${p.location}:${b}`, title: `${p.location}: unsold ${b === "60+" ? "over 60" : b} days` })}>
                          {p[b]}
                        </button>
                      ) : (
                        0
                      )}
                    </TableCell>
                  ))}
                  <TableCell className="text-right tabular-nums">{money(p.cost)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">Buy fees</CardTitle>
            <CardDescription>On {year}'s sales. Collected = the dealer has paid.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <div className="grid grid-cols-3 gap-2">
              <div><div className="text-xs text-muted-foreground">Charged</div><div className="text-lg font-semibold">{money(data.buyFees.charged)}</div></div>
              <div><div className="text-xs text-muted-foreground">Collected</div><div className="text-lg font-semibold">{money(data.buyFees.collected)}</div></div>
              <div><div className="text-xs text-muted-foreground">Owed</div><div className="text-lg font-semibold">{money(data.buyFees.owed)}</div></div>
            </div>
            <div className="text-xs text-muted-foreground">Tiers ({data.buyFees.carsWithFee.toLocaleString()} cars with a fee)</div>
            <div className="flex flex-wrap gap-2">
              {data.buyFees.tiers.map((t) => (
                <button key={t.fee} type="button" className="rounded-full border px-2.5 py-0.5 text-xs hover:border-primary" onClick={() => show({ set: `buyfee:${t.fee}`, title: `${year} sales with a ${money(t.fee)} buy fee` })}>
                  {money(t.fee)} × {t.count.toLocaleString()}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">Kicks and buybacks</CardTitle>
            <CardDescription>In {year}. Kicks come from Fleet Command; each buyback is counted by its BB record (the VIN with BB on the end).</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2 text-sm">
            <div><div className="text-xs text-muted-foreground">Kicks</div><div className="text-lg font-semibold">{data.kicks}</div></div>
            <div><div className="text-xs text-muted-foreground">Buybacks</div><div className="text-lg font-semibold">{data.buybacks}</div></div>
            <DealerCounts title="Kicked by" rows={data.kickedBy ?? []} />
            <DealerCounts title="Bought back from" rows={data.boughtBackFrom ?? []} />
            <p className="col-span-2 text-xs text-muted-foreground"><Link className="text-primary hover:underline" to="/fleet-command">Fleet Command</Link> lists each car that came back.</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">Dealer to dealer</CardTitle>
            <CardDescription>Deals sold in {year}.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2 text-sm">
            <div><div className="text-xs text-muted-foreground">Deals</div><div className="text-lg font-semibold">{data.d2d.deals}</div></div>
            <div><div className="text-xs text-muted-foreground">Sale fees</div><div className="text-lg font-semibold">{money(data.d2d.saleFees)}</div></div>
            <div><div className="text-xs text-muted-foreground">Buy fees</div><div className="text-lg font-semibold">{money(data.d2d.buyFees)}</div></div>
            <div><div className="text-xs text-muted-foreground">Goodwill</div><div className="text-lg font-semibold">{money(data.d2d.goodwill)}</div></div>
            <p className="col-span-2 text-xs text-muted-foreground"><Link className="text-primary hover:underline" to="/d2d">Dealer to Dealer</Link> has every deal.</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default DashboardPanels;
