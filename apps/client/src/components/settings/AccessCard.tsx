import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Link } from "react-router-dom";
import { useToast } from "@/hooks/use-toast";
import { HelpTerm } from "@/components/HelpTerm";
import { accessApi, type AccessData, type AccessGroup, type AccessPermission, type AccessUser } from "@/lib/api";
import { useAccessChange } from "@/components/settings/useAccessChange";

// Settings > Access (Manage access; Tech Support by default). Modelled on the CRM's Security Groups: a grid of
// permissions (rows, by tab) x groups (columns) with tick boxes, the groups themselves (add, rename, copy), and the
// people (their group, permissions given to or taken from them, and what they end up with and why). Tech Support
// always has everything and cannot be edited. Every change asks why and is kept in the Change log with Restore;
// a change that takes access away from someone goes through the shared warning first.

const SELECT = "h-8 rounded-md border border-input bg-background px-2 text-sm";
const FROM: Record<string, string> = { group: "group", grant: "given", tech_support: "Tech Support" };

function Section({ title, note, children, right }: { title: ReactNode; note?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0 pb-2">
        <div>
          <CardTitle className="text-base font-semibold">{title}</CardTitle>
          {note && <p className="mt-1 text-sm text-muted-foreground">{note}</p>}
        </div>
        {right}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">{children}</CardContent>
    </Card>
  );
}

