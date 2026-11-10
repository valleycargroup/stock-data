import { can } from "@/lib/api";
import { Link } from "react-router-dom";
import { TableCell, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import type { Vehicle } from "@/lib/api";
import { packMismatch } from "@/utils/packRule";
import { bookConfigNow, locationLabel } from "@/lib/bookConfig";

function formatMoney(value: string | null): string {
  if (value === null) return "—";
  const num = Number(value);
  return Number.isFinite(num) ? `$${num.toLocaleString()}` : "—";
}

const VehiclesTableRow = ({ vehicle, showPack = true }: { vehicle: Vehicle; showPack?: boolean }) => {
  const { user } = useAuth();
  const mismatch = packMismatch(vehicle);

  return (
    <TableRow>
      <TableCell className="font-medium">
        <Link to={`/vehicles/${vehicle.id}`} className="hover:underline">
          {vehicle.vin}
        </Link>
      </TableCell>
      <TableCell>{vehicle.stock_number ?? "—"}</TableCell>
      <TableCell>{vehicle.location ? locationLabel(bookConfigNow(), vehicle.location) : "—"}</TableCell>
      <TableCell>{vehicle.channel ?? "—"}</TableCell>
      <TableCell>{formatMoney(vehicle.purchase_price)}</TableCell>
      <TableCell>{formatMoney(vehicle.sale_price)}</TableCell>
      {showPack && (
        <TableCell>
          {mismatch ? (
            <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
              Pack mismatch
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">OK</span>
          )}
        </TableCell>
      )}
      <TableCell>{vehicle.title_status ?? "—"}</TableCell>
      <TableCell className="text-right">
        {can(user, "vehicles.edit") && (
          <Button variant="outline" size="sm" asChild>
            <Link to={`/vehicles/${vehicle.id}/edit`}>Edit</Link>
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
};

export default VehiclesTableRow;
