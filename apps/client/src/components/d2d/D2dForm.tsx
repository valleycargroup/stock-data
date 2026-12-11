import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { d2dBookApi, type D2dDealRecord, type D2dDealValues } from "@/lib/d2dBookApi";

// An emptied box is null, so a box cleared on purpose removes what was saved (it used to be left out of the
// save, and the old value stayed). Only changed boxes are sent on an edit (below), so untouched blanks stay
// the Auction feed's to fill.
const optionalTrimmedString = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}, z.string().nullable().optional());

const optionalNumber = z.preprocess((value) => {
  if (value === "" || value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isNaN(num) ? value : num;
}, z.number().nullable().optional());

const d2dFormSchema = z.object({
  vin: z.string().trim().min(1, "VIN is required"),
  stock_number: optionalTrimmedString,
  year: optionalTrimmedString,
  make: optionalTrimmedString,
  model: optionalTrimmedString,
  from_dealer: optionalTrimmedString,
  sold_to: optionalTrimmedString,
  buyer_rep: optionalTrimmedString,
  seller_rep: optionalTrimmedString,
  enter_date: optionalTrimmedString,
  sale_date: optionalTrimmedString,
  sale_paid_at: optionalTrimmedString,
  vehicle_price: optionalNumber,
  sale_fee: optionalNumber,
  buy_fee: optionalNumber,
  charged_trans: optionalNumber,
  trans_profit: optionalNumber,
  goodwill: optionalNumber,
  buyer_comm: optionalNumber,
  seller_comm: optionalNumber,
  buyer_comm_paid_at: optionalTrimmedString,
  seller_comm_paid_at: optionalTrimmedString,
  gross: optionalNumber,
  net: optionalNumber,
});

type D2dFormSchema = z.infer<typeof d2dFormSchema>;
type Key = keyof D2dFormSchema;

const n = (v: string | null) => (v !== null && v !== undefined ? Number(v) : undefined);
const s = (v: string | null) => v ?? undefined;
const d = (v: string | null) => v?.slice(0, 10) ?? undefined;

function toFormValues(r: D2dDealRecord): D2dFormSchema {
  return {
    vin: r.vin,
    stock_number: s(r.stock_number),
    year: s(r.year),
    make: s(r.make),
    model: s(r.model),
    // older rows keep the selling dealer (Auction) or the selling rep (sheet) in `seller`; the worked-out deal says which
    from_dealer: s(r.from_dealer) ?? r.worked?.from_dealer ?? undefined,
    sold_to: s(r.sold_to),
    buyer_rep: s(r.buyer_rep),
    seller_rep: s(r.seller_rep) ?? r.worked?.sold_by ?? undefined,
    enter_date: d(r.enter_date),
    sale_date: d(r.sale_date),
    sale_paid_at: d(r.sale_paid_at),
    vehicle_price: n(r.vehicle_price),
    sale_fee: n(r.sale_fee),
    buy_fee: n(r.buy_fee),
    charged_trans: n(r.charged_trans),
    trans_profit: n(r.trans_profit),
    goodwill: n(r.goodwill),
    buyer_comm: n(r.buyer_comm),
    seller_comm: n(r.seller_comm),
    buyer_comm_paid_at: d(r.buyer_comm_paid_at),
    seller_comm_paid_at: d(r.seller_comm_paid_at),
    gross: n(r.gross),
    net: n(r.net),
  };
}

interface D2dFormProps {
  mode: "create" | "edit";
  deal?: D2dDealRecord;
  onSaved?: () => void | Promise<void>; // edit: refresh the deal in place after a save
}

const FIELDS: { key: Key; label: string; type?: "date" | "number"; hint?: string; full?: boolean }[] = [
  { key: "vin", label: "VIN" },
  { key: "stock_number", label: "Stock #" },
  { key: "year", label: "Year" },
  { key: "make", label: "Make" },
  { key: "model", label: "Model" },
  { key: "vehicle_price", label: "Vehicle price", type: "number", hint: "a pass-through, not ours" },
  { key: "from_dealer", label: "From (dealer we took it from)", hint: "pays the sale fee" },
  { key: "sold_to", label: "Sold to (dealer we sold it to)", hint: "pays the buy fee" },
  { key: "buyer_rep", label: "Brought in by", hint: "paid on the sale fee" },
  { key: "seller_rep", label: "Sold by", hint: "paid on the buy fee" },
  { key: "enter_date", label: "Enter date", type: "date" },
  { key: "sale_date", label: "Sale date", type: "date" },
  { key: "sale_fee", label: "Sale fee", type: "number" },
  { key: "buy_fee", label: "Buy fee", type: "number" },
  { key: "charged_trans", label: "Transport charged", type: "number", hint: "blank when the dealer collected" },
  { key: "trans_profit", label: "Transport margin", type: "number", hint: "billed less what the carrier cost" },
  { key: "goodwill", label: "Goodwill", type: "number", hint: "given back to settle a complaint" },
  { key: "sale_paid_at", label: "Collected (sale paid date)", type: "date" },
  { key: "buyer_comm", label: "Brought-in commission", type: "number", hint: "blank = 10% of the sale fee" },
  { key: "buyer_comm_paid_at", label: "Brought-in commission paid", type: "date" },
  { key: "seller_comm", label: "Sold-by commission", type: "number", hint: "blank = 10% of the buy fee" },
  { key: "seller_comm_paid_at", label: "Sold-by commission paid", type: "date" },
  { key: "gross", label: "Gross as typed", type: "number", hint: "optional; the page works it out" },
  { key: "net", label: "Net as typed", type: "number", hint: "optional; the page works it out" },
];

const D2dForm = ({ mode, deal, onSaved }: D2dFormProps) => {
  const navigate = useNavigate();
  const { toast } = useToast();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<D2dFormSchema>({
    resolver: zodResolver(d2dFormSchema),
    defaultValues: deal ? toFormValues(deal) : undefined,
  });

  const onSubmit = async (values: D2dFormSchema) => {
    try {
      if (mode === "create") {
        const created = await d2dBookApi.create(values as D2dDealValues);
        toast({ title: "Deal created" });
        navigate(`/d2d/${created.id}`);
      } else if (deal) {
        // only what was changed is sent, so a field the Auction keeps up to date stays the Auction's
        const changed: Record<string, unknown> = {};
        (Object.keys(dirtyFields) as Key[]).forEach((k) => {
          if (k !== "vin" && values[k] !== undefined) changed[k] = values[k];
        });
        if (!Object.keys(changed).length) {
          toast({ title: "Nothing changed" });
          return;
        }
        await d2dBookApi.update(deal.id, changed as D2dDealValues);
        toast({ title: "Deal updated" });
        // refresh the deal in place; a full page reload (it used to be navigate(0)) wiped the toast
        await onSaved?.();
      }
    } catch (error) {
      toast({
        variant: "destructive",
        title: mode === "create" ? "Failed to create deal" : "Failed to update deal",
        description: error instanceof Error ? error.message : undefined,
      });
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex max-w-3xl flex-col gap-6">
      <div className="grid grid-cols-2 gap-4">
        {FIELDS.map((f) => (
          <div key={f.key} className="flex flex-col gap-1.5">
            <Label htmlFor={f.key}>{f.label}</Label>
            <Input id={f.key} type={f.type || "text"} step={f.type === "number" ? "0.01" : undefined} {...register(f.key)} disabled={f.key === "vin" && mode === "edit"} />
            {f.hint && <span className="text-[11px] text-muted-foreground">{f.hint}</span>}
            {errors[f.key] && <span className="text-xs text-destructive">{errors[f.key]?.message as string}</span>}
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">A blank box is left as it is when saving; a changed box becomes yours, and the Auction feed no longer updates it.</p>

      <div className="flex gap-3">
        <Button type="submit" disabled={isSubmitting}>
          {mode === "create" ? "Create deal" : "Save changes"}
        </Button>
        <Button type="button" variant="outline" onClick={() => navigate(-1)}>
          Cancel
        </Button>
      </div>
    </form>
  );
};

export default D2dForm;
