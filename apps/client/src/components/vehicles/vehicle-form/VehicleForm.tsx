import { useNavigate } from "react-router-dom";
import { useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useEffect, useState } from "react";
import { can, vehicleLookupApi, vehiclesApi, type AppLookup, type Vehicle, type VehicleDetail } from "@/lib/api";
import { QuickReasons, VEHICLE_REASONS } from "@/components/QuickReasons";
import { useAuth } from "@/contexts/AuthContext";
import { scrollToFirstError, getFirstErrorMessage } from "@/utils/formErrors";
import { expectedPack, packMismatch } from "@/utils/packRule";
import { SHEET_SECTIONS, vehicleFormSchema, type VehicleFormSchema } from "./formConfig";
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

const SHEET_LABEL: Record<string, string> = Object.fromEntries(SHEET_SECTIONS.flatMap((s) => s.fields.map((f) => [f.name, f.label])));

// where a value came in by itself (it can be changed only by the people given that, with a reason)
const AUTO_FROM: Record<string, string> = { crm: "the CRM", auction: "the Auction", fleet_command: "Fleet Command", quickbooks: "QuickBooks", csv: "the sheet" };
const blank = (v: unknown) => v === undefined || v === null || v === "";
const same = (a: unknown, b: unknown) => {
  if (blank(a) && blank(b)) return true;
  if (blank(a) || blank(b)) return false;
  const na = Number(a);
  const nb = Number(b);
  if (typeof a !== "boolean" && !Number.isNaN(na) && !Number.isNaN(nb) && String(a).trim() !== "" && String(b).trim() !== "") return na === nb;
  return String(a).trim() === String(b).trim();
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
  // A value an app or the sheet put in: changing it needs "Change a value from an app or the sheet" (Settings > Access)
  // and a reason (the date we paid for the car: also the people who set it). An override skips this.
  const owners = (vehicle as VehicleDetail | undefined)?.owners ?? {};
  // what a person typed: "typed by Pam Smith on 12/28/2026" when changing it needs a reason, otherwise null
  const { typedBy = {}, addedBy = null } = (vehicle as VehicleDetail | undefined) ?? {};
  const typedWhy = (field: string): string | null =>
    mode !== "edit" || blank(startValues[field]) || autoFrom(field) ? null : owners[field] ? (typedBy[field] ?? null) : (addedBy?.typed ?? null);
  const canChangeAuto = mode === "edit" && can(user, "vehicles.change_auto_values");
  const [changeReason, setChangeReason] = useState("");
  const startValues = vehicle ? (mapVehicleToFormValues(vehicle) as Record<string, unknown>) : {};
  // the app a field's value came from, or null when it was typed here (a value with no record of where it came from was in the sheet)
  const autoFrom = (field: string): string | null => {
    if (mode !== "edit" || blank(startValues[field])) return null;
    const owner = owners[field] ?? (addedBy ? "hand" : "csv");
    return AUTO_FROM[owner] ?? null;
  };
  const mayChangeAuto = (field: string) => canChangeAuto || (field === "paid_for_at" && canPaidFor);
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
  const whyChanged = Object.keys(startValues).filter(
    (f) => f !== "vin" && f !== "pack_override" && (autoFrom(f) || typedWhy(f)) && !same((watched as Record<string, unknown>)[f] ?? (startValues[f] === false ? false : undefined), startValues[f]),
  );
  const needsChangeReason = !asOverride && whyChanged.length > 0;
  // locked: a value that came in by itself, for a person who may not change it (still open while saving as an override)
  const lock = (field: string): { readOnly?: boolean; className?: string; title?: string } => {
    const from = autoFrom(field);
    const locked = !!from && !asOverride && !mayChangeAuto(field);
    return locked
      ? { readOnly: true, className: "bg-muted text-muted-foreground", title: `From ${from}. Only people given "Change a value from an app or the sheet" can change it.` }
      : {};
  };
  const From = ({ field }: { field: string }) => {
    const from = autoFrom(field);
    return from ? <span className="text-xs text-muted-foreground">From {from}</span> : null;
  };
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
    if (needsChangeReason && changeReason.trim().length < 3) {
      toast({ variant: "destructive", title: "Say why you changed it", description: "A value from an app or the sheet, or one somebody typed before, needs a reason." });
      return;
    }
    try {
      const { auction_fee: fee, paid_for_at: paidFor, ...rest } = values;
      if (mode === "create") {
        // the funded date and the sheet's other columns are set on an existing car
        const { funded_at: _funded, ...all } = rest;
        const sheetNames = new Set<string>(SHEET_SECTIONS.flatMap((s) => s.fields.map((f) => f.name)));
        const newCar = Object.fromEntries(Object.entries(all).filter(([k]) => !sheetNames.has(k))) as typeof all;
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
          needsChangeReason ? changeReason.trim() : undefined,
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
          <Input id="stock_number" {...register("stock_number")} {...lock("stock_number")} />
          <From field="stock_number" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="title_status">Title status</Label>
          <Input id="title_status" {...register("title_status")} {...lock("title_status")} />
          <From field="title_status" />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="location">Location</Label>
          <Input id="location" {...register("location")} {...lock("location")} />
          <From field="location" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="channel">Channel</Label>
          <Input id="channel" list="channel-options" {...register("channel")} {...lock("channel")} />
          <From field="channel" />
          <datalist id="channel-options">
            {activeChannels(book).map((x) => x.name).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="origin">Origin</Label>
          <Input id="origin" {...register("origin")} {...lock("origin")} />
          <From field="origin" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="from_raw">Bought from</Label>
          <Input id="from_raw" list="from-options" placeholder="Pick or type, e.g. AZ BUY CENTER, MANHEIM" {...register("from_raw")} {...lock("from_raw")} />
          <From field="from_raw" />
          <datalist id="from-options">
            {fromNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="purchase_price">Purchase price</Label>
          <Input id="purchase_price" type="number" step="0.01" {...register("purchase_price")} {...lock("purchase_price")} />
          <From field="purchase_price" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="purchase_date">Purchase date</Label>
          <Input id="purchase_date" type="date" {...register("purchase_date")} {...lock("purchase_date")} />
          <From field="purchase_date" />
        </div>

        {canPaidFor && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="paid_for_at">Date we paid for the car</Label>
            <div className="flex items-center gap-2">
              <Input id="paid_for_at" type="date" {...register("paid_for_at")} {...lock("paid_for_at")} className={`flex-1 ${lock("paid_for_at").className ?? ""}`} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!watched.purchase_date || watched.paid_for_at === watched.purchase_date || !!lock("paid_for_at").readOnly}
                onClick={() => setValue("paid_for_at", watched.purchase_date ?? undefined, { shouldDirty: true })}>
                Same as purchase date
              </Button>
            </div>
            <From field="paid_for_at" />
            <span className="text-xs text-muted-foreground">
              The day the seller was paid. Buy Center commission goes on a pay run only once this is filled in, so leave it empty until the seller is
              really paid.
            </span>
          </div>
        )}
        {canPaidFor && <div />}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sale_price">Sale price</Label>
          <Input id="sale_price" type="number" step="0.01" {...register("sale_price")} {...lock("sale_price")} />
          <From field="sale_price" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sale_date">Sale date</Label>
          <Input id="sale_date" type="date" {...register("sale_date")} {...lock("sale_date")} />
          <From field="sale_date" />
        </div>

        {mode === "edit" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="funded_at">Funded date</Label>
            <Input id="funded_at" type="date" {...register("funded_at")} {...lock("funded_at")} />
          <From field="funded_at" />
            <span className="text-xs text-muted-foreground">Retail cars only: the day the bank funded it, or the cash was in the bank. It lets the retail commission go on the next Retail pay run.</span>
          </div>
        )}
        {mode === "edit" && <div />}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pack_amount">Pack amount</Label>
          <Input id="pack_amount" type="number" step="0.01" {...register("pack_amount")} {...lock("pack_amount")} />
          <From field="pack_amount" />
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
            <Input id="auction_fee" type="number" step="0.01" min="0" {...register("auction_fee")} {...lock("auction_fee")} />
          <From field="auction_fee" />
            <span className="text-xs text-muted-foreground">The fee we paid the auction when we bought this car. Counted in total cost while Settings &gt; Book Rules says so.</span>
          </div>
        )}
      </div>

      {mode === "edit" &&
        SHEET_SECTIONS.map((section) => (
          <div key={section.title} className="flex flex-col gap-3">
            <h3 className="border-b pb-1 text-sm font-semibold text-muted-foreground">{section.title}</h3>
            <div className="grid grid-cols-2 gap-4">
              {section.fields.map((f) => {
                const locked = lock(f.name);
                const heading = <span className="text-xs font-normal text-muted-foreground"> ({f.heading})</span>;
                if (f.type === "flag") {
                  return (
                    <div key={f.name} className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-2 pt-7">
                        <input id={f.name} type="checkbox" className="h-4 w-4" disabled={!!locked.readOnly} title={locked.title} {...register(f.name)} />
                        <Label htmlFor={f.name}>
                          {f.label}
                          {heading}
                        </Label>
                      </div>
                      <From field={f.name} />
                    </div>
                  );
                }
                return (
                  <div key={f.name} className={`flex flex-col gap-1.5 ${f.type === "long" ? "col-span-2" : ""}`}>
                    <Label htmlFor={f.name}>
                      {f.label}
                      {heading}
                    </Label>
                    {f.type === "long" ? (
                      <textarea
                        id={f.name}
                        rows={3}
                        className={`rounded-md border border-input px-3 py-2 text-sm ${locked.className ?? ""}`}
                        readOnly={locked.readOnly}
                        title={locked.title}
                        {...register(f.name)}
                      />
                    ) : (
                      <Input id={f.name} type={f.type === "date" ? "date" : f.type === "number" ? "number" : "text"} step={f.type === "number" ? "any" : undefined} {...register(f.name)} {...locked} />
                    )}
                    <From field={f.name} />
                  </div>
                );
              })}
            </div>
          </div>
        ))}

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
                {OVERRIDE_LABELS[o.field] ?? SHEET_LABEL[o.field] ?? o.field.replace(/_/g, " ")}: {o.reason || "no reason given"}
                <span className="text-muted-foreground">
                  {" "}
                  ({o.set_by || "someone"}, {new Date(o.set_at).toLocaleDateString()})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {needsChangeReason && (
        <div className="flex flex-col gap-2 rounded-md border border-amber-500/60 bg-amber-50 px-4 py-3 dark:bg-amber-950/30">
          <Label htmlFor="change_reason">Why are you changing it? (required)</Label>
          <span className="text-xs text-muted-foreground">
            {whyChanged.map((f) => `${OVERRIDE_LABELS[f] ?? SHEET_LABEL[f] ?? f.replace(/_/g, " ")} (${typedWhy(f) ?? `from ${autoFrom(f)}`})`).join(", ")}. The reason
            is kept in the car's History. Whether an app can change it again follows Settings &gt; Book Rules.
          </span>
          <QuickReasons reasons={VEHICLE_REASONS} value={changeReason} onPick={setChangeReason} />
          <Input id="change_reason" placeholder="e.g. the CRM has the wrong price, the PO says 12,500" value={changeReason} onChange={(e) => setChangeReason(e.target.value)} />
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
