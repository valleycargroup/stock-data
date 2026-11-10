import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { payrollRunsApi, type PayrollAccessUser } from "@/lib/payrollRunsApi";

// Payroll is its own permission on top of full admin (Darren, 8 Sept). Tech Support always has it; for each
// full admin it is switched on or off here. Without it a full admin sees the Payroll totals but can't open
// or close a pay run.
const PayrollAccessCard = () => {
  const { toast } = useToast();
  const [users, setUsers] = useState<PayrollAccessUser[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    payrollRunsApi
      .accessUsers()
      .then(setUsers)
      .catch((e) => toast({ variant: "destructive", title: "Failed to load payroll access", description: e instanceof Error ? e.message : undefined }));
  }, [toast]);
  useEffect(load, [load]);

  async function flip(u: PayrollAccessUser) {
    setBusy(u.id);
    try {
      await payrollRunsApi.setAccess(u.id, !u.payroll_access);
      toast({ title: "Saved", description: `${u.full_name || u.email}: payroll ${u.payroll_access ? "off" : "on"}` });
      load();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not save", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">Payroll access</CardTitle>
        <p className="text-sm text-muted-foreground">
          Who can open and close pay runs. Darren's rule: payroll needs its own permission on top of full admin. Tech Support always has it.
        </p>
      </CardHeader>
      <CardContent>
        {!users ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Payroll</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell>
                    {u.full_name || u.email}
                    <div className="text-xs text-muted-foreground">{u.email}</div>
                  </TableCell>
                  <TableCell>{u.role === "tech_support" ? "Tech Support" : "Full admin"}</TableCell>
                  <TableCell className={u.payroll_access ? "font-semibold text-green-700 dark:text-green-400" : "text-muted-foreground"}>{u.payroll_access ? "On" : "Off"}</TableCell>
                  <TableCell className="text-right">
                    {u.locked ? (
                      <span className="text-xs text-muted-foreground">always on</span>
                    ) : (
                      <Button size="sm" variant={u.payroll_access ? "outline" : "default"} disabled={busy === u.id} onClick={() => flip(u)}>
                        {u.payroll_access ? "Turn off" : "Turn on"}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
};

export default PayrollAccessCard;
