import { useCallback, useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { dashboardApi, type DashboardSummary } from "@/lib/api";
import StatTile from "@/components/dashboard/StatTile";
import ChannelMixBar from "@/components/dashboard/ChannelMixBar";
import GpuByMonthChart from "@/components/dashboard/GpuByMonthChart";

function money(n: number): string {
  return `$${Math.round(n).toLocaleString()}`;
}

const DashboardMain = () => {
  const { toast } = useToast();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [year, setYear] = useState<number | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);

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
        <StatTile label="Sales" value={summary.units.toLocaleString()} sublabel="units" />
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

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Unsold inventory</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4 md:grid-cols-3">
          <StatTile
            label="Unsold — we own it"
            value={summary.unsoldCount.toLocaleString()}
            sublabel={`${money(summary.unsoldCost)} at cost`}
          />
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        TOTAL COST includes purchase, pack, recon, and transport (in/out/kicked). Buy fee isn't ingested yet — no
        source column or feed exists for it — so GROSS is still a slight overstatement until that lands.
      </p>
    </div>
  );
};

export default DashboardMain;
