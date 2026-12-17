import { useNavigate } from "react-router-dom";
import { useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useEffect, useState } from "react";
import { can, vehicleLookupApi, vehiclesApi, type AppLookup, type Vehicle, type VehicleDetail } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { scrollToFirstError, getFirstErrorMessage } from "@/utils/formErrors";
import { expectedPack, packMismatch } from "@/utils/packRule";
import { vehicleFormSchema, type VehicleFormSchema } from "./formConfig";
import { mapVehicleToFormValues } from "./formUtils";
import { activeChannels, packRuleForm, useBookConfig } from "@/lib/bookConfig";

// A new car opened from a link carries what is already known (Fleet Command's "waiting for purchase details" list)
function prefillFromLink(): Partial<VehicleFormSchema> {
  try {
    const p = new URLSearchParams(window.location.search);
    const v = (k: string) => p.get(k)?.trim() || undefined;
    return { vin: v("vin"), stock_number: v("stock"), origin: v("origin"), from_raw: v("from"), purchase_date: v("date"), channel: v("channel"), location: v("location") };
  } catch {
    return {};
  }
}

interface VehicleFormProps {
  mode: "create" | "edit";
  vehicle?: Vehicle;
}

// the fields' names in the "Overridden on this car" box
const OVERRIDE_LABELS: Record<string, string> = {
  stock_number: "Stock #", title_status: "Title status", location: "Location", channel: "Channel", origin: "Origin", from_raw: "Bought from",
  purchase_price: "Purchase price", purchase_date: "Purchase date", paid_for_at: "Date we paid for the car", sale_price: "Sale price",
  sale_date: "Sale date", funded_at: "Funded date", pack_amount: "Pack amount", pack_override: "Pack override", auction_fee: "Auction fee paid",
  sold_to: "Sold to", buy_fee: "Buy fee",
};

