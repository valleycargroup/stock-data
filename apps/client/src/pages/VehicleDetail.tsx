import { isAdmin } from "@/lib/api";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { vehiclesApi, type VehicleDetail as VehicleDetailType } from "@/lib/api";
import { packMismatch } from "@/utils/packRule";
import VehicleStory from "@/components/vehicles/VehicleStory";

function formatMoney(value: string | null): string {
  if (value === null) return "—";
  const num = Number(value);
  return Number.isFinite(num) ? `$${num.toLocaleString()}` : "—";
}

function shortDate(value: string | null): string {
  return value ? value.slice(0, 10) : "—";
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm font-medium">{value}</span>
    </div>
  );
}

const VehicleDetail = () => {
  const { id } = useParams<{ id: string }>();
  const { toast } = useToast();
  const { user } = useAuth();
  const [vehicle, setVehicle] = useState<VehicleDetailType | null>(null);
  const [isLoading, setIsLoading] = useState(true);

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
  const isRep = user?.role === "wholesale_rep";
  const mismatch = !isRep && packMismatch(vehicle);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{vehicle.vin}</h1>
          <p className="text-sm text-muted-foreground">Stock #{vehicle.stock_number ?? "—"}</p>
        </div>
        {isAdmin(user?.role) && (
          <Button asChild>
            <Link to={`/vehicles/${vehicle.id}/edit`}>Edit</Link>
          </Button>
        )}
      </div>

      {mismatch && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Pack amount doesn't match the location/channel rule (Phoenix wholesale $250, $350
          everywhere else, $0 on D2D).
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Purchase</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-3 gap-4">
          <Field label="Purchase price" value={formatMoney(vehicle.purchase_price)} />
          <Field label="Purchase date" value={vehicle.purchase_date ?? "—"} />
          <Field label="Origin" value={vehicle.origin ?? "—"} />
          {!isRep && <Field label="Pack amount" value={formatMoney(vehicle.pack_amount)} />}
          {!isRep && <Field label="Pack override" value={vehicle.pack_override ? "Yes" : "No"} />}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Location &amp; channel</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-3 gap-4">
          <Field label="Location" value={vehicle.location ?? "—"} />
          <Field label="Channel" value={vehicle.channel ?? "—"} />
          <Field label="Title status" value={vehicle.title_status ?? "—"} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Sale</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-3 gap-4">
          <Field label="Sale price" value={formatMoney(vehicle.sale_price)} />
          <Field label="Sale date" value={vehicle.sale_date ?? "—"} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Cost lines</CardTitle>
        </CardHeader>
        <CardContent>
          {vehicle.costLines.length === 0 ? (
            <p className="text-sm text-muted-foreground">No cost lines yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Vendor</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Payment</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {vehicle.costLines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell>{line.cost_type}</TableCell>
                    <TableCell>{line.description ?? "—"}</TableCell>
                    <TableCell>{line.vendor ?? "—"}</TableCell>
                    <TableCell>{formatMoney(line.amount)}</TableCell>
                    <TableCell>{line.line_date ?? "—"}</TableCell>
                    <TableCell>{line.payment_id ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Commissions</CardTitle>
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
                  <TableHead>Eligible</TableHead>
                  <TableHead>Paid</TableHead>
                  <TableHead>Payment</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {vehicle.commissions.map((commission) => (
                  <TableRow key={commission.id}>
                    <TableCell>{commission.commission_type}</TableCell>
                    <TableCell>{commission.staff_id}</TableCell>
                    <TableCell>{formatMoney(commission.amount)}</TableCell>
                    <TableCell>{shortDate(commission.eligible_at)}</TableCell>
                    <TableCell>{shortDate(commission.paid_at)}</TableCell>
                    <TableCell>{commission.payment_id ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* the whole car across the CRM, Fleet Command and the Auction (full admin) */}
      {isAdmin(user?.role) && (
        <VehicleStory id={vehicle.id} purchasePrice={vehicle.purchase_price} salePrice={vehicle.sale_price} pack={vehicle.pack_amount} buyFee={vehicle.buy_fee} />
      )}
    </div>
  );
};

export default VehicleDetail;
