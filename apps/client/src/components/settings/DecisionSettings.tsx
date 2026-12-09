import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { decisionsApi, type DecisionSetting } from "@/lib/dashboardD2dApi";

// Settings > Connections > "How the book decides": choices made for questions Darren has not answered yet, each one
// switch that can be put back at once. The default is the choice made; every change is in the Change log.

export default function DecisionSettings({ onSaved }: { onSaved?: () => void }) {
  const { toast } = useToast();
  const [list, setList] = useState<DecisionSetting[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    decisionsApi.list().then(setList).catch((e) => toast({ variant: "destructive", title: "Failed to load", description: e instanceof Error ? e.message : undefined }));
  }, [toast]);
  useEffect(load, [load]);

  async function flip(d: DecisionSetting) {
    setBusy(true);
    try {
      await decisionsApi.save(d.name, !d.value);
      toast({ title: "Saved", description: `${d.label}: ${d.value ? "off" : "on"}` });
      load();
      onSaved?.();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not save", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  if (!list) return null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">How the book decides</CardTitle>
        <p className="text-sm text-muted-foreground">
          Questions about the book Darren has not settled yet. Each switch is set to the choice made for now and can be put back at once; the figures
          change the next time a page is opened.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {list.map((d) => {
          const on = !!d.value;
          return (
            <div key={d.name} className="flex items-start justify-between gap-6 rounded-md border p-4">
              <div className="flex flex-col gap-1">
                <span className="font-medium">{d.label}</span>
                <span className="text-sm text-muted-foreground">{d.explain}</span>
                <span className="text-xs text-muted-foreground">Starts {d.default ? "on" : "off"}.</span>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <span className={`text-sm font-semibold ${on ? "text-green-700 dark:text-green-400" : "text-muted-foreground"}`}>{on ? "On" : "Off"}</span>
                <Button size="sm" variant={on ? "outline" : "default"} disabled={busy} onClick={() => flip(d)}>
                  {on ? "Turn off" : "Turn on"}
                </Button>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
