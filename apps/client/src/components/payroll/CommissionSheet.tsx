import { useState } from "react";
import { Button } from "@/components/ui/button";
import PaymentSheet, { type Column } from "@/components/PaymentSheet";
import ReasonDialog from "@/components/ReasonDialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";
import { commissionSheetApi, type CommissionRow } from "@/lib/paymentSheetApi";

// Payroll > Sheet view: every commission line, where accounts payable types the check number and paid date
const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

const SELECTS = [
  {
    param: "paid", label: "Paid", start: "no",
    options: [
      { value: "no", label: "Not paid" },
      { value: "ready", label: "Ready to pay" },
      { value: "waiting", label: "Waiting" },
      { value: "held", label: "Needs a check" },
      { value: "yes", label: "Paid" },
      { value: "", label: "Paid and not paid" },
    ],
  },
  {
    param: "type", label: "Job", start: "",
    options: [
      { value: "", label: "Every job" },
      { value: "wholesale_buyer", label: "Buyer" },
      { value: "wholesale_seller", label: "Seller" },
      { value: "bc_buyer", label: "Buy Center" },
    ],
  },
];

export default function CommissionSheet({ onSaved }: { onSaved: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const canPay = can(user, "payroll.payments");
  const [asking, setAsking] = useState<{ row: CommissionRow; replace: (rows: CommissionRow[]) => void } | null>(null);
  const [busy, setBusy] = useState(false);

  const columns: Column<CommissionRow>[] = [
    { key: "person", label: "Person", cell: (r) => r.person },
    { key: "role", label: "Job", cell: (r) => r.role },
    { key: "sold", label: "Sold", cell: (r) => <span className="whitespace-nowrap tabular-nums">{r.sale_date || "—"}</span> },
    { key: "amount", label: "Amount", right: true, cell: (r) => money(r.amount) },
    {
      key: "status", label: "Where it stands",
      cell: (r, replace, entering) => (
        <span className={r.held ? "text-destructive" : r.status === "ready" ? "font-medium" : "text-muted-foreground"}>
          {r.note}
          {r.held && entering && (
            <Button size="sm" variant="outline" className="ml-2 h-7" onClick={() => setAsking({ row: r, replace })}>
              Still owed
            </Button>
          )}
        </span>
      ),
    },
  ];

  async function stillOwed(reason: string) {
    if (!asking) return;
    setBusy(true);
    try {
      asking.replace(await commissionSheetApi.stillOwed(asking.row.id, reason));
      setAsking(null);
      toast({ title: "Saved", description: "It can go on the next pay run" });
      onSaved();
    } catch (e) {
      toast({ variant: "destructive", title: "Not saved", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PaymentSheet
        name="payroll"
        api={commissionSheetApi}
        canPay={canPay}
        hasCheck
        columns={columns}
        one="line"
        find="Stock #, VIN, person or check"
        choice={{ param: "person", all: "Everyone" }}
        selects={SELECTS}
        paidLabel="Paid date"
        tickHint="One check for several cars? Tick them, then type the check number once."
        foot="For commission paid outside a pay run. A line marked paid here does not go on the next pay run, and what you type stays when a sheet is imported again. Who is owed and how much can't be changed here, and a line paid in a closed pay run is locked. Nothing is sent to QuickBooks."
        onSaved={onSaved}
      />
      {asking && (
        <ReasonDialog
          title={`Is ${money(asking.row.amount)} still owed to ${asking.row.person}?`}
          message={`${asking.row.note}. Saying it is still owed lets this line go on the next pay run. If it is already paid, cancel and type its check number and paid date instead.`}
          placeholder="e.g. the first check was for another car"
          busy={busy}
          onCancel={() => setAsking(null)}
          onSave={(why) => void stillOwed(why)}
        />
      )}
    </>
  );
}
