import { useEffect, useState } from "react";
import { payrollRunsApi, fmtDate, weekday, type PayrollSettings } from "@/lib/payrollRunsApi";

// The next paydays with today's payroll settings, under Payroll on Settings > Book Rules. `version` changes after a
// save, so it shows the effect of a change at once.
export default function PaydayPreview({ version }: { version: number }) {
  const [data, setData] = useState<PayrollSettings | null>(null);
  useEffect(() => {
    payrollRunsApi
      .settings()
      .then(setData)
      .catch(() => setData(null));
  }, [version]);
  if (!data) return null;
  return (
    <div className="flex flex-col gap-2 rounded-md border bg-muted/30 p-3 text-sm">
      <div className="font-medium">The next paydays, with these settings</div>
      <p className="text-xs text-muted-foreground">{data.rule_text}</p>
      <div className="grid gap-4 md:grid-cols-3">
        {(
          [
            ["Wholesale (1st and 15th)", data.upcoming.wholesale],
            ["Buy Center and Retail (every other Friday)", data.upcoming.bc],
          ] as const
        ).map(([title, days]) => (
          <div key={title}>
            <div className="mb-1 text-xs font-medium">{title}</div>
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
          <div className="mb-1 text-xs font-medium">Next US bank holidays</div>
          <ul className="flex flex-col gap-0.5">
            {data.holidays.map((h) => (
              <li key={h.date} className="tabular-nums">
                {fmtDate(h.date)} {h.name}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
