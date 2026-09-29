import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { titlesApi, type VehicleTitleInfo } from "@/lib/api";

const optionalTrimmedString = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}, z.string().optional());

// Exactly the fields the server's titleUpdateSchema accepts - the server
// strips anything else, so there's no point offering fields here it would
// silently drop.
const titleFormSchema = z.object({
  title_status: optionalTrimmedString,
  title_shipped_at: optionalTrimmedString,
  title_present_at: optionalTrimmedString,
  title_number: optionalTrimmedString,
  title_state: optionalTrimmedString,
  title_notes: optionalTrimmedString,
});

type TitleFormSchema = z.infer<typeof titleFormSchema>;

function toFormValues(v: VehicleTitleInfo): TitleFormSchema {
  return {
    title_status: v.title_status ?? undefined,
    title_shipped_at: v.title_shipped_at?.slice(0, 10) ?? undefined,
    title_present_at: v.title_present_at?.slice(0, 10) ?? undefined,
    title_number: v.title_number ?? undefined,
    title_state: v.title_state ?? undefined,
    title_notes: v.title_notes ?? undefined,
  };
}

const TitleDetail = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [vehicle, setVehicle] = useState<VehicleTitleInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const {
    register,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<TitleFormSchema>({ resolver: zodResolver(titleFormSchema) });

  useEffect(() => {
    if (!id) return;
    setIsLoading(true);
    titlesApi
      .get(id)
      .then((v) => {
        setVehicle(v);
        reset(toFormValues(v));
      })
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load vehicle",
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setIsLoading(false));
  }, [id, reset, toast]);

  const onSubmit = async (values: TitleFormSchema) => {
    if (!id) return;
    try {
      const updated = await titlesApi.update(id, values);
      setVehicle(updated);
      reset(toFormValues(updated));
      toast({ title: "Title info saved" });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Failed to save title info",
        description: error instanceof Error ? error.message : undefined,
      });
    }
  };

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full max-w-2xl" />
      </div>
    );
  }

  if (!vehicle) {
    return <p className="text-muted-foreground">Vehicle not found.</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">{vehicle.vin}</h1>
        <p className="text-sm text-muted-foreground">
          Stock #{vehicle.stock_number ?? "—"} · Sold {vehicle.sale_date?.slice(0, 10) ?? "—"}
        </p>
      </div>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Title information</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="title_status">Title status</Label>
                <Input id="title_status" {...register("title_status")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="title_number">Title number</Label>
                <Input id="title_number" {...register("title_number")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="title_state">Title state</Label>
                <Input id="title_state" {...register("title_state")} />
              </div>
              <div />
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="title_shipped_at">Title shipped (mark sent)</Label>
                <Input id="title_shipped_at" type="date" {...register("title_shipped_at")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="title_present_at">Title in house (mark received)</Label>
                <Input id="title_present_at" type="date" {...register("title_present_at")} />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="title_notes">Title notes</Label>
              <Textarea id="title_notes" rows={4} {...register("title_notes")} />
            </div>

            <div className="flex gap-3">
              <Button type="submit" disabled={isSubmitting}>
                Save changes
              </Button>
              <Button type="button" variant="outline" onClick={() => navigate(-1)}>
                Back
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
};

export default TitleDetail;
