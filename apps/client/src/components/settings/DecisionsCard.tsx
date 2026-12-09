import { Fragment, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { DecisionSetting } from "@/lib/api";
import PaydayPreview from "./PaydayPreview";

// Settings > Decisions: every choice about how the book counts, grouped by area (server lib/decisions.ts). Each shows
// the choice in use; picking another takes effect within a few seconds (no release) and is kept in the Change log.
// The starting choice is marked; picking it again undoes a change. "Asked Darren" marks a question sent to him,
// "Darren's rule" a starting choice taken from his code or notes.
export default function DecisionsCard({
  decisions,
  groups,
  busy,
  onSave,
}: {
  decisions: DecisionSetting[];
  groups: { group: string; about: string }[];
  busy: boolean;
  onSave: (name: string, value: boolean | number, done: string) => Promise<void> | void;
}) {
  const [version, setVersion] = useState(0);
  const changed = decisions.filter((d) => d.value !== d.starting).length;
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-md border bg-muted/40 p-4 text-sm">
        <p>
          <b>How the book counts.</b> Every choice Stock Data makes where Darren's spreadsheets didn't settle a question, in one place. The one in use is
          ticked. <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">Starting choice</span> marks how Stock Data works unless changed here;
          pick it again to put it back. A change applies within a few seconds and is in the Change log tab.
        </p>
        <p className="mt-1 text-muted-foreground">
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">Asked Darren</span> the question is with
          Darren; change it to match his answer.{" "}
          <span className="rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-900 dark:bg-sky-900/40 dark:text-sky-100">Darren's rule</span> the starting choice is what his
          spreadsheet or notes do. {changed ? `${changed} setting${changed === 1 ? " is" : "s are"} changed from the starting choice.` : "Everything is on its starting choice."}
        </p>
      </div>
      {groups.map((g) => {
        const list = decisions.filter((d) => d.group === g.group);
        if (!list.length) return null;
        return (
          <Card key={g.group}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-semibold">{g.group}</CardTitle>
              <p className="text-sm text-muted-foreground">{g.about}</p>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {list.map((d) => (
                <Fragment key={d.name}>
                  <fieldset className="flex flex-col gap-1.5 rounded-md border p-3" data-testid={`decision-${d.name}`}>
                    <legend className="flex flex-wrap items-center gap-2 px-1 text-sm font-medium">
                      {d.label}
                      {d.darren === "asked" && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">Asked Darren</span>
                      )}
                      {d.darren === "rule" && (
                        <span className="rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-900 dark:bg-sky-900/40 dark:text-sky-100">Darren's rule</span>
                      )}
                      {d.value !== d.starting && <span className="rounded bg-orange-100 px-1.5 py-0.5 text-xs font-medium text-orange-900">Changed</span>}
                    </legend>
                    <p className="text-xs text-muted-foreground">{d.help}</p>
                    {d.choices.map((c) => (
                      <label key={String(c.value)} className="flex items-center gap-2 text-sm">
                        <input
                          type="radio"
                          name={`decision-${d.name}`}
                          checked={d.value === c.value}
                          disabled={busy}
                          onChange={async () => {
                            await onSave(d.name, c.value, `${g.group}: ${d.label}: ${c.label}`);
                            setVersion((v) => v + 1);
                          }}
                        />
                        {c.label}
                        {c.value === d.starting && <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">Starting choice</span>}
                      </label>
                    ))}
                  </fieldset>
                </Fragment>
              ))}
              {g.group === "Payroll" && <PaydayPreview version={version} />}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
