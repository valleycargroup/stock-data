import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import StatTile from "@/components/dashboard/StatTile";
import type { CfasFill, CfasInterest } from "@/lib/api";

function money(v: number): string {
  return `$${Math.round(v).toLocaleString()}`;
}

function cents(v: number): string {
  return `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function signed(v: number): string {
  return `${v < 0 ? "−" : "+"}${money(Math.abs(v))}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthLabel(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]} ${year}`;
}

const STATE_LABEL: Record<string, string> = {
  reported: "",
  carried: "no file that day",
  unknown: "no balance known yet",
};

const DAYS_SHOWN = 14;

const FillTable = ({ title, dateLabel, fills }: { title: string; dateLabel: string; fills: CfasFill[] }) => (
  <Card>
    <CardHeader>
      <CardTitle className="text-sm font-semibold text-muted-foreground">{title}</CardTitle>
    </CardHeader>
    <CardContent>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Stock #</TableHead>
            <TableHead>{dateLabel}</TableHead>
            <TableHead>Amount</TableHead>
            <TableHead>How</TableHead>
            <TableHead>Source</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {fills.map((f) => (
            <TableRow key={`${f.stock}-${f.date}`}>
              <TableCell className="font-medium">{f.stock || f.vin}</TableCell>
              <TableCell>{f.date}</TableCell>
              <TableCell>{money(f.amount)}</TableCell>
              <TableCell>{f.how ?? "—"}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{f.source ?? "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </CardContent>
  </Card>
);

// The 13%-a-year interest ledger on the CFAS facility. Every figure comes
// from the server (lib/cfasInterest.ts holds the rules); this only lays it
// out. What it names - days without a balance, cash the cars do not
// explain, cars a register filled in - is named so somebody fixes the
// source, so none of it is hidden when it is inconvenient.
const CfasInterestPanel = ({ ledger }: { ledger: CfasInterest }) => {
  const [showAllDays, setShowAllDays] = useState(false);

  if (!ledger.live) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">CFAS interest</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          Nothing to show yet. The ledger starts {ledger.start} and needs the CFAS balances or the stock book loaded
          from that date on.
        </CardContent>
      </Card>
    );
  }

  const current = ledger.months[ledger.months.length - 1];
  const days = showAllDays ? ledger.daily : ledger.daily.slice(-DAYS_SHOWN);
  const incomplete = ledger.unknownDays > 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-semibold">CFAS interest</h2>
        <p className="text-sm text-muted-foreground">
          {Math.round(ledger.rate * 100)}% a year, charged each day on everything inside the facility: cash in the
          CFAS accounts plus cars CFAS funded and has not been paid back on. From {ledger.start} through{" "}
          {ledger.through}. A car joins the day after it is funded and leaves the day after it is paid for, because
          bank balances are start-of-day.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatTile
          label={`Interest, ${monthLabel(current.month)}`}
          value={cents(current.interest)}
          sublabel={`${current.days} of ${current.daysInMonth} days${incomplete ? " · incomplete" : ""}`}
        />
        <StatTile label="In the facility today" value={money(ledger.base)} sublabel={`as of ${ledger.through}`} />
        <StatTile label="Out in cars" value={money(ledger.base - ledger.cash)} sublabel={`${ledger.openCars} cars not paid back`} />
        <StatTile label="CFAS cash" value={money(ledger.cash)} sublabel="in the CFAS accounts" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">By month</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Month</TableHead>
                <TableHead>Days</TableHead>
                <TableHead>Average in facility</TableHead>
                <TableHead>Opened</TableHead>
                <TableHead>Closed</TableHead>
                <TableHead>Peak</TableHead>
                <TableHead>Cars funded</TableHead>
                <TableHead>Interest</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ledger.months.map((m) => (
                <TableRow key={m.month}>
                  <TableCell className="font-medium">{monthLabel(m.month)}</TableCell>
                  <TableCell>
                    {m.days} of {m.daysInMonth}
                    {m.daysWithoutBalance > 0 && (
                      <span className="ml-2 text-xs text-muted-foreground">{m.daysWithoutBalance} without a balance file</span>
                    )}
                  </TableCell>
                  <TableCell>{money(m.avgBase)}</TableCell>
                  <TableCell>{money(m.open)}</TableCell>
                  <TableCell>{money(m.close)}</TableCell>
                  <TableCell>{money(m.peak)}</TableCell>
                  <TableCell>
                    {m.draws} · {money(m.drawAmount)}
                  </TableCell>
                  <TableCell className="font-medium">{cents(m.interest)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {incomplete && (
            <p className="mt-3 text-xs text-destructive">
              {ledger.unknownDays} day{ledger.unknownDays === 1 ? "" : "s"} at the start had no CFAS balance to read,
              so the cash side is missing for them and the interest is understated.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">
            Cash moved and the cars do not explain it ({ledger.swings.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">
            Between one reported balance and the next, CFAS cash should move by what was paid back plus any money put
            in. Anything over $1,000 left over is listed. A rise usually means a car was paid back and nobody keyed
            it; a fall means money left the facility, often a car funded by wire that is not flagged CFAS yet. Cars
            funded are shown for context only: the facility often pays the seller direct. Nothing is adjusted.
          </p>
          {ledger.swings.length === 0 ? (
            <p className="text-sm text-muted-foreground">Every cash movement is explained.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Between</TableHead>
                  <TableHead>Cash moved</TableHead>
                  <TableHead>Paid back</TableHead>
                  <TableHead>Money put in</TableHead>
                  <TableHead>Unexplained</TableHead>
                  <TableHead>Cars funded in between</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ledger.swings.map((s) => (
                  <TableRow key={s.date}>
                    <TableCell className="font-medium">
                      {s.since} → {s.date}
                    </TableCell>
                    <TableCell>{signed(s.cashChange)}</TableCell>
                    <TableCell>{s.repaid ? money(s.repaid) : "—"}</TableCell>
                    <TableCell>{s.capital ? signed(s.capital) : "—"}</TableCell>
                    <TableCell className="font-medium text-destructive">{signed(s.unexplained)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {s.drawn ? `${money(s.drawn)} · ${s.drawnCars.length} car${s.drawnCars.length === 1 ? "" : "s"}` : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {ledger.fundedFromRegister.length > 0 && (
        <FillTable
          title={`Funded by CFAS per the register, not flagged in the book (${ledger.fundedFromRegister.length})`}
          dateLabel="Funded"
          fills={ledger.fundedFromRegister}
        />
      )}
      {ledger.settledFromRegister.length > 0 && (
        <FillTable
          title={`Paid back per the register, no paid-for date in the book (${ledger.settledFromRegister.length})`}
          dateLabel="Paid back"
          fills={ledger.settledFromRegister}
        />
      )}

      {ledger.capital.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold text-muted-foreground">Money put into or taken out of the facility</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>Note</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ledger.capital.map((c, i) => (
                  <TableRow key={`${c.date}-${i}`}>
                    <TableCell>{c.date}</TableCell>
                    <TableCell>{signed(c.amount)}</TableCell>
                    <TableCell>{c.account ?? "—"}</TableCell>
                    <TableCell>{c.who ?? "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{c.note ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-semibold text-muted-foreground">
            Day by day{showAllDays ? "" : ` (last ${days.length})`}
          </CardTitle>
          {ledger.daily.length > DAYS_SHOWN && (
            <Button variant="ghost" size="sm" onClick={() => setShowAllDays((v) => !v)}>
              {showAllDays ? "Show fewer" : `Show all ${ledger.daily.length}`}
            </Button>
          )}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Day</TableHead>
                <TableHead>CFAS cash</TableHead>
                <TableHead>Out in cars</TableHead>
                <TableHead>In the facility</TableHead>
                <TableHead>Interest that day</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {days.map((d) => (
                <TableRow key={d.date}>
                  <TableCell className="font-medium">{d.date}</TableCell>
                  <TableCell>
                    {d.state === "unknown" ? "—" : money(d.cash)}
                    {d.state !== "reported" && (
                      <span className="ml-2 text-xs text-muted-foreground">
                        {STATE_LABEL[d.state]}
                        {d.carriedFrom ? `, taken from ${d.carriedFrom}` : ""}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>{money(d.inventory)}</TableCell>
                  <TableCell>{money(d.base)}</TableCell>
                  <TableCell>{cents(d.interest)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default CfasInterestPanel;
