import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
  const [openUser, setOpenUser] = useState<string | null>(null);
  const [addPerm, setAddPerm] = useState<{ permission: string; effect: "grant" | "remove" }>({ permission: "", effect: "grant" });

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
        note="Who can run payroll. Payroll is its own permission on top of seeing the payroll totals (Darren, 8 Sept); this replaces the old Payroll access tab."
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

      <Section
        title="People"
        note="Each person's group, any permission given to them or taken away from them (with why), and what they end up with. Show lists every permission and where it comes from."
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Person</TableHead>
              <TableHead>
                <HelpTerm text="Group" />
              </TableHead>
              <TableHead>
                <HelpTerm text="Extra permission" /> / <HelpTerm text="Taken away" />
              </TableHead>
              <TableHead className="text-right">
                <HelpTerm text="Permissions" />
              </TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.users.map((u) => {
              const isTs = u.group === "tech_support";
              const open = openUser === u.id;
              return (
                <Fragment key={u.id}>
                  <TableRow className={u.active ? "" : "opacity-60"}>
                    <TableCell className="align-top">
                      <div className="font-medium">
                        {name(u)}
                        {u.id === data.me && <span className="ml-1 text-xs text-muted-foreground">(you)</span>}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {u.email}
                        {!u.active && " · switched off"}
                      </div>
                    </TableCell>
                    <TableCell className="align-top">
                      <select
                        className={SELECT}
                        value={u.group}
                        disabled={ch.busy}
                        aria-label={`${name(u)}'s group`}
                        onChange={(e) =>
                          void ch.change({ type: "user_group", userId: u.id, group: e.target.value }, `Move ${name(u)} to ${groupLabel(e.target.value)}`, "Move", `${name(u)} is now in ${groupLabel(e.target.value)}`)
                        }
                      >
                        {data.groups.map((g) => (
                          <option key={g.key} value={g.key}>
                            {g.label}
                          </option>
                        ))}
                      </select>
                    </TableCell>
                    <TableCell className="align-top">
                      {u.overrides.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <div className="flex flex-col gap-1">
                          {u.overrides.map((o) => (
                            <div key={o.permission} className="flex items-start gap-2 text-sm">
                              <span className={o.effect === "grant" ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}>{o.effect === "grant" ? "+" : "−"}</span>
                              <span title={`${o.reason} — ${o.created_by ?? ""} ${new Date(o.created_at).toLocaleDateString()}`}>
                                {label(o.permission)}
                                <span className="block text-xs text-muted-foreground">{o.reason}</span>
                              </span>
                              <button
                                className="text-xs underline"
                                disabled={ch.busy}
                                onClick={() =>
                                  void ch.change(
                                    { type: "user_override", userId: u.id, permission: o.permission, effect: null },
                                    `Clear "${label(o.permission)}" for ${name(u)} (back to what the group says)`,
                                    "Clear",
                                    `${name(u)}: ${label(o.permission)} as the group says`,
                                  )
                                }
                              >
                                clear
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right align-top tabular-nums">{isTs ? "all" : u.effective.length}</TableCell>
                    <TableCell className="text-right align-top">
                      <Button size="sm" variant="outline" onClick={() => setOpenUser(open ? null : u.id)}>
                        {open ? "Hide" : "Show"}
                      </Button>
                    </TableCell>
                  </TableRow>
                  {open && (
                    <TableRow>
                      <TableCell colSpan={5} className="bg-muted/30">
                        <div className="grid gap-4 md:grid-cols-2">
                          <div>
                            <div className="mb-1 text-sm font-semibold">
                              What {name(u)} has (<HelpTerm text="where it comes from" />)
                            </div>
                            {headings.map((h) => {
                              const mine = h.rows.filter((x) => u.effective.some((e) => e.key === x.key));
                              if (!mine.length) return null;
                              return (
                                <div key={h.heading} className="mb-1 text-sm">
                                  <span className="text-xs font-semibold uppercase text-muted-foreground">{h.heading}: </span>
                                  {mine.map((x, i) => (
                                    <span key={x.key}>
                                      {i > 0 && ", "}
                                      {x.label} <span className="text-xs text-muted-foreground">({FROM[u.effective.find((e) => e.key === x.key)!.from]})</span>
                                    </span>
                                  ))}
                                </div>
                              );
                            })}
                            {u.effective.length === 0 && <p className="text-sm text-muted-foreground">Nothing: this person cannot open any tab.</p>}
                          </div>
                          <div className="flex flex-col gap-2 text-sm">
                            <div className="font-semibold">Give or take away one permission</div>
                            {isTs ? (
                              <p className="text-muted-foreground">Tech Support always has every permission. Move them to another group to limit them.</p>
                            ) : (
                              <>
                                <select className={SELECT} value={addPerm.permission} onChange={(e) => setAddPerm({ ...addPerm, permission: e.target.value })} aria-label="Permission">
                                  <option value="">Pick a permission</option>
                                  {headings.map((h) => (
                                    <optgroup key={h.heading} label={h.heading}>
                                      {h.rows.map((x) => (
                                        <option key={x.key} value={x.key}>
                                          {x.label}
                                          {x.kind === "limit" ? " (limit)" : ""}
                                        </option>
                                      ))}
                                    </optgroup>
                                  ))}
                                </select>
                                <div className="flex gap-3">
                                  <label className="flex items-center gap-1">
                                    <input type="radio" name={`effect-${u.id}`} checked={addPerm.effect === "grant"} onChange={() => setAddPerm({ ...addPerm, effect: "grant" })} /> give it
                                  </label>
                                  <label className="flex items-center gap-1">
                                    <input type="radio" name={`effect-${u.id}`} checked={addPerm.effect === "remove"} onChange={() => setAddPerm({ ...addPerm, effect: "remove" })} /> take it away
                                  </label>
                                </div>
                                <div>
                                  <Button
                                    size="sm"
                                    disabled={ch.busy || !addPerm.permission}
                                    onClick={() =>
                                      void ch.change(
                                        { type: "user_override", userId: u.id, permission: addPerm.permission, effect: addPerm.effect },
                                        addPerm.effect === "grant" ? `Give ${name(u)} "${label(addPerm.permission)}"` : `Take "${label(addPerm.permission)}" away from ${name(u)}`,
                                        addPerm.effect === "grant" ? "Give" : "Take away",
                                        `${name(u)}: ${label(addPerm.permission)} ${addPerm.effect === "grant" ? "given" : "taken away"}`,
                                      )
                                    }
                                  >
                                    Next
                                  </Button>
                                </div>
                                <p className="text-xs text-muted-foreground">You give the reason on the next step; it is shown here and kept in the change log.</p>
                              </>
                            )}
                          </div>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </Section>
    </div>
  );
};

export default AccessCard;
