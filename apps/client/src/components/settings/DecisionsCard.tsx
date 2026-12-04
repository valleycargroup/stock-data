import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { DecisionSetting } from "@/lib/api";

// Settings > Decisions: the choices made where the old sheets and notes didn't settle a question. Each row shows
// the choice in use; picking another takes effect within a few seconds (no release) and is kept in the Change log.
// The choice marked "(chosen)" is the default; picking it again undoes a change.
export default function DecisionsCard({
  decisions,
  busy,
  onSave,
}: {
  decisions: DecisionSetting[];
  busy: boolean;
  onSave: (name: string, value: boolean | number, done: string) => void;
}) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">Decisions</CardTitle>
        <p className="text-sm text-muted-foreground">
          Choices made where the old spreadsheets didn't settle a question. The one marked "(chosen)" is how Stock Data works unless changed here; pick it again to
          put it back. Every change is in the Change log tab.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {decisions.map((d) => (
          <fieldset key={d.name} className="flex flex-col gap-1.5 rounded-md border p-3" data-testid={`decision-${d.name}`}>
            <legend className="px-1 text-sm font-medium">{d.label}</legend>
            <p className="text-xs text-muted-foreground">{d.help}</p>
            {d.choices.map((c) => (
              <label key={String(c.value)} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`decision-${d.name}`}
                  checked={d.value === c.value}
                  disabled={busy}
                  onChange={() => onSave(d.name, c.value, `${d.label}: ${c.label}`)}
                />
                {c.label}
              </label>
            ))}
          </fieldset>
        ))}
      </CardContent>
    </Card>
  );
}
