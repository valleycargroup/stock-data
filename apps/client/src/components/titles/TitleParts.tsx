import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { HelpTerm } from "@/components/HelpTerm";

// Small pieces shared by the Titles page and its Driveway section.

export function Tile({ label, value, sub, negative, onClick }: { label: string; value: string; sub?: string; negative?: boolean; onClick?: () => void }) {
  const body = (
    <CardContent className="p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground"><HelpTerm text={label} /></div>
      <div className={cn("mt-1 text-2xl font-semibold tabular-nums", negative ? "text-destructive" : "text-foreground")}>{value}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
      {onClick && <div className="mt-1 text-xs text-primary">See the cars</div>}
    </CardContent>
  );
  if (!onClick) return <Card>{body}</Card>;
  return (
    <Card className="transition-colors hover:border-primary">
      <button type="button" onClick={onClick} className="w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {body}
      </button>
    </Card>
  );
}

export function CheckLine({ ok, badge, title, children }: { ok: boolean; badge: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2">
      <span
        className={cn(
          "min-w-[56px] rounded px-2 py-0.5 text-center text-xs font-semibold tabular-nums",
          ok ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" : "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
        )}
      >
        {badge}
      </span>
      <div className="text-sm">
        <div className="font-medium">{title}</div>
        {children && <div className="text-xs text-muted-foreground">{children}</div>}
      </div>
    </div>
  );
}
