import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { HelpTerm } from "@/components/HelpTerm";

interface StatTileProps {
  label: string;
  value: string;
  sublabel?: string;
  negative?: boolean;
  // when set, the tile is a button that opens the cars behind the number
  onClick?: () => void;
}

const StatTile = ({ label, value, sublabel, negative, onClick }: StatTileProps) => {
  const body = (
    <CardContent className="p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground"><HelpTerm text={label} /></div>
      <div className={cn("mt-1 text-2xl font-semibold", negative ? "text-destructive" : "text-foreground")}>{value}</div>
      {sublabel && <div className="mt-1 text-xs text-muted-foreground">{sublabel}</div>}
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
};

export default StatTile;
