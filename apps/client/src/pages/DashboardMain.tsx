import { useCallback, useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { dashboardApi, type DashboardSummary } from "@/lib/api";
import StatTile from "@/components/dashboard/StatTile";
import ChannelMixBar from "@/components/dashboard/ChannelMixBar";
import GpuByMonthChart from "@/components/dashboard/GpuByMonthChart";
import DashboardPanels from "@/components/dashboard/DashboardPanels";
import CarsBehindDialog, { type CarsTarget } from "@/components/dashboard/CarsBehindDialog";
import RetailBackEnd from "@/components/dashboard/RetailBackEnd";

function money(n: number): string {
  return `$${Math.round(n).toLocaleString()}`;
}

const DashboardMain = () => {
  const { toast } = useToast();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [year, setYear] = useState<number | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [carsTarget, setCarsTarget] = useState<CarsTarget | null>(null);

  const fetchSummary = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await dashboardApi.summary(year);
      setSummary(data);
      if (!year && data.year) setYear(data.year);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Failed to load dashboard",
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setIsLoading(false);
    }
  }, [year, toast]);

  useEffect(() => {
    fetchSummary();
  }, [fetchSummary]);

  if (isLoading && !summary) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-3 gap-4 md:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!summary || !summary.year) {
    return <p className="text-muted-foreground">No sales data loaded yet.</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <div className="flex gap-1">
          {summary.years.map((y) => (
            <Button
              key={y}
              size="sm"
              variant={y === year ? "default" : "outline"}
              onClick={() => setYear(y)}
              className="h-8"
            >
              {y}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Sales" value={summary.units.toLocaleString()} sublabel="units" onClick={() => setCarsTarget({ set: "sold", title: `Sales in ${year}` })} />
        <StatTile label="Revenue" value={money(summary.revenue)} />
        <StatTile label="Gross" value={money(summary.gross)} negative={summary.gross < 0} />
        <StatTile
          label="Gross with pack"
          value={money(summary.grossPack)}
          sublabel={`${money(summary.grossPack - summary.gross)} pack`}
        />
        <StatTile label="GPU" value={money(summary.gpu)} />
        <StatTile label="GPU with pack" value={money(summary.gpuPack)} />
      </div>

      {/* dashboard-d2d package (2026-12-04): GPU + back-end, GPU with both, and the retail second leg */}
      {year && <RetailBackEnd year={year} show={setCarsTarget} />}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Channel mix</CardTitle>
        </CardHeader>
        <CardContent>
          <ChannelMixBar data={summary.channelMix} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">GPU by month</CardTitle>
          <CardDescription>{money(summary.gpu)} for the year</CardDescription>
        </CardHeader>
        <CardContent>
          <GpuByMonthChart data={summary.monthlyGpu} />
        </CardContent>
      </Card>

      {year && <DashboardPanels year={year} show={setCarsTarget} />}
      {year && <CarsBehindDialog target={carsTarget} year={year} onClose={() => setCarsTarget(null)} />}

      <p className="text-xs text-muted-foreground">
        TOTAL COST includes purchase, pack, recon, and transport (in/out/kicked). GROSS is sale price − total cost − buy
        fee, the same as the sheet's GROSS column.
      </p>
    </div>
  );
};

export default DashboardMain;
