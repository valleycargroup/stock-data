import { useState } from "react";
import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import type { PauseState } from "@/lib/api";

// The feed's pause switch (lib/feedPause.ts on the server): while paused, no pull runs from the
// button, the timer or the app's pings, so nothing from this app reaches the book.
export const PauseButton = ({
  app,
  pause,
  setPaused,
  onChanged,
}: {
  app: string;
  pause?: PauseState;
  setPaused: (paused: boolean) => Promise<PauseState>;
  onChanged: () => Promise<unknown> | void;
}) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  if (!pause) return null;

  async function toggle() {
    const next = !pause!.paused;
    if (next && !window.confirm(`Pause the ${app} sync? Nothing from ${app} will reach the book until you resume it.`)) return;
    setBusy(true);
    try {
      await setPaused(next);
      toast({ title: next ? `${app} sync paused` : `${app} sync resumed` });
      await onChanged();
    } catch (error) {
      toast({ variant: "destructive", title: "Not changed", description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant={pause.paused ? "default" : "outline"} onClick={toggle} disabled={busy} className="gap-2">
      {pause.paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
      {pause.paused ? "Resume sync" : "Pause sync"}
    </Button>
  );
};

export const PausedBanner = ({ app, pause }: { app: string; pause?: PauseState }) =>
  pause?.paused ? (
    <Card>
      <CardContent className="p-4 text-sm text-destructive">
        The {app} sync is paused{pause.changedBy ? ` (by ${pause.changedBy}` : ""}
        {pause.changedAt ? `${pause.changedBy ? ", " : " ("}${new Date(pause.changedAt).toLocaleString()})` : pause.changedBy ? ")" : ""}. Nothing
        from {app} reaches the book until it is resumed; what is shown below is from the last pull before the pause.
      </CardContent>
    </Card>
  ) : null;
