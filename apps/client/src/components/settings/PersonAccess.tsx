import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { AccessOverride, AccessPermission } from "@/lib/api";

// What one person may do (Settings > Users, Show), readable at a glance (Michael, 2026-11-10): one small card per
// tab, every permission of that tab on its own line with ✓ or —, and a chip only where it is not simply the group's:
// "Given to this person", "Taken away from this person" (struck through) or "Tech Support: always". Hovering a chip
// gives the reason, who and when. The limits (own cars / own payroll row) are said plainly in an amber box on top.

const LIMIT_WORDS: Record<string, string> = {
  "vehicles.own_only": "their own cars (and their own rep page)",
  "payroll.own_row_only": "their own payroll row",
};

const chip = "ml-2 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold";

export default function PersonAccess({
  name,
  groupLabel,
  isTechSupport,
  active,
  permissions,
  effective,
  overrides,
}: {
  name: string;
  groupLabel: string;
  isTechSupport: boolean;
  active: boolean;
  permissions: AccessPermission[];
  effective: { key: string; from: "tech_support" | "group" | "grant" }[];
  overrides: AccessOverride[];
}) {
  const [onlyHave, setOnlyHave] = useState(false);
  const has = new Map(effective.map((e) => [e.key, e.from]));
  const ov = new Map(overrides.map((o) => [o.permission, o]));
  const why = (o: AccessOverride) => `${o.reason} — ${o.created_by ?? "someone"}, ${new Date(o.created_at).toLocaleDateString()}`;

  const limits = permissions.filter((p) => p.kind === "limit" && has.has(p.key));
  const tabs: { heading: string; rows: AccessPermission[] }[] = [];
  for (const p of permissions) {
    if (p.kind === "limit") continue;
    if (onlyHave && !has.has(p.key)) continue;
    const t = tabs.find((x) => x.heading === p.heading);
    if (t) t.rows.push(p);
    else tabs.push({ heading: p.heading, rows: [p] });
  }

  return (
    <div className="flex flex-col gap-3" data-person-access={name}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold">What {name} may do</div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyHave} onChange={(e) => setOnlyHave(e.target.checked)} /> Show only what they have
        </label>
      </div>
      {!active && <p className="text-sm text-muted-foreground">Turned off: nothing while they are off. This is what they would have if turned back on.</p>}
      {limits.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="font-semibold">Limited: </span>
          sees only {limits.map((p) => LIMIT_WORDS[p.key] ?? p.label.toLowerCase()).join(" and ")}.
          {limits.some((p) => ov.get(p.key)?.effect === "grant") && <span className="ml-1">(A limit added for this person.)</span>}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {isTechSupport ? "Tech Support always has every permission." : `Ticks without a label come from the group: ${groupLabel}.`}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tabs.map((t) => (
          <Card key={t.heading} data-access-tab={t.heading}>
            <CardHeader className="px-3 pb-1 pt-3">
              <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.heading}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 px-3 pb-3">
              {t.rows.map((p) => {
                const from = has.get(p.key);
                const o = ov.get(p.key);
                const removed = !from && o?.effect === "remove";
                return (
                  <div key={p.key} className="flex items-start justify-between gap-2 text-sm" title={p.description} data-perm={p.key}>
                    <span className="flex items-start gap-2">
                      {from ? (
                        <span className="font-bold text-green-700 dark:text-green-400" aria-label="yes">
                          ✓
                        </span>
                      ) : (
                        <span className="text-muted-foreground" aria-label="no">
                          —
                        </span>
                      )}
                      <span className={from ? "" : removed ? "text-muted-foreground line-through" : "text-muted-foreground"}>{p.label}</span>
                    </span>
                    {from === "tech_support" && <span className={`${chip} bg-muted text-muted-foreground`}>Tech Support: always</span>}
                    {from === "grant" && o && (
                      <span className={`${chip} bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200`} title={why(o)}>
                        Given to this person
                      </span>
                    )}
                    {removed && o && (
                      <span className={`${chip} bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200`} title={why(o)}>
                        Taken away from this person
                      </span>
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
