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
import { accessApi, type AccessData, type AccessGroup, type AccessPermission, type AccessSwitch, type AccessUser } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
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

// Removing a group: its own warning. What goes (the group and its ticks), what does not (nobody is in it, so nobody
// loses access), that Restore in the Change log puts it back, and the group's name typed plus a reason to confirm.
function RemoveGroupDialog({ group, onClose, onDone }: { group: AccessGroup | null; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setTyped("");
    setReason("");
  }, [group]);
  if (!group) return null;
  const ok = typed.trim().toUpperCase() === group.label.trim().toUpperCase() && reason.trim().length >= 5;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Remove the group {group.label}?</DialogTitle>
          <DialogDescription>A group decides what everyone in it may see and do. Read what happens before you confirm.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-sm">
          <div className="rounded-md border border-red-200 bg-red-50 p-3">
            <div className="font-semibold">What happens</div>
            <ul className="ml-5 list-disc">
              <li>
                {group.label} and its {group.permissions.length} ticked permission{group.permissions.length === 1 ? "" : "s"} are removed from Access and from the
                Users tab&apos;s group list.
              </li>
              <li>It can be put back with Restore on its row in the Change log tab, with the same ticks.</li>
            </ul>
          </div>
          <div className="rounded-md border p-3">
            <div className="font-semibold">What does NOT happen</div>
            <ul className="ml-5 list-disc">
              <li>Nobody loses access: nobody is in this group (a group with people in it cannot be removed).</li>
              <li>No other group and no person&apos;s own permissions change.</li>
            </ul>
          </div>
          <label className="flex flex-col gap-1">
            <span>Why? (5 characters or more)</span>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Why remove the group" autoComplete="off" data-lpignore="true" data-1p-ignore="true" />
          </label>
          <label className="flex flex-col gap-1">
            <span>
              To confirm, type the group&apos;s name <b>{group.label}</b>
            </span>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type the group name to confirm" autoComplete="off" data-lpignore="true" data-1p-ignore="true" />
          </label>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={!ok || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await accessApi.change({ type: "group_delete", group: group.key }, { reason: reason.trim(), confirm: typed.trim() });
                toast({ title: "Saved", description: `${group.label} removed` });
                onClose();
                onDone();
              } catch (e) {
                toast({ variant: "destructive", title: "Could not remove the group", description: e instanceof Error ? e.message : undefined });
              } finally {
                setBusy(false);
              }
            }}
          >
            Remove {group.label}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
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
  const [removing, setRemoving] = useState<AccessGroup | null>(null);

  const load = useCallback(() => {
    accessApi.get().then(setData).catch((e) => toast({ variant: "destructive", title: "Failed to load access", description: e instanceof Error ? e.message : undefined }));
  }, [toast]);
  useEffect(load, [load]);
  const ch = useAccessChange(load);
  const { refresh } = useAuth();
  const [switching, setSwitching] = useState(false);
  const flip = async (x: AccessSwitch) => {
    setSwitching(true);
    try {
      await accessApi.setSwitch(x.name, !x.on);
      toast({ title: "Saved", description: `${x.label}: ${x.on ? "off" : "on"}` });
      load();
      void refresh(); // the sidebar follows
    } catch (e) {
      toast({ variant: "destructive", title: "Could not save", description: e instanceof Error ? e.message : undefined });
    } finally {
      setSwitching(false);
    }
  };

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

      <RemoveGroupDialog group={removing} onClose={() => setRemoving(null)} onDone={load} />

      <Section
        title="Tech Support only"
        note="These pages are kept to Tech Support while their switch is on. Access and Users are always Tech Support only and have no switch. Each change is in the Change log tab."
      >
        {data.switches.map((x) => (
          <div key={x.name} className="flex items-start justify-between gap-6 rounded-md border p-4" data-access-switch={x.name}>
            <div className="flex flex-col gap-1">
              <span className="font-medium">{x.label}</span>
              <span className="text-sm text-muted-foreground">{x.help}</span>
              {x.name === "forgotPassword" && x.on && !data.emailReady && (
                <span className="text-sm text-amber-700 dark:text-amber-400">This site cannot send email yet, so the sign-in page does not show the link.</span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className={`text-sm font-semibold ${x.on ? "text-green-700 dark:text-green-400" : "text-muted-foreground"}`}>{x.on ? "On" : "Off"}</span>
              <Button size="sm" variant={x.on ? "outline" : "default"} disabled={switching} onClick={() => void flip(x)}>
                {x.on ? "Turn off" : "Turn on"}
              </Button>
            </div>
          </div>
        ))}
      </Section>

      {/* Groups (Michael 2026-11-18: "should this be a section on its own with confirms, due to the importance"):
          a group decides what everyone in it may see and do, so adding, renaming and removing one have their own
          section, and removing has its own warning. */}
      <Section
        title="Groups"
        note="A group (a role) is a set of permissions; each person is in one group (Users tab). Changing a group changes what everyone in it may see and do. The built-in groups cannot be removed; a group someone added can be removed once nobody is in it."
        right={
          <Button size="sm" disabled={ch.busy} onClick={() => setGroupDialog({ group: null })}>
            Add a group
          </Button>
        }
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Group</TableHead>
              <TableHead>What it is for</TableHead>
              <TableHead className="text-right">People</TableHead>
              <TableHead className="text-right">Permissions</TableHead>
              <TableHead>Kind</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.groups.map((g) => (
              <TableRow key={g.key} className="align-top">
                <TableCell className="font-medium">{g.label}</TableCell>
                <TableCell className="max-w-[28rem] text-sm text-muted-foreground">{g.description || "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{g.users}</TableCell>
                <TableCell className="text-right tabular-nums">{g.locked ? "all" : g.permissions.length}</TableCell>
                <TableCell className="text-sm">{g.locked ? "Always everything (fixed)" : g.built_in ? "Built in" : "Added"}</TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  {!g.locked && (
                    <Button size="sm" variant="outline" className="h-7" disabled={ch.busy} onClick={() => setGroupDialog({ group: g })}>
                      Rename…
                    </Button>
                  )}
                  {!g.built_in && !g.locked && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="ml-2 h-7 border-red-300 text-red-700"
                      disabled={ch.busy || g.users > 0}
                      title={g.users > 0 ? `Move the ${g.users} ${g.users === 1 ? "person" : "people"} in ${g.label} to another group first (Users tab, Edit)` : undefined}
                      onClick={() => setRemoving(g)}
                    >
                      Remove…
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      <Section
        title={<HelpTerm text="Permissions" />}
        note="Each row is one thing a person may see or do; each column is a group. Tick a box to give the group that permission. Tech Support always has every permission and cannot be changed. A Limit narrows what people see instead of letting them do more."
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
                            ) : x.tech_only ? (
                              <span className="text-xs text-muted-foreground">Tech Support only</span>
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
        note="Who can open and close pay runs. It is a separate right on top of seeing the payroll totals. Each full admin is off until someone turns them on here; Tech Support always has it. This replaces the old Payroll access tab."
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
