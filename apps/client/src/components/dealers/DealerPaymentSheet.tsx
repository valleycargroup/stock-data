import PaymentSheet, { type Column } from "@/components/PaymentSheet";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";
import { dealerSheetApi, type DealerPaymentRow } from "@/lib/paymentSheetApi";

// Dealers > Sheet view: every car sold, where accounts payable sets the day the dealer paid us
const COLUMNS: Column<DealerPaymentRow>[] = [
  { key: "dealer", label: "Dealer", cell: (r) => r.dealer || "—" },
  { key: "sold", label: "Sold", cell: (r) => <span className="whitespace-nowrap tabular-nums">{r.sale_date || "—"}</span> },
  { key: "amount", label: "Sale price", right: true, cell: (r) => r.amount.toLocaleString("en-US", { style: "currency", currency: "USD" }) },
  { key: "delivered", label: "Delivered", cell: (r) => <span className="whitespace-nowrap tabular-nums">{r.delivered_at || "—"}</span> },
  { key: "title", label: "Title", cell: (r) => (r.title_gone ? "Sent" : "—") },
  { key: "days", label: "Days owed", right: true, cell: (r) => (r.days === null ? "—" : <span className={r.days > 30 ? "text-destructive" : undefined}>{r.days}</span>) },
];
const SELECTS = [
  {
    param: "paid", label: "Paid", start: "no",
    options: [
      { value: "no", label: "Dealer has not paid" },
      { value: "over30", label: "Owed over 30 days" },
      { value: "yes", label: "Dealer paid" },
      { value: "", label: "Every car sold" },
    ],
  },
];

export default function DealerPaymentSheet({ onSaved }: { onSaved: () => void }) {
  const { user } = useAuth();
  return (
    <PaymentSheet
      name="dealers"
      api={dealerSheetApi}
      canPay={can(user, "dealers.payments")}
      hasCheck={false}
      columns={COLUMNS}
      one="car"
      find="Stock #, VIN or dealer"
      choice={{ param: "dealer", all: "Every dealer" }}
      selects={SELECTS}
      paidLabel="Dealer paid us"
      tickHint="One payment for several cars? Tick them, then set the day once."
      foot="Once a car is delivered and the dealer has paid, its buyer's and seller's commission can go on the next pay run. Only the day the dealer paid can be changed here. Nothing is sent to QuickBooks."
      onSaved={onSaved}
    />
  );
}