// add a group (optionally copying another's ticks) or rename / describe one
function GroupDialog({ open, group, groups, onClose, onSave }: { open: boolean; group: AccessGroup | null; groups: AccessGroup[]; onClose: () => void; onSave: (label: string, description: string, copyFrom: string | null) => void }) {
  const [label, setLabel] = useState("");
  const [description, setDescription] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  useEffect(() => {
    if (open) {
      setLabel(group?.label ?? "");
      setDescription(group?.description ?? "");
      setCopyFrom("");
    }
  }, [open, group]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{group ? `Rename ${group.label}` : "Add a group"}</DialogTitle>
          <DialogDescription>{group ? "The name and what the group is for. Its permissions are changed in the grid." : "A new group starts with nothing ticked, or with the ticks of the group you copy."}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-sm">
          <label className="flex flex-col gap-1">
            <span>Name</span>
            <Input id="access-group-name" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Accounts payable" />
          </label>
          <label className="flex flex-col gap-1">
            <span>What it is for</span>
            <Input id="access-group-description" value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          {!group && (
            <label className="flex flex-col gap-1">
              <span>Copy the ticks of</span>
              <select id="access-group-copy" className={SELECT} value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                <option value="">Nothing (start empty)</option>
                {groups.map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={label.trim().length < 2} onClick={() => onSave(label.trim(), description.trim(), copyFrom || null)}>
              {group ? "Next" : "Add"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const AccessCard = () => {
  const { toast } = useToast();
  const [data, setData] = useState<AccessData | null>(null);
  const [groupDialog, setGroupDialog] = useState<{ group: AccessGroup | null } | null>(null);

  const load = useCallback(() => {
    accessApi.get().then(setData).catch((e) => toast({ variant: "destructive", title: "Failed to load access", description: e instanceof Error ? e.message : undefined }));
  }, [toast]);
  useEffect(load, [load]);
  const ch = useAccessChange(load);

  const perm = useMemo(() => new Map((data?.permissions ?? []).map((x) => [x.key, x])), [data]);
  const headings = useMemo(() => {
    const out: { heading: string; rows: AccessPermission[] }[] = [];
    for (const x of data?.permissions ?? []) {
      const h = out.find((y) => y.heading === x.heading);
      if (h) h.rows.push(x);
      else out.push({ heading: x.heading, rows: [x] });
    }
    return out;
  }, [data]);

  if (!data) return <Skeleton className="h-64 w-full" />;
  const groupLabel = (k: string) => data.groups.find((g) => g.key === k)?.label ?? k;
  const label = (k: string) => perm.get(k)?.label ?? k;
  const name = (u: AccessUser) => u.full_name || u.email;

  const tick = (g: AccessGroup, x: AccessPermission, on: boolean) =>
    void ch.change(
      { type: "group_perm", group: g.key, permission: x.key, enabled: !on },
      on ? `Take "${x.label}" away from ${g.label}` : `Give ${g.label} "${x.label}"`,
      on ? "Take away" : "Give",
      `${g.label}: ${x.label} ${on ? "off" : "on"}`,
    );

  const payRunners = data.users.filter((u) => u.active && u.effective.some((e) => e.key === "payroll.view") && !u.effective.some((e) => e.key === "payroll.own_row_only"));

  return (
    <div className="flex flex-col gap-6">
      {ch.dialog}
      <GroupDialog
        open={!!groupDialog}
        group={groupDialog?.group ?? null}
        groups={data.groups}
        onClose={() => setGroupDialog(null)}
        onSave={(l, d, copyFrom) => {
          const g = groupDialog?.group;
          setGroupDialog(null);
          if (g) void ch.change({ type: "group_update", group: g.key, label: l, description: d }, `Rename ${g.label}`, "Save", `${g.label}: now ${l}`);
          else void ch.change({ type: "group_add", label: l, description: d, copyFrom }, `Add the group ${l}`, "Add", `${l} added`);
        }}
      />

      <Section
        title={<HelpTerm text="Permissions" />}
        note="Each row is one thing a person may see or do; each column is a group. Tick a box to give the group that permission. Tech Support always has every permission and cannot be changed. A Limit narrows what people see instead of letting them do more."
        right={
          <Button size="sm" variant="outline" disabled={ch.busy} onClick={() => setGroupDialog({ group: null })}>
            Add a group
          </Button>
        }
      >
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[18rem]">Permission</TableHead>
                {data.groups.map((g) => (
                  <TableHead key={g.key} className="min-w-[7rem] text-center align-bottom">
                    <div className="font-semibold text-foreground">{g.label}</div>
                    <div className="text-xs font-normal">{g.users} {g.users === 1 ? "person" : "people"}</div>
                    {!g.locked && (
                      <button className="text-xs font-normal underline" disabled={ch.busy} onClick={() => setGroupDialog({ group: g })}>
                        rename
                      </button>
                    )}
                    {/* a group someone added can be removed once nobody is in it; the six built-in groups stay */}
                    {!g.built_in && !g.locked && (
                      <button
                        className="ml-2 text-xs font-normal text-red-700 underline disabled:text-muted-foreground disabled:no-underline"
                        disabled={ch.busy || g.users > 0}
                        title={g.users > 0 ? `Move the ${g.users} ${g.users === 1 ? "person" : "people"} in ${g.label} to another group first (Users tab, Edit)` : `Remove the group ${g.label}`}
                        onClick={() => void ch.change({ type: "group_delete", group: g.key }, `Remove the group ${g.label}`, "Remove", `${g.label} removed`)}
                      >
                        remove
                      </button>
                    )}
                    {g.built_in && !g.locked && <div className="text-xs font-normal text-muted-foreground">built in</div>}
                    {g.locked && <div className="text-xs font-normal">always all</div>}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {headings.map((h) => (
                <Fragment key={h.heading}>
                  <TableRow className="bg-muted/50">
                    <TableCell colSpan={data.groups.length + 1} className="py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {h.heading}
                    </TableCell>
                  </TableRow>
                  {h.rows.map((x) => (
                    <TableRow key={x.key}>
                      <TableCell className="py-2 align-top">
                        <div className="font-medium">
                          {x.label}
                          {x.kind === "limit" && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">Limit</span>}
                        </div>
                        <div className="text-xs text-muted-foreground">{x.description}</div>
                      </TableCell>
                      {data.groups.map((g) => {
                        const on = g.permissions.includes(x.key);
                        return (
                          <TableCell key={g.key} className="py-2 text-center align-top">
                            {g.locked ? (
                              x.kind === "limit" ? <span className="text-muted-foreground">—</span> : <input type="checkbox" checked readOnly disabled aria-label={`${g.label}: ${x.label}`} />
                            ) : (
                              <input
                                type="checkbox"
                                checked={on}
                                disabled={ch.busy}
                                aria-label={`${g.label}: ${x.label}`}
                                data-access-cell={`${g.key}|${x.key}`}
                                onChange={() => tick(g, x, on)}
                              />
                            )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>

      <Section
        title={<HelpTerm text="Open and close pay runs" />}
        note="Who can open and close pay runs. It is a separate right on top of seeing the payroll totals, as Darren's 8 Sept notes asked. Each full admin is off until someone turns them on here; Tech Support always has it. This replaces the old Payroll access tab."
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Person</TableHead>
              <TableHead>Group</TableHead>
              <TableHead>Pay runs</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {payRunners.map((u) => {
              const src = u.effective.find((e) => e.key === "payroll.run")?.from;
              return (
                <TableRow key={u.id}>
                  <TableCell>
                    <div className="font-medium">{name(u)}</div>
                    <div className="text-xs text-muted-foreground">{u.email}</div>
                  </TableCell>
                  <TableCell>{groupLabel(u.group)}</TableCell>
                  <TableCell className={src ? "font-semibold text-green-700 dark:text-green-400" : "text-muted-foreground"}>{src ? `On (${FROM[src]})` : "Off"}</TableCell>
                  <TableCell className="text-right">
                    {src === "tech_support" ? (
                      <span className="text-xs text-muted-foreground">Always on</span>
                    ) : (
                      <Button
                        size="sm"
                        variant={src ? "outline" : "default"}
                        disabled={ch.busy}
                        onClick={() =>
                          void ch.change(
                            { type: "user_override", userId: u.id, permission: "payroll.run", effect: src ? (src === "grant" ? null : "remove") : "grant" },
                            src ? `Take pay runs away from ${name(u)}` : `Let ${name(u)} open and close pay runs`,
                            src ? "Take away" : "Give",
                            `${name(u)}: pay runs ${src ? "off" : "on"}`,
                          )
                        }
                      >
                        {src ? "Turn off" : "Turn on"}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Section>

      <Section title="People" note="Each person's group, permissions given to them or taken away from them, sign-in, password and on / off are on the Users tab: one place per person.">
        <div>
          <Button asChild size="sm" variant="outline">
            <Link to="/settings?tab=users">Open the Users tab</Link>
          </Button>
        </div>
      </Section>
    </div>
  );
};

export default AccessCard;
