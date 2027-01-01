import { can } from "@/lib/api";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import CostLinesCard from "@/components/vehicles/CostLinesCard";
import { SHEET_SECTIONS } from "@/components/vehicles/vehicle-form/formConfig";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { vehiclesApi, type VehicleDetail as VehicleDetailType } from "@/lib/api";
import { ArrowLeft, ArrowLeftRight, ClipboardList, History, Receipt } from "lucide-react";
import { PageTabs } from "@/components/PageTabs";
import { lastList } from "@/lib/listMemory";
import { packMismatch } from "@/utils/packRule";
import VehicleStory from "@/components/vehicles/VehicleStory";
import VehicleMoney from "@/components/vehicles/VehicleMoney";
import VehicleSummary from "@/components/vehicles/VehicleSummary";
import VehicleAdjustments from "@/components/vehicles/VehicleAdjustments";
import BcEntryDialog from "@/components/buyCenter/BcEntryDialog";
import WsEntryDialog from "@/components/vehicles/WsEntryDialog";
import { api } from "@/lib/api";
import { HelpTerm } from "@/components/HelpTerm";
import { locationLabel, packRuleForm, useBookConfig } from "@/lib/bookConfig";

function formatMoney(value: string | null): string {
  if (value === null) return "—";
  const num = Number(value);
  return Number.isFinite(num) ? `$${num.toLocaleString()}` : "—";
}

function shortDate(value: string | null): string {
  return value ? value.slice(0, 10) : "—";
}

// Darren's card showed a field the record should have but doesn't in red ("a missing column you can see is a spec").
function Field({ label, value, missing }: { label: string; value: string; missing?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className={`text-xs ${missing ? "text-destructive" : "text-muted-foreground"}`}><HelpTerm text={label} /></span>
      <span className={`text-sm font-medium ${missing ? "text-destructive" : ""}`}>{missing ? "missing" : value}</span>
    </div>
  );
}

// The book's columns the page reads beyond the shared Vehicle type (the server sends every column to an admin).
interface MoreFields {
  from_raw?: string | null;
  paid_for_at?: string | null;
  cfas_flag?: boolean;
  cfas_funded_at?: string | null;
  sold_to?: string | null;
  delivered_at?: string | null;
  dealer_paid_at?: string | null;
}

// the car's unpaid wholesale line on each side (what the Add wholesale commission dialog would replace)
function wsCurrent(lines: VehicleDetailType["commissions"]) {
  const pick = (type: string) => {
    const l = lines.find((c) => c.commission_type === type && !c.paid_at && !c.payment_id);
    return l ? { person: l.staff_id, amount: Number(l.amount), typed: !!l.typed_wholesale } : null;
  };
  return { seller: pick("wholesale_seller"), buyer: pick("wholesale_buyer") };
}

