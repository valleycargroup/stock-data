import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { testingFiguresApi, type FigureRow } from "@/lib/testingApi";
import type { ScenarioId } from "@/testing/testPlan";

// "Before and now": the headline figures saved when the test data was created, next to today's, with the
// change. Steps that say "Sales up by 4" are checked here, so nobody has to write numbers down first.

const fmt = (n: number, money: boolean) => (money ? `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}` : n.toLocaleString());

const FiguresCard = ({ scenario, label, version }: { scenario: ScenarioId; label: string; version: number }) => {
  const [data, setData] = useState<{ createdAt: string | null; rows: FigureRow[] } | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    testingFiguresApi.get(scenario).then(setData).catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  };
  useEffect(load, [scenario, version]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return null;
  const haveBefore = data.rows.some((r) => r.before !== null);
  const rows = all ? data.rows : data.rows.filter((r) => r.before === null || r.before !== r.now);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">Before and now: {label}</CardTitle>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setAll(!all)}>
            {all ? "Only what changed" : "Show every figure"}
          </Button>
          <Button size="sm" variant="outline" onClick={load}>
            Refresh
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <p className="text-xs text-muted-foreground">
          {haveBefore
            ? `"Before" was saved when this test data was created${data.createdAt ? ` (${new Date(data.createdAt).toLocaleString()})` : ""}. Use the Change column for steps that say "up by". Press Refresh after a Pull now.`
            : "This test data was created before figures were saved. Clear it and create it again to get a Before column."}
        </p>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing has changed yet. If the step needs a feed, press Pull now, then Refresh.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Where</TableHead>
                <TableHead>Figure</TableHead>
                <TableHead className="text-right">Before</TableHead>
                <TableHead className="text-right">Now</TableHead>
                <TableHead className="text-right">Change</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const change = r.before === null ? null : Math.round((r.now - r.before) * 100) / 100;
                return (
                  <TableRow key={`${r.group}|${r.label}`}>
                    <TableCell className="text-muted-foreground">{r.group}</TableCell>
                    <TableCell>{r.label}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.before === null ? "—" : fmt(r.before, r.money)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(r.now, r.money)}</TableCell>
                    <TableCell className={`text-right font-semibold tabular-nums ${change ? "text-primary" : "text-muted-foreground"}`}>
                      {change === null ? "—" : `${change > 0 ? "+" : ""}${fmt(change, r.money)}`}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
};

export default FiguresCard;
