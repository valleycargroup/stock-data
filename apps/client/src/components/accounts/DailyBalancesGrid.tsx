import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import type { DailyBalances } from "@/lib/dailyBalancesApi";

// Darren's "Daily balances" fold (17 Sept Accounts tab): one row per day, one column per account,
// newest first. A dash is "no figure sent that day", never a zero.

// a negative balance is written "−$123,543", the way the CFAS interest card beside it writes a fall
const money = (n: number) => `${Math.round(n) < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString()}`;
const FIRST = 14;

const DailyBalancesGrid = ({ data }: { data: DailyBalances }) => {
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? data.grid : data.grid.slice(0, FIRST);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-sm font-semibold text-muted-foreground">
          Daily balances ({data.daysOfBalances} day{data.daysOfBalances === 1 ? "" : "s"}, newest first)
        </CardTitle>
        {data.grid.length > FIRST && (
          <Button variant="ghost" size="sm" onClick={() => setShowAll((s) => !s)}>
            {showAll ? `Show the last ${FIRST}` : `Show all ${data.grid.length}`}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {data.grid.length === 0 ? (
          <p className="text-sm text-muted-foreground">No balances have been loaded. Use Import CFAS_BALANCES.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="sticky left-0 bg-background">Date</TableHead>
                  {data.columns.map((c) => (
                    <TableHead key={c.account} className="whitespace-nowrap text-right">
                      <div>{c.account}</div>
                      <div className="text-[10px] font-normal uppercase text-muted-foreground">
                        {c.isDeposit ? "deposit · not cash" : c.purpose || "not in the register"}
                      </div>
                    </TableHead>
                  ))}
                  <TableHead className="whitespace-nowrap text-right">Cash on hand</TableHead>
                  <TableHead className="whitespace-nowrap text-right">Total sent</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.date}>
                    <TableCell className="sticky left-0 whitespace-nowrap bg-background font-medium">{r.date}</TableCell>
                    {data.columns.map((c) => {
                      const v = r.cells[c.account];
                      return (
                        <TableCell
                          key={c.account}
                          className={`whitespace-nowrap text-right tabular-nums ${
                            v === null ? "text-muted-foreground" : v < 0 ? "text-destructive" : c.isDeposit ? "text-muted-foreground" : ""
                          }`}
                        >
                          {v === null ? "—" : money(v)}
                        </TableCell>
                      );
                    })}
                    <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">{money(r.cashOnHand)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums text-muted-foreground">{money(r.totalSent)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          A dash means no figure was sent for that account that day, not a zero balance. Cash on hand leaves the deposit lines out
          (money landing in accounts already counted); Total sent is every figure in that day's file, so it adds up to what
          Michelle sent. Below-zero balances are in red, as they came in.
        </p>
      </CardContent>
    </Card>
  );
};

export default DailyBalancesGrid;
