import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { can, type Vehicle } from "@/lib/api";
import VehiclesTableRow from "./VehiclesTableRow";
import { useAuth } from "@/contexts/AuthContext";

interface VehiclesTableProps {
  vehicles: Vehicle[];
  isLoading: boolean;
}

const ALL_COLUMNS = ["VIN", "Stock #", "Location", "Channel", "Purchase", "Sale", "Pack", "Title", ""];

const VehiclesTable = ({ vehicles, isLoading }: VehiclesTableProps) => {
  const { user } = useAuth();
  // pack never appears on a rep's numbers (Darren, 8 Sept)
  const showPack = !can(user, "vehicles.own_only");
  const COLUMNS = showPack ? ALL_COLUMNS : ALL_COLUMNS.filter((c) => c !== "Pack");
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {COLUMNS.map((col) => (
            <TableHead key={col}>{col}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {isLoading &&
          Array.from({ length: 5 }).map((_, i) => (
            <TableRow key={i}>
              {COLUMNS.map((col) => (
                <TableCell key={col}>
                  <Skeleton className="h-4 w-full" />
                </TableCell>
              ))}
            </TableRow>
          ))}
        {!isLoading && vehicles.length === 0 && (
          <TableRow>
            <TableCell colSpan={COLUMNS.length} className="text-center text-muted-foreground">
              No vehicles found.
            </TableCell>
          </TableRow>
        )}
        {!isLoading && vehicles.map((vehicle) => <VehiclesTableRow key={vehicle.id} vehicle={vehicle} showPack={showPack} />)}
      </TableBody>
    </Table>
  );
};

export default VehiclesTable;