const VehicleForm = ({ mode, vehicle }: VehicleFormProps) => {
  const book = useBookConfig(); // channel suggestions and the pack rule (Settings > Book setup)
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const canFee = mode === "edit" && can(user, "vehicles.auction_fee"); // the auction fee paid has its own permission
  // the date we paid the seller starts Buy Center pay, so it has its own permission (edit only)
  const canPaidFor = mode === "edit" && can(user, "vehicles.paid_for");
  // an override (16 Dec review meeting): the changed fields stay as typed, with a reason; nothing writes over them
  const canOverride = mode === "edit" && can(user, "vehicles.override");
  const [asOverride, setAsOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const overrides = (vehicle as VehicleDetail | undefined)?.overrides ?? [];
  // "Bought from": the names already in the book, most used first (a new one can still be typed)
  const [fromNames, setFromNames] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    vehicleLookupApi
      .filterOptions()
      .then((o) => live && setFromNames(o.fromNames ?? []))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<VehicleFormSchema>({
    resolver: zodResolver(vehicleFormSchema),
    defaultValues: vehicle ? mapVehicleToFormValues(vehicle) : { pack_override: false, ...prefillFromLink() },
  });

  // Add Vehicle: once the VIN is typed, fill the blank boxes from what the CRM (purchase), the Auction (sale) and
  // Fleet Command (recon) already know, in that order. A box already filled in is never changed.
  const [appNote, setAppNote] = useState<{ inBook: AppLookup["inBook"]; filled: { label: string; from: string }[]; apps: string[] } | null>(null);
  const LABELS: Record<string, string> = {
    stock_number: "Stock #", location: "Location", channel: "Channel", origin: "Origin", from_raw: "Bought from",
    purchase_price: "Purchase price", purchase_date: "Purchase date", pack_amount: "Pack", sale_price: "Sale price", sale_date: "Sale date",
  };
  async function fillFromApps(vinRaw: string) {
    const vin = vinRaw.trim();
    if (mode !== "create" || vin.length < 8) return setAppNote(null);
    try {
      const found = await vehicleLookupApi.inApps(vin);
      const filled: { label: string; from: string }[] = [];
      const now = getValues();
      for (const [field, s] of Object.entries(found.fields)) {
        const current = (now as Record<string, unknown>)[field];
        if (current !== undefined && current !== null && current !== "") continue;
        setValue(field as keyof VehicleFormSchema, s.value as never, { shouldDirty: true });
        filled.push({ label: LABELS[field] ?? field, from: s.from });
      }
      setAppNote(found.inBook || found.apps.length ? { inBook: found.inBook, filled, apps: found.apps } : null);
    } catch {
      setAppNote(null);
    }
  }

  // a new car opened with its VIN already in the link (Fleet Command's waiting list): look it up straight away
  useEffect(() => {
    const vin = getValues("vin");
    if (mode === "create" && vin) fillFromApps(vin);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const watched = watch();
  const showPackWarning =
    !watched.pack_override &&
    packMismatch({
      location: watched.location ?? null,
      channel: watched.channel ?? null,
      pack_amount: watched.pack_amount ?? null,
      pack_override: false,
    });

  const onSubmit = async (values: VehicleFormSchema) => {
    if (asOverride && overrideReason.trim().length < 3) {
      toast({ variant: "destructive", title: "Say why it is an override", description: "An override needs a reason." });
      return;
    }
    try {
      const { auction_fee: fee, paid_for_at: paidFor, ...rest } = values;
      if (mode === "create") {
        const { funded_at: _funded, ...newCar } = rest; // the funded date is set on an existing car
        const created = await vehiclesApi.create(newCar);
        toast({ title: "Vehicle created" });
        navigate(`/vehicles/${created.id}`);
      } else if (vehicle) {
        await vehiclesApi.update(
          vehicle.id,
          {
            ...rest,
            ...(canFee ? { auction_fee: fee ?? null } : {}),
            ...(canPaidFor ? { paid_for_at: paidFor ?? null } : {}),
          },
          asOverride ? { reason: overrideReason.trim() } : undefined,
        );
        toast({ title: asOverride ? "Saved as an override" : "Vehicle updated" });
        navigate(`/vehicles/${vehicle.id}`);
      }
    } catch (error) {
      toast({
        variant: "destructive",
        title: mode === "create" ? "Failed to create vehicle" : "Failed to update vehicle",
        description: error instanceof Error ? error.message : undefined,
      });
    }
  };

  // The errors come from handleSubmit itself: `errors` from formState is still the previous render's (empty on
  // the first press), so an empty form used to show nothing.
  const onInvalid = (invalid: FieldErrors<VehicleFormSchema>) => {
    scrollToFirstError(invalid);
    toast({ variant: "destructive", title: "Check the form", description: getFirstErrorMessage(invalid) || "Some boxes need fixing." });
  };

  return (
    <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="flex max-w-2xl flex-col gap-6">
      <div className="grid grid-cols-2 gap-4">
        <div className="col-span-2 flex flex-col gap-1.5">
          <Label htmlFor="vin">VIN</Label>
          <Input id="vin" {...register("vin", { onBlur: (e) => fillFromApps(e.target.value) })} disabled={mode === "edit"} />
          {mode === "create" && appNote?.inBook && (
            <p className="text-sm text-destructive">
              This car is already in the book.{" "}
              <a className="underline" href={`/vehicles/${appNote.inBook.id}`}>
                Open {appNote.inBook.vin}
              </a>
            </p>
          )}
          {mode === "create" && appNote && !appNote.inBook && appNote.apps.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Found in {appNote.apps.join(", ")}.{" "}
              {appNote.filled.length
                ? `Filled in: ${appNote.filled.map((f) => `${f.label} (${f.from})`).join(", ")}. Check them before saving.`
                : "Every box it knows is already filled in."}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="stock_number">Stock #</Label>
          <Input id="stock_number" {...register("stock_number")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="title_status">Title status</Label>
          <Input id="title_status" {...register("title_status")} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="location">Location</Label>
          <Input id="location" {...register("location")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="channel">Channel</Label>
          <Input id="channel" list="channel-options" {...register("channel")} />
          <datalist id="channel-options">
            {activeChannels(book).map((x) => x.name).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="origin">Origin</Label>
          <Input id="origin" {...register("origin")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="from_raw">Bought from</Label>
          <Input id="from_raw" list="from-options" placeholder="Pick or type, e.g. AZ BUY CENTER, MANHEIM" {...register("from_raw")} />
          <datalist id="from-options">
            {fromNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="purchase_price">Purchase price</Label>
          <Input id="purchase_price" type="number" step="0.01" {...register("purchase_price")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="purchase_date">Purchase date</Label>
          <Input id="purchase_date" type="date" {...register("purchase_date")} />
        </div>

        {canPaidFor && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="paid_for_at">Date we paid for the car</Label>
            <div className="flex items-center gap-2">
              <Input id="paid_for_at" type="date" className="flex-1" {...register("paid_for_at")} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!watched.purchase_date || watched.paid_for_at === watched.purchase_date}
                onClick={() => setValue("paid_for_at", watched.purchase_date ?? undefined, { shouldDirty: true })}>
                Same as purchase date
              </Button>
            </div>
            <span className="text-xs text-muted-foreground">
              The day the seller was paid. Buy Center commission goes on a pay run only once this is filled in, so leave it empty until the seller is
              really paid.
            </span>
          </div>
        )}
        {canPaidFor && <div />}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sale_price">Sale price</Label>
          <Input id="sale_price" type="number" step="0.01" {...register("sale_price")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sale_date">Sale date</Label>
          <Input id="sale_date" type="date" {...register("sale_date")} />
        </div>

        {mode === "edit" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="funded_at">Funded date</Label>
            <Input id="funded_at" type="date" {...register("funded_at")} />
            <span className="text-xs text-muted-foreground">Retail cars only: the day the bank funded it, or the cash was in the bank. It lets the retail commission go on the next Retail pay run.</span>
          </div>
        )}
        {mode === "edit" && <div />}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pack_amount">Pack amount</Label>
          <Input id="pack_amount" type="number" step="0.01" {...register("pack_amount")} />
          {watched.location || watched.channel ? (
            <span className="text-xs text-muted-foreground">
              Expected: ${expectedPack(watched.location ?? null, watched.channel ?? null)}
            </span>
          ) : null}
        </div>
        <div className="flex items-end gap-2 pb-2.5">
          <input id="pack_override" type="checkbox" className="h-4 w-4" {...register("pack_override")} />
          <Label htmlFor="pack_override">Pack override</Label>
        </div>
        {canFee && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="auction_fee">Auction fee paid</Label>
            <Input id="auction_fee" type="number" step="0.01" min="0" {...register("auction_fee")} />
            <span className="text-xs text-muted-foreground">The fee we paid the auction when we bought this car. Counted in total cost while Settings &gt; Book Rules says so.</span>
          </div>
        )}
      </div>

      {showPackWarning && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Pack amount doesn't match the location/channel rule ({packRuleForm(book)}). Check the value or set "Pack override" if this is intentional.
        </div>
      )}

      {mode === "edit" && overrides.length > 0 && (
        <div className="rounded-md border px-4 py-3 text-sm">
          <p className="font-medium">Overridden on this car</p>
          <p className="text-xs text-muted-foreground">
            Nothing writes over these: not the Auction's PO, the other apps or the sheet. Saving a new value without ticking the override box hands a
            field back to them.
          </p>
          <ul className="mt-2 list-disc pl-5">
            {overrides.map((o) => (
              <li key={o.field}>
                {OVERRIDE_LABELS[o.field] ?? o.field.replace(/_/g, " ")}: {o.reason || "no reason given"}
                <span className="text-muted-foreground">
                  {" "}
                  ({o.set_by || "someone"}, {new Date(o.set_at).toLocaleDateString()})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {canOverride && (
        <div className="flex flex-col gap-2 rounded-md border px-4 py-3">
          <div className="flex items-center gap-2">
            <input id="as_override" type="checkbox" className="h-4 w-4" checked={asOverride} onChange={(e) => setAsOverride(e.target.checked)} />
            <Label htmlFor="as_override">Save my changes as an override</Label>
          </div>
          <span className="text-xs text-muted-foreground">
            Only when it is truly needed: a price or fee that changed should be re-PO'd in the Auction instead. The values you change stay as you typed
            them until someone edits them again, and the reason is kept in the car's History.
          </span>
          {asOverride && <Input id="override_reason" placeholder="Why (required)" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />}
        </div>
      )}

      <div className="flex gap-3">
        <Button type="submit" disabled={isSubmitting}>
          {mode === "create" ? "Create vehicle" : "Save changes"}
        </Button>
        <Button type="button" variant="outline" onClick={() => navigate(-1)}>
          Cancel
        </Button>
      </div>
    </form>
  );
};

export default VehicleForm;
