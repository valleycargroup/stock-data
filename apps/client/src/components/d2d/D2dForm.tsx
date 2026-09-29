import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { d2dApi, type D2dDeal } from "@/lib/api";

const optionalTrimmedString = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}, z.string().optional());

const optionalNumber = z.preprocess((value) => {
  if (value === "" || value === null || value === undefined) return undefined;
  const num = Number(value);
  return Number.isNaN(num) ? value : num;
}, z.number().optional());

const d2dFormSchema = z.object({
  vin: z.string().trim().min(1, "VIN is required"),
  stock_number: optionalTrimmedString,
  enter_date: optionalTrimmedString,
  sale_date: optionalTrimmedString,
  seller: optionalTrimmedString,
  sold_to: optionalTrimmedString,
  vehicle_price: optionalNumber,
  sale_fee: optionalNumber,
  buy_fee: optionalNumber,
  gross: optionalNumber,
  net: optionalNumber,
  goodwill: optionalNumber,
});

type D2dFormSchema = z.infer<typeof d2dFormSchema>;

function toFormValues(d: D2dDeal): D2dFormSchema {
  return {
    vin: d.vin,
    stock_number: d.stock_number ?? undefined,
    enter_date: d.enter_date?.slice(0, 10) ?? undefined,
    sale_date: d.sale_date?.slice(0, 10) ?? undefined,
    seller: d.seller ?? undefined,
    sold_to: d.sold_to ?? undefined,
    vehicle_price: d.vehicle_price !== null ? Number(d.vehicle_price) : undefined,
    sale_fee: d.sale_fee !== null ? Number(d.sale_fee) : undefined,
    buy_fee: d.buy_fee !== null ? Number(d.buy_fee) : undefined,
    gross: d.gross !== null ? Number(d.gross) : undefined,
    net: d.net !== null ? Number(d.net) : undefined,
    goodwill: d.goodwill !== null ? Number(d.goodwill) : undefined,
  };
}

interface D2dFormProps {
  mode: "create" | "edit";
  deal?: D2dDeal;
}

const D2dForm = ({ mode, deal }: D2dFormProps) => {
  const navigate = useNavigate();
  const { toast } = useToast();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<D2dFormSchema>({
    resolver: zodResolver(d2dFormSchema),
    defaultValues: deal ? toFormValues(deal) : undefined,
  });

  const onSubmit = async (values: D2dFormSchema) => {
    try {
      if (mode === "create") {
        const created = await d2dApi.create(values);
        toast({ title: "Deal created" });
        navigate(`/d2d/${created.id}`);
      } else if (deal) {
        await d2dApi.update(deal.id, values);
        toast({ title: "Deal updated" });
        navigate(`/d2d/${deal.id}`);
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
    <form onSubmit={handleSubmit(onSubmit)} className="flex max-w-2xl flex-col gap-6">
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="vin">VIN</Label>
          <Input id="vin" {...register("vin")} disabled={mode === "edit"} />
          {errors.vin && <span className="text-xs text-destructive">{errors.vin.message}</span>}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="stock_number">Stock #</Label>
          <Input id="stock_number" {...register("stock_number")} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="seller">Seller</Label>
          <Input id="seller" {...register("seller")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sold_to">Sold to</Label>
          <Input id="sold_to" {...register("sold_to")} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="enter_date">Enter date</Label>
          <Input id="enter_date" type="date" {...register("enter_date")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sale_date">Sale date</Label>
          <Input id="sale_date" type="date" {...register("sale_date")} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="vehicle_price">Vehicle price</Label>
          <Input id="vehicle_price" type="number" step="0.01" {...register("vehicle_price")} />
        </div>
        <div />

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sale_fee">Sale fee</Label>
          <Input id="sale_fee" type="number" step="0.01" {...register("sale_fee")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="buy_fee">Buy fee</Label>
          <Input id="buy_fee" type="number" step="0.01" {...register("buy_fee")} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="gross">Gross</Label>
          <Input id="gross" type="number" step="0.01" {...register("gross")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="net">Net</Label>
          <Input id="net" type="number" step="0.01" {...register("net")} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="goodwill">Goodwill</Label>
          <Input id="goodwill" type="number" step="0.01" {...register("goodwill")} />
        </div>
      </div>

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
