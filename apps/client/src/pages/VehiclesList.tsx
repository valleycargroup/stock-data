import ExportButton from "@/components/ExportButton";
import { can } from "@/lib/api";
import { useCallback, useEffect, useRef, useState } from "react";
import WaitingForPurchase from "@/components/vehicles/WaitingForPurchase";
import RepCarLookup from "@/components/vehicles/RepCarLookup";
import { Link, useSearchParams } from "react-router-dom";
import StockDataView from "@/components/vehicles/StockDataView";
import { List, Table2, Upload } from "lucide-react";
import { PageTabs } from "@/components/PageTabs";
import { useKept } from "@/lib/listMemory";
import { Button } from "@/components/ui/button";
import VehicleControls from "@/components/vehicles/VehicleControls";
import VehiclesTable from "@/components/vehicles/VehiclesTable";
import TablePagination from "@/components/layout/TablePagination";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { vehicleImportApi, vehiclesApi, type Vehicle, type VehicleListMeta } from "@/lib/api";

const DEBOUNCE_MS = 400;
const TABS = [
  { key: "list" as const, label: "List", icon: List },
  { key: "sheet" as const, label: "Stock Data view", icon: Table2 },
];

const VehiclesList = () => {
  const { toast } = useToast();
  const { user } = useAuth();
  const canAdd = can(user, "vehicles.add");
  const canUpload = can(user, "vehicles.upload_stock_data");
  const canExportStockData = can(user, "vehicles.export_stock_data");
  // a person limited to their own cars gets the one-car lookup instead of the wide search
  const ownOnly = can(user, "vehicles.own_only");
  // the Stock Data view: every car in the STOCK DATA sheet's columns (not for a person limited to their own cars)
  const canSheetView = can(user, "vehicles.sheet_view") && !ownOnly;
  const [params, setParams] = useSearchParams();
  const sheetTab = canSheetView && params.get("view") === "sheet";
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [meta, setMeta] = useState<VehicleListMeta>({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [isLoading, setIsLoading] = useState(true);
  const [page, setPage] = useKept("vehicles.page", 1);
  const [pageSize, setPageSize] = useKept("vehicles.pageSize", 25);
  const [search, setSearch] = useKept("vehicles.search", "");
  const [searchInput, setSearchInput] = useState(search);
  const [location, setLocation] = useKept("vehicles.location", "");
  const [channel, setChannel] = useKept("vehicles.channel", "");
  const [titleStatus, setTitleStatus] = useKept("vehicles.titleStatus", "");
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchInput === search) return; // nothing new typed: keep the page
    const timeout = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [searchInput, search, setSearch, setPage]);

  const fetchVehicles = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await vehiclesApi.list({
        page,
        pageSize,
        search: search || undefined,
        location: location || undefined,
        channel: channel || undefined,
        title_status: titleStatus || undefined,
      });
      setVehicles(response.data);
      setMeta(response.meta);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Failed to load vehicles",
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setIsLoading(false);
    }
  }, [page, pageSize, search, location, channel, titleStatus, toast]);

  useEffect(() => {
    fetchVehicles();
  }, [fetchVehicles]);

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setIsImporting(true);
    try {
      const result = await vehicleImportApi.upload(file);
      // what it did not take shows in the banner at the top (components/layout/ImportReportBanner.tsx)
      toast({
        title: "Import complete",
        description: `${result.processed} vehicles processed from ${result.rawRows} rows.`,
      });
      fetchVehicles();
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Import failed",
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setIsImporting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Vehicles</h1>
        {(canAdd || canUpload || canExportStockData) && (
          <div className="flex gap-2">
            <ExportButton sheet="stock_data" tab="STOCK_DATA" permission="vehicles.export_stock_data" />
            {canUpload && (
              <>
                <input ref={fileInputRef} type="file" accept=".csv" className="hidden" onChange={handleFileSelected} />
                <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={isImporting}>
                  <Upload className="h-4 w-4" />
                  {isImporting ? "Importing…" : "Import STOCK_DATA CSV"}
                </Button>
                <Button variant="outline" asChild>
                  <Link to="/import-reports">Upload History</Link>
                </Button>
              </>
            )}
            {canAdd && (
              <Button asChild>
                <Link to="/vehicles/new">Add Vehicle</Link>
              </Button>
            )}
          </div>
        )}
      </div>

      {canSheetView && (
        <PageTabs tabs={TABS} open={sheetTab ? "sheet" : "list"} onOpen={(k) => setParams(k === "sheet" ? { view: "sheet" } : {})} />
      )}

      {sheetTab ? (
        <StockDataView />
      ) : (
        <>
      {/* the cars Fleet Command has that wait for purchase details come from the Fleet Command page's data */}
      {canAdd && can(user, "fleet_command.view") && <WaitingForPurchase />}
      {ownOnly && can(user, "vehicles.lookup_any") && <RepCarLookup />}
      {ownOnly && <h2 className="text-lg font-semibold">My cars</h2>}

      <VehicleControls
        search={searchInput}
        onSearchChange={setSearchInput}
        location={location}
        onLocationChange={(value) => {
          setLocation(value);
          setPage(1);
        }}
        channel={channel}
        onChannelChange={(value) => {
          setChannel(value);
          setPage(1);
        }}
        titleStatus={titleStatus}
        onTitleStatusChange={(value) => {
          setTitleStatus(value);
          setPage(1);
        }}
      />

      <div className="rounded-md border border-border">
        <VehiclesTable vehicles={vehicles} isLoading={isLoading} />
        <TablePagination
          currentPage={meta.page}
          totalPages={meta.totalPages}
          itemsPerPage={pageSize}
          totalItems={meta.total}
          startIndex={(meta.page - 1) * pageSize}
          endIndex={(meta.page - 1) * pageSize + vehicles.length}
          onPageChange={setPage}
          onItemsPerPageChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </div>
        </>
      )}
    </div>
  );
};

export default VehiclesList;
