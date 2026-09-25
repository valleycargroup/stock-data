import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import type { Vehicle } from "@/lib/api";
import VehiclesTableRow from "./VehiclesTableRow";

interface VehiclesTableProps {
  vehicles: Vehicle[];
  isLoading: boolean;
}

const COLUMNS = ["VIN", "Stock #", "Location", "Channel", "Purchase", "Sale", "Pack", "Title", ""];

const VehiclesTable = ({ vehicles, isLoading }: VehiclesTableProps) => {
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
        {!isLoading && vehicles.map((vehicle) => <VehiclesTableRow key={vehicle.id} vehicle={vehicle} />)}
      </TableBody>
    </Table>
  );
};

export default VehiclesTable;
