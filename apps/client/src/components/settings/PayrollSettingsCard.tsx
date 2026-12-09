import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { payrollRunsApi, fmtDate, weekday, type PayrollSettings } from "@/lib/payrollRunsApi";

// payroll package (2026-12-04): Settings > Payroll. The payroll questions Darren has not answered yet, each set the
// practical way for now and changeable here without a release. A change applies from the next time the Pay run
// is opened, and is kept in the Change log.

const PayrollSettingsCard = () => {
  const { toast } = useToast();
  const [data, setData] = useState<PayrollSettings | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      payrollRunsApi
        .settings()
        .then(setData)
        .catch((e) => toast({ variant: "destructive", title: "Payroll settings not loaded", description: e instanceof Error ? e.message : undefined })),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function save(name: string, label: string, value: boolean | number) {
    setBusy(true);
    try {
      await payrollRunsApi.saveSetting(name, value);
      toast({ title: "Saved", description: label });
      await load();
    } catch (e) {
      toast({ variant: "destructive", title: "Not saved", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <Skeleton className="h-60 w-full" />;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">Payroll</CardTitle>
          <p className="text-sm text-muted-foreground">
            Questions about pay that are still open. Each is set the practical way for now; change one here and the Pay run follows it the next time it is opened. The starting choice is marked.
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {data.settings.map((s) => {
            const isDefault = s.value === s.default;
            if (s.name === "payWeekendRule") {
              const before = Number(s.value) === 1;
              return (
                <div key={s.name} className="flex items-start justify-between gap-6 rounded-md border p-4">
                  <div className="flex flex-col gap-1">
                    <span className="font-medium">{s.label}</span>
                    <span className="text-sm text-muted-foreground">The Monday after (the starting choice), or the Friday before.</span>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button size="sm" variant={!before ? "default" : "outline"} disabled={busy || !before} onClick={() => save(s.name, `${s.label}: the Monday after`, 0)}>
                      Monday after
                    </Button>
                    <Button size="sm" variant={before ? "default" : "outline"} disabled={busy || before} onClick={() => save(s.name, `${s.label}: the Friday before`, 1)}>
                      Friday before
                    </Button>
                  </div>
                </div>
              );
            }
            const on = !!s.value;
            return (
              <div key={s.name} className="flex items-start justify-between gap-6 rounded-md border p-4">
                <div className="flex flex-col gap-1">
                  <span className="font-medium">{s.label}</span>
                  <span className="text-sm text-muted-foreground">
                    {s.help} {isDefault ? "(the starting choice)" : `(the starting choice is ${s.default ? "on" : "off"})`}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className={`text-sm font-semibold ${on ? "text-green-700 dark:text-green-400" : "text-muted-foreground"}`}>{on ? "On" : "Off"}</span>
                  <Button size="sm" variant={on ? "outline" : "default"} disabled={busy} onClick={() => save(s.name, `${s.label}: ${on ? "off" : "on"}`, !on)}>
                    {on ? "Turn off" : "Turn on"}
                  </Button>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">The next paydays, with these settings</CardTitle>
          <p className="text-sm text-muted-foreground">{data.rule_text}</p>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm md:grid-cols-3">
          {(
            [
              ["Wholesale (1st and 15th)", data.upcoming.wholesale],
              ["Buy Center and Retail (every other Friday)", data.upcoming.bc],
            ] as const
          ).map(([title, days]) => (
            <div key={title}>
              <div className="mb-1 font-medium">{title}</div>
              <ul className="flex flex-col gap-0.5">
                {days.map((d) => (
                  <li key={d.scheduled} className="tabular-nums">
                    {weekday(d.pay_date)} {fmtDate(d.pay_date)}
                    {d.moved && <span className="text-muted-foreground"> (moved off {d.moved} {fmtDate(d.scheduled)})</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div>
            <div className="mb-1 font-medium">Next US bank holidays</div>
            <ul className="flex flex-col gap-0.5">
              {data.holidays.map((h) => (
                <li key={h.date} className="tabular-nums">
                  {fmtDate(h.date)} {h.name}
                </li>
              ))}
            </ul>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default PayrollSettingsCard;