const VehicleDetail = () => {
  const book = useBookConfig(); // the pack rule in words (Settings > Book setup)
  const { id } = useParams<{ id: string }>();
  const { toast } = useToast();
  const { user } = useAuth();
  const [vehicle, setVehicle] = useState<VehicleDetailType | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [bcOpen, setBcOpen] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  // a change on the page (a cost line, a commission): the car again, and the summary / money worked out again
  const [version, setVersion] = useState(0);
  const back = lastList();
  const reload = () => {
    if (id)
      vehiclesApi
        .get(id)
        .then((v) => (setVehicle(v), setVersion((n) => n + 1)))
        .catch(() => undefined);
  };
  const removeWs = async (lineId: string) => {
    if (!vehicle || !window.confirm("Remove this typed-in wholesale commission? The rule from the apps fills that side again if it can.")) return;
    try {
      await api.delete(`/api/vehicles/${vehicle.id}/wholesale-commission/${lineId}`);
      toast({ title: "Wholesale commission removed" });
      reload();
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast({ variant: "destructive", title: "Not removed", description: msg });
    }
  };

  useEffect(() => {
    if (!id) return;
    setIsLoading(true);
    vehiclesApi
      .get(id)
      .then(setVehicle)
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Failed to load vehicle",
          description: error instanceof Error ? error.message : undefined,
        });
      })
      .finally(() => setIsLoading(false));
  }, [id, toast]);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (!vehicle) {
    return <p className="text-muted-foreground">Vehicle not found.</p>;
  }

  // pack never appears on a rep's numbers (Darren, 8 Sept); the server leaves it out for them too
  const isRep = can(user, "vehicles.own_only");
  const mismatch = !isRep && packMismatch(vehicle);
  const more = vehicle as VehicleDetailType & MoreFields;
  const sold = !!vehicle.sale_date;
  const blank = (v: unknown) => v === null || v === undefined || v === "";
  const day = (v: string | null | undefined) => (v ? v.slice(0, 10) : "—");
  // a CFAS car is paid for by the lender, so its own paid-for date isn't missing until it's settled
  const cfasFunded = !!more.cfas_flag || !!more.cfas_funded_at;
  // the page's tabs (?tab=): details, costs, across the apps, history
  const canStory = can(user, "vehicles.story");
  const tabs = [
    { key: "details", label: "Details", icon: ClipboardList },
    { key: "costs", label: "Costs", icon: Receipt, count: vehicle.costLines.length },
    ...(canStory ? [{ key: "apps", label: "Across the apps", icon: ArrowLeftRight }, { key: "history", label: "History", icon: History }] : []),
  ];
  const tab = tabs.some((t) => t.key === params.get("tab")) ? params.get("tab")! : "details";
  const raw = vehicle as unknown as Record<string, unknown>;
  const sheetText = (name: string, type: string): string => {
    const v = raw[name];
    if (type === "flag") return v ? "Yes" : "No";
    if (v === null || v === undefined || v === "") return "—";
    if (type === "date") return day(String(v));
    if (type === "number") return name === "miles" ? Number(v).toLocaleString() : formatMoney(String(v));
    return String(v);
  };

  return (
    <div className="flex flex-col gap-6">
      <Button variant="outline" size="sm" className="self-start" asChild>
        <Link to={back.to} state={{ back: true }}>
          <ArrowLeft className="h-4 w-4" />
          Back to {back.label}
        </Link>
      </Button>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{vehicle.vin}</h1>
          <p className="text-sm text-muted-foreground">Stock #{vehicle.stock_number ?? "—"}</p>
        </div>
        {can(user, "vehicles.edit") && (
          <Button asChild>
            <Link to={`/vehicles/${vehicle.id}/edit`}>Edit</Link>
          </Button>
        )}
      </div>

      <VehicleSummary key={`s${version}`} car={more} showPack={!isRep} showMoney={can(user, "vehicles.money")} />

      {mismatch && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Pack amount doesn't match the location/channel rule ({packRuleForm(book)}).
        </div>
      )}

      <PageTabs tabs={tabs} open={tab} onOpen={(k) => setParams(k === "details" ? {} : { tab: k }, { replace: true })} />

      {tab === "costs" && <CostLinesCard vehicleId={vehicle.id} lines={vehicle.costLines} onChanged={reload} />}
      {tab === "apps" && canStory && (
        <VehicleStory id={vehicle.id} purchasePrice={vehicle.purchase_price} salePrice={vehicle.sale_price} pack={vehicle.pack_amount} buyFee={vehicle.buy_fee} part="story" />
      )}
      {tab === "history" && canStory && (
        <VehicleStory id={vehicle.id} purchasePrice={vehicle.purchase_price} salePrice={vehicle.sale_price} pack={vehicle.pack_amount} buyFee={vehicle.buy_fee} part="history" />
      )}

      {tab === "details" && (
        <>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Purchase</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-3 gap-4">
          <Field label="Purchase price" value={formatMoney(vehicle.purchase_price)} missing={blank(vehicle.purchase_price)} />
          <Field label="Purchase date" value={day(vehicle.purchase_date)} missing={blank(vehicle.purchase_date)} />
          <Field label="Origin" value={vehicle.origin ?? "—"} missing={blank(vehicle.origin)} />
          <Field label="Bought from" value={more.from_raw ?? "—"} missing={blank(more.from_raw)} />
          <Field
            label="Date we paid for the car"
            value={more.paid_for_at ? day(more.paid_for_at) : cfasFunded ? "owed to CFAS" : "—"}
            missing={blank(more.paid_for_at) && !cfasFunded}
          />
          {!isRep && <Field label="Pack amount" value={formatMoney(vehicle.pack_amount)} missing={blank(vehicle.pack_amount)} />}
          {!isRep && <Field label="Pack override" value={vehicle.pack_override ? "Yes" : "No"} />}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm font-semibold text-muted-foreground">Location &amp; channel</CardTitle>
          {can(user, "titles.edit") && (
            <Button size="sm" variant="outline" asChild>
              <Link to={`/titles/${vehicle.id}`}>Edit title</Link>
            </Button>
          )}
        </CardHeader>
        <CardContent className="grid grid-cols-3 gap-4">
          <Field label="Location" value={vehicle.location ? locationLabel(book, vehicle.location) : "—"} missing={blank(vehicle.location)} />
          <Field label="Channel" value={vehicle.channel ?? "—"} missing={blank(vehicle.channel)} />
          <Field label="Title status" value={vehicle.title_status ?? "—"} missing={sold && blank(vehicle.title_status)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Sale</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-3 gap-4">
          <Field label="Sale price" value={formatMoney(vehicle.sale_price)} missing={sold && blank(vehicle.sale_price)} />
          <Field label="Sale date" value={day(vehicle.sale_date)} missing={!blank(vehicle.sale_price) && !sold} />
          <Field label="Sold to" value={more.sold_to ?? "—"} missing={sold && blank(more.sold_to)} />
          {!blank(vehicle.buy_fee) && <Field label="Buy fee" value={formatMoney(vehicle.buy_fee ?? null)} />}
          {!blank(vehicle.auction_fee) && <Field label="Auction fee paid" value={formatMoney(vehicle.auction_fee ?? null)} />}
          <Field label="Delivered" value={day(more.delivered_at)} missing={sold && blank(more.delivered_at)} />
          <Field label="Date dealer paid us" value={more.dealer_paid_at ? day(more.dealer_paid_at) : "—"} missing={sold && blank(more.dealer_paid_at)} />
        </CardContent>
      </Card>

      {/* the rest of the STOCK DATA sheet's columns (changed on the Edit page) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">More from the sheet</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {SHEET_SECTIONS.map((section) => (
            <div key={section.title} className="flex flex-col gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{section.title}</span>
              <div className="grid grid-cols-3 gap-4">
                {section.fields.map((f) => (
                  <div key={f.name} className={f.type === "long" ? "col-span-3" : ""}>
                    <Field label={`${f.label} (${f.heading})`} value={sheetText(f.name, f.type)} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {!vehicle.commissionsHidden && (
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm font-semibold text-muted-foreground">Commissions</CardTitle>
          <div className="flex gap-2">
            {can(user, "vehicles.ws_hand_entry") && (
              <Button size="sm" variant="outline" onClick={() => setWsOpen(true)}>
                Add wholesale commission
              </Button>
            )}
            {can(user, "buy_center.hand_entry") && (
              <Button size="sm" variant="outline" onClick={() => setBcOpen(true)}>
                Add Buy Center commission
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {vehicle.commissions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No commissions yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>Staff</TableHead>
                  <TableHead>Amount</TableHead>
                  {vehicle.commissions.some((c) => c.how) && <TableHead>How it was worked out</TableHead>}
                  <TableHead>Eligible</TableHead>
                  <TableHead>Paid</TableHead>
                  <TableHead>Payment</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {vehicle.commissions.map((commission) => (
                  <TableRow key={commission.id}>
                    <TableCell>{commission.commission_type}</TableCell>
                    <TableCell>{commission.staff_id}</TableCell>
                    <TableCell>{formatMoney(commission.amount)}</TableCell>
                    {vehicle.commissions.some((c) => c.how) && <TableCell className="max-w-sm text-xs text-muted-foreground">{commission.how ?? "—"}</TableCell>}
                    <TableCell>
                      {commission.pay_status === "ready" ? (
                        <span className="text-green-700">Ready to pay{commission.pay_status_date ? ` since ${commission.pay_status_date}` : ""}</span>
                      ) : commission.pay_status === "paid" ? (
                        <span className="text-muted-foreground">Paid</span>
                      ) : commission.pay_status_note ? (
                        <span className="text-muted-foreground">{commission.pay_status_note.replace(/^./, (c) => c.toUpperCase())}</span>
                      ) : (
                        shortDate(commission.eligible_at)
                      )}
                    </TableCell>
                    <TableCell>{shortDate(commission.paid_at)}</TableCell>
                    <TableCell>{commission.payment_id ?? "—"}</TableCell>
                    <TableCell className="text-right">
                      {commission.typed_wholesale && (
                        <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                          typed in
                          {can(user, "vehicles.ws_hand_entry") && !commission.paid_at && !commission.payment_id && (
                            <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => removeWs(commission.id)}>
                              Remove
                            </Button>
                          )}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      )}

      {/* Darren's money waterfall and the lead / retail / buyback / kicked bands (full admin: other people's
          commission and pack never reach a rep) */}
      {can(user, "vehicles.money") && <VehicleMoney key={`m${version}`} id={vehicle.id} />}
      {/* dashboard-d2d package (2026-12-04): standing adjustments and goodwill / assistance on this car */}
      {can(user, "vehicles.money") && <VehicleAdjustments id={vehicle.id} />}
        </>
      )}

      {can(user, "vehicles.ws_hand_entry") && (
        <WsEntryDialog
          open={wsOpen}
          vehicleId={vehicle.id}
          current={wsCurrent(vehicle.commissions)}
          onClose={() => setWsOpen(false)}
          onSaved={() => {
            setWsOpen(false);
            reload();
          }}
        />
      )}
      {can(user, "buy_center.hand_entry") && (
        <BcEntryDialog
          open={bcOpen}
          onClose={() => setBcOpen(false)}
          onSaved={() => {
            setBcOpen(false);
            if (id) vehiclesApi.get(id).then(setVehicle).catch(() => undefined);
          }}
          carQuery={vehicle.stock_number || vehicle.vin}
        />
      )}

    </div>
  );
};

export default VehicleDetail;
