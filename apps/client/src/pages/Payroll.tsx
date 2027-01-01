import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { can, payrollApi, type PayrollSummaryEntry } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { payrollRunsApi } from "@/lib/payrollRunsApi";
import PayRun from "@/components/payroll/PayRun";
import { HelpTerm } from "@/components/HelpTerm";
import { useSearchParams } from "react-router-dom";
import { Table2, Wallet } from "lucide-react";
import { PageTabs } from "@/components/PageTabs";
import CommissionSheet from "@/components/payroll/CommissionSheet";

const TABS = [
  { key: "run" as const, label: "Pay run", icon: Wallet },
  { key: "sheet" as const, label: "Sheet view", icon: Table2 },
];

function money(v: number): string {
  return `$${Math.round(v).toLocaleString()}`;
}

const Payroll = () => {
  const { toast } = useToast();
  const { user } = useAuth();
  const [rows, setRows] = useState<PayrollSummaryEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [access, setAccess] = useState<{ can_run_payroll: boolean; role: string } | null>(null);

  const loadSummary = useCallback(() => {
    payrollApi
      .summary()
      .then(setRows)
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load payroll summary",
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setIsLoading(false));
  }, [toast]);

  useEffect(() => {
    loadSummary();
    payrollRunsApi
      .access()
      .then(setAccess)
      .catch(() => setAccess({ can_run_payroll: false, role: "" }));
  }, [toast, loadSummary]);

  // the sheet shows what everyone is paid: not for someone who sees only their own row
  const [params, setParams] = useSearchParams();
  const hasSheet = can(user, "payroll.view") && !can(user, "payroll.own_row_only");
  const onSheet = hasSheet && params.get("view") === "sheet";

  const totals = rows.reduce(
    (acc, r) => ({
      earned: acc.earned + r.earned,
      paid: acc.paid + r.paid,
      due: acc.due + r.due,
      waiting: acc.waiting + r.waiting,
    }),
    { earned: 0, paid: 0, due: 0, waiting: 0 },
  );

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Payroll</h1>
      {hasSheet && <PageTabs tabs={TABS} open={onSheet ? "sheet" : "run"} onOpen={(k) => setParams(k === "sheet" ? { view: "sheet" } : {})} />}
      {onSheet && <CommissionSheet onSaved={loadSummary} />}
      {!onSheet && (
      <>
      <p className="text-sm text-muted-foreground">
        Earned / paid / due / waiting per person. Each car pays in its lane: wholesale cars once delivered and the buying dealer has paid; Buy Center cars once we have paid for the car. Retail has no data in the book yet.
      </p>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {(
          [
            ["Earned", totals.earned],
            ["Paid", totals.paid],
            ["Due", totals.due],
            ["Waiting", totals.waiting],
          ] as const
        ).map(([label, value]) => (
          <Card key={label}>
            <CardContent className="p-4">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground"><HelpTerm text={label} /></div>
              <div className="mt-1 text-2xl font-semibold">{money(value)}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">By person</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Earned</TableHead>
                <TableHead>Paid</TableHead>
                <TableHead>Due</TableHead>
                <TableHead>Waiting</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading &&
                Array.from({ length: 8 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 5 }).map((__, j) => (
                      <TableCell key={j}>
                        <Skeleton className="h-4 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              {!isLoading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground">
                    No commission data yet.
                  </TableCell>
                </TableRow>
              )}
              {!isLoading &&
                rows.map((row) => (
                  <TableRow key={row.staff_id}>
                    <TableCell className="font-medium">{row.staff_id}</TableCell>
                    <TableCell>{money(row.earned)}</TableCell>
                    <TableCell>{money(row.paid)}</TableCell>
                    <TableCell>{money(row.due)}</TableCell>
                    <TableCell className="text-muted-foreground">{money(row.waiting)}</TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {access?.can_run_payroll && <PayRun onPaid={loadSummary} />}
      {/* someone who sees everyone's payroll but cannot run it is told how to get it */}
      {access && !access.can_run_payroll && can(user, "payroll.view") && !can(user, "payroll.own_row_only") && (
        <Card>
          <CardContent className="p-4 text-sm text-muted-foreground">
            Pay runs need their own permission, Open and close pay runs. Ask Tech Support to give it to you (Settings &gt; Access).
          </CardContent>
        </Card>
      )}
      </>
      )}
    </div>
  );
};

export default Payroll;
