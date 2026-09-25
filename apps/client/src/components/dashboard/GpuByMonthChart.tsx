import { useState } from "react";
import type { MonthlyGpuEntry } from "@/lib/api";

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthLabel(key: string): string {
  const [, month] = key.split("-");
  return MONTH_ABBR[Number(month) - 1] ?? key;
}

interface GpuByMonthChartProps {
  data: MonthlyGpuEntry[];
}

const CHART_HEIGHT = 140;
const BAR_GAP = 8;

const GpuByMonthChart = ({ data }: GpuByMonthChartProps) => {
  const [hovered, setHovered] = useState<number | null>(null);

  if (data.length === 0) {
    return <p className="text-sm text-muted-foreground">No sales in this year yet.</p>;
  }

  const maxAbs = Math.max(...data.map((d) => Math.abs(d.gpu)), 1);
  const barWidth = 100 / data.length;

  return (
    <div className="relative">
      <svg viewBox={`0 0 100 ${CHART_HEIGHT}`} preserveAspectRatio="none" className="h-40 w-full" role="img">
        <line
          x1="0"
          y1={CHART_HEIGHT / 2}
          x2="100"
          y2={CHART_HEIGHT / 2}
          stroke="var(--chart-grid)"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        {data.map((entry, i) => {
          const halfHeight = CHART_HEIGHT / 2 - 20;
          const barHeight = (Math.abs(entry.gpu) / maxAbs) * halfHeight;
          const x = i * barWidth + BAR_GAP / 4;
          const width = barWidth - BAR_GAP / 2;
          const y = entry.gpu >= 0 ? CHART_HEIGHT / 2 - barHeight : CHART_HEIGHT / 2;
          return (
            <rect
              key={entry.month}
              x={x}
              y={y}
              width={width}
              height={Math.max(barHeight, 1)}
              rx="1.5"
              fill="var(--series-1)"
              opacity={hovered === null || hovered === i ? 1 : 0.45}
              onMouseEnter={() => setHovered(i)}
              onMouseLeave={() => setHovered(null)}
            />
          );
        })}
      </svg>
      <div className="mt-1 flex text-xs text-muted-foreground">
        {data.map((entry, i) => (
          <div
            key={entry.month}
            className="text-center"
            style={{ width: `${barWidth}%` }}
            onMouseEnter={() => setHovered(i)}
            onMouseLeave={() => setHovered(null)}
          >
            {monthLabel(entry.month)}
          </div>
        ))}
      </div>
      {hovered !== null && (
        <div
          className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md"
          style={{ left: `${hovered * barWidth + barWidth / 2}%` }}
        >
          <div className="font-medium">{monthLabel(data[hovered].month)}</div>
          <div>${Math.round(data[hovered].gpu).toLocaleString()} GPU</div>
          <div className="text-muted-foreground">{data[hovered].units} units</div>
        </div>
      )}
    </div>
  );
};

export default GpuByMonthChart;
