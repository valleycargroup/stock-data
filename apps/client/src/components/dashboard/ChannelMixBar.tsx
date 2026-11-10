import { HelpTerm } from "@/components/HelpTerm";
import type { ChannelMixEntry } from "@/lib/api";

// Fixed color order - never cycled - matching the channel identity used
// throughout the prototype (Wholesale/BC regular/BC fleet/BC driveway get a
// categorical color each; Trade and anything unclassified stay neutral gray
// since they're a source vehicles arrived through, not a lane sold into).
const CHANNEL_COLORS: Record<string, string> = {
  Wholesale: "var(--series-1)",
  "BC regular": "var(--series-2)",
  "BC fleet": "var(--series-3)",
  "BC driveway": "var(--series-4)",
};

function colorFor(channel: string): string {
  return CHANNEL_COLORS[channel] || "var(--series-neutral)";
}

interface ChannelMixBarProps {
  data: ChannelMixEntry[];
}

const ChannelMixBar = ({ data }: ChannelMixBarProps) => {
  const total = data.reduce((s, d) => s + d.units, 0);
  if (total === 0) {
    return <p className="text-sm text-muted-foreground">No sales in this year yet.</p>;
  }

  return (
    <div>
      <div className="flex h-6 w-full overflow-hidden rounded-md">
        {data.map((entry, i) => {
          const pct = (entry.units / total) * 100;
          return (
            <div
              key={entry.channel}
              className="h-full"
              style={{
                width: `${pct}%`,
                backgroundColor: colorFor(entry.channel),
                marginLeft: i === 0 ? 0 : "2px",
              }}
              title={`${entry.channel}: ${entry.units} units (${pct.toFixed(1)}%)`}
            />
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
        {data.map((entry) => (
          <div key={entry.channel} className="flex items-center gap-1.5 text-sm">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: colorFor(entry.channel) }}
            />
            <span className="text-foreground"><HelpTerm text={entry.channel} /></span>
            <span className="text-muted-foreground">{entry.units}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default ChannelMixBar;
