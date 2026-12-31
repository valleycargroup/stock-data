import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { titlesApi, TITLE_STATUSES, type VehicleTitleInfo } from "@/lib/api";
import { US_STATES } from "@/lib/usStates";
import TitleNotesHistory from "@/components/titles/TitleNotesHistory";

const UNSET = "__unset__";

// An emptied box is sent as null, so the server removes what was saved (an empty date box used to be
// left out of the save, and the old date stayed).
const optionalTrimmedString = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}, z.string().nullable().optional());

// Exactly the fields the server's titleUpdateSchema accepts - the server
// strips anything else, so there's no point offering fields here it would
// silently drop. title_status is locked to TITLE_STATUSES (confirmed with
// Darren 2026-09-29, Jira VB-831) instead of free text - the server enum
// is the real enforcement, this just keeps the client from offering a value
// the server would reject.
const titleFormSchema = z.object({
  title_status: z.enum(TITLE_STATUSES).nullable().optional(),
  title_shipped_at: optionalTrimmedString,
  title_sent_at: optionalTrimmedString,
  title_present_at: optionalTrimmedString,
  title_number: optionalTrimmedString,
  title_state: optionalTrimmedString,
  title_notes: optionalTrimmedString,
});

type TitleFormSchema = z.infer<typeof titleFormSchema>;

function toFormValues(v: VehicleTitleInfo): TitleFormSchema {
  return {
    title_status: TITLE_STATUSES.includes(v.title_status as (typeof TITLE_STATUSES)[number])
      ? (v.title_status as (typeof TITLE_STATUSES)[number])
      : undefined,
    title_shipped_at: v.title_shipped_at?.slice(0, 10) ?? undefined,
    title_sent_at: v.title_sent_at?.slice(0, 10) ?? undefined,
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
    control,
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
                <Controller
                  name="title_status"
                  control={control}
                  render={({ field }) => (
                    <Select
                      value={field.value ?? UNSET}
                      onValueChange={(v) => field.onChange(v === UNSET ? null : v)}
                    >
                      <SelectTrigger id="title_status">
                        <SelectValue placeholder="—" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={UNSET}>—</SelectItem>
                        {TITLE_STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {s}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="title_number">Title number</Label>
                <Input id="title_number" {...register("title_number")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="title_state">Title state</Label>
                <Controller
                  name="title_state"
                  control={control}
                  render={({ field }) => (
                    <Select
                      value={field.value ?? UNSET}
                      onValueChange={(v) => field.onChange(v === UNSET ? null : v)}
                    >
                      <SelectTrigger id="title_state">
                        <SelectValue placeholder="—" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={UNSET}>—</SelectItem>
                        {US_STATES.map(([code, name]) => (
                          <SelectItem key={code} value={code}>
                            {code} — {name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div />
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="title_sent_at">Title sent to the dealer (mark sent)</Label>
                <Input id="title_sent_at" type="date" {...register("title_sent_at")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="title_shipped_at">Title shipped to us (in the post)</Label>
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
      {/* titles-dealers-reps package (2026-12-04) */}
      {id && <TitleNotesHistory vehicleId={id} />}
    </div>
  );
};

export default TitleDetail;
