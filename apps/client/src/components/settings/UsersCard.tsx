import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { HelpTerm } from "@/components/HelpTerm";
import { usersApi, type AccessPermission, type RepName, type UserAction, type UserRow, type UsersData } from "@/lib/api";
import { useAccessChange } from "@/components/settings/useAccessChange";
import PersonAccess from "@/components/settings/PersonAccess";

// Settings > Users (Manage access; Tech Support by default): Stock Data's own logins, one place per person. Add a
// person (a temporary password is shown once to copy; nothing is emailed; they choose their own at first sign-in),
// edit their name / email / group / rep name, give or take away one permission, reset their password, turn them
// off or on. Nobody is ever deleted. Every change asks why and goes through the same steps as Access
// (useAccessChange: who loses what, the red warning when needed, the change log with Restore). The server:
// apps/server/src/routes/users.route.ts and lib/accessChanges.ts.

const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const when = (v: string | null) => (v ? new Date(v).toLocaleString() : "—");
const day = (v: string | null) => (v ? new Date(v).toLocaleDateString() : "—");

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

interface PersonForm {
  full_name: string;
  email: string;
  group: string;
  staff_id: string;
}

// Add a person, or edit one: name, email, group, and the rep name for groups limited to their own cars / payroll row
function PersonDialog({
  open,
  user,
  data,
  reps,
  busy,
  onClose,
  onNext,
}: {
  open: boolean;
  user: UserRow | null;
  data: UsersData;
  reps: RepName[] | null;
  busy: boolean;
  onClose: () => void;
  onNext: (f: PersonForm) => void;
}) {
  const [f, setF] = useState<PersonForm>({ full_name: "", email: "", group: "", staff_id: "" });
  useEffect(() => {
    if (open) setF({ full_name: user?.full_name ?? "", email: user?.email ?? "", group: user?.group ?? "", staff_id: user?.staff_id ?? "" });
  }, [open, user]);
  const limited = !!data.groups.find((g) => g.key === f.group)?.limited;
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim());
  const ok = f.full_name.trim().length >= 2 && emailOk && !!f.group && (!limited || !!f.staff_id);
  // the person's own rep name stays pickable even if it is not in the book any more
  const options = useMemo(() => {
    const list = [...(reps ?? [])];
    if (user?.staff_id && !list.some((r) => r.staff_id === user.staff_id)) list.unshift({ staff_id: user.staff_id, cars: 0, bought: 0, sold: 0, used_by: [] });
    return list;
  }, [reps, user]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{user ? `Edit ${user.full_name || user.email}` : "Add a person"}</DialogTitle>
          <DialogDescription>
            {user
              ? "Name, email, group and rep name. Extra or removed permissions are under Show on the list."
              : "They get a temporary password, shown to you once on the next step. Nothing is emailed: give it to them yourself. They choose their own password the first time they sign in."}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-3 text-sm">
          <label className="flex flex-col gap-1">
            <span>Name</span>
            <Input id="user-name" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} placeholder="e.g. Michelle Grant" />
          </label>
          <label className="flex flex-col gap-1">
            <span>Email (what they sign in with)</span>
            <Input id="user-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="e.g. michelle@vehiclebuyers.com" autoComplete="off" />
            {f.email && !emailOk && <span className="text-xs text-destructive">Not an email address yet</span>}
          </label>
          <label className="flex flex-col gap-1">
            <span>Group (what they may see and do; set on the Access tab)</span>
            <select id="user-group" className={`${SELECT} w-full min-w-0`} value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })}>
              <option value="">Pick a group</option>
              {data.groups.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                  {g.limited ? " (only their own cars / payroll row)" : ""}
                </option>
              ))}
            </select>
          </label>
          {limited && (
            <label className="flex flex-col gap-1">
              <span>
                <HelpTerm text="Rep name" /> (the buyer / seller name on their cars in the book)
              </span>
              {reps === null ? (
                <Skeleton className="h-9 w-full" />
              ) : (
                <select id="user-rep" className={`${SELECT} w-full min-w-0`} value={f.staff_id} onChange={(e) => setF({ ...f, staff_id: e.target.value })}>
                  <option value="">Pick their rep name</option>
                  {options.map((r) => (
                    <option key={r.staff_id} value={r.staff_id}>
                      {r.staff_id} — {r.cars.toLocaleString()} cars ({r.bought.toLocaleString()} bought, {r.sold.toLocaleString()} sold)
                      {r.used_by.length ? ` · already: ${r.used_by.slice(0, 2).join(", ")}${r.used_by.length > 2 ? ` and ${r.used_by.length - 2} more` : ""}` : ""}
                    </option>
                  ))}
                </select>
              )}
              <span className="text-xs text-muted-foreground">
                This group sees only its own cars and payroll row, so the name must be one already in the book. Check the car count to pick the right person.
              </span>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!ok || busy} onClick={() => onNext(f)}>
              Next
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// The temporary password, shown once (it is never stored; only its hash is)
function TempPasswordDialog({ shown, onClose }: { shown: { name: string; email: string; password: string; reset: boolean } | null; onClose: () => void }) {
  const { toast } = useToast();
  async function copy() {
    if (!shown) return;
    try {
      await navigator.clipboard.writeText(shown.password);
      toast({ title: "Copied", description: "The temporary password is on your clipboard." });
    } catch {
      toast({ variant: "destructive", title: "Could not copy", description: "Select the password and copy it by hand." });
    }
  }
  return (
    <Dialog open={!!shown} onOpenChange={() => undefined}>
      <DialogContent className="max-w-md" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{shown?.reset ? `New temporary password for ${shown?.name}` : `${shown?.name} can sign in now`}</DialogTitle>
          <DialogDescription>Shown this once only. Nothing is emailed: give it to them yourself.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-sm">
          <div className="rounded-md border p-3">
            <div className="text-xs text-muted-foreground">Email</div>
            <div className="font-medium">{shown?.email}</div>
            <div className="mt-2 text-xs text-muted-foreground">Temporary password</div>
            <div id="temp-password" className="select-all font-mono text-lg font-semibold tracking-wide">
              {shown?.password}
            </div>
          </div>
          <p className="text-muted-foreground">
            They sign in with it at this site and must choose their own password straight away.{shown?.reset ? " Anywhere they were signed in has been signed out." : ""}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => void copy()}>
              Copy password
            </Button>
            <Button onClick={onClose}>Done, I have it</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const UsersCard = () => {
  const { toast } = useToast();
  const [data, setData] = useState<UsersData | null>(null);
  const [reps, setReps] = useState<RepName[] | null>(null);
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"all" | "on" | "off">("all");
  const [dialog, setDialog] = useState<{ user: UserRow | null } | null>(null);
  const [temp, setTemp] = useState<{ name: string; email: string; password: string; reset: boolean } | null>(null);
  const [openUser, setOpenUser] = useState<string | null>(null);
  const [addPerm, setAddPerm] = useState<{ permission: string; effect: "grant" | "remove" }>({ permission: "", effect: "grant" });

  const load = useCallback(() => {
    usersApi.get().then(setData).catch((e) => toast({ variant: "destructive", title: "Failed to load users", description: e instanceof Error ? e.message : undefined }));
  }, [toast]);
  useEffect(load, [load]);
  const ch = useAccessChange(load);

  const headings = useMemo(() => {
    const out: { heading: string; rows: AccessPermission[] }[] = [];
    for (const x of data?.permissions ?? []) {
      if (x.tech_only) continue; // cannot be given to anyone
      const h = out.find((y) => y.heading === x.heading);
      if (h) h.rows.push(x);
      else out.push({ heading: x.heading, rows: [x] });
    }
    return out;
  }, [data]);

  if (!data) return <Skeleton className="h-64 w-full" />;
  const groupLabel = (k: string) => data.groups.find((g) => g.key === k)?.label ?? k;
  const label = (k: string) => data.permissions.find((x) => x.key === k)?.label ?? k;
  const name = (u: UserRow) => u.full_name || u.email;
  const needle = q.trim().toLowerCase();
  const rows = data.users.filter(
    (u) =>
      (show === "all" || (show === "on" ? u.active : !u.active)) &&
      (!needle || [u.full_name ?? "", u.email, groupLabel(u.group), u.staff_id ?? ""].some((v) => v.toLowerCase().includes(needle))),
  ).sort((a, b) => Number(b.active) - Number(a.active) || name(a).localeCompare(name(b))); // people who are on first
  const offCount = data.users.filter((u) => !u.active).length;

  const openDialog = (user: UserRow | null) => {
    setDialog({ user });
    if (reps === null) usersApi.repNames().then(setReps).catch(() => setReps([]));
  };

  const run = (a: UserAction, title: string, action: string, done: string, note?: string, after?: (saved: { temporaryPassword?: string }) => void) =>
    void ch.custom(title, action, done, () => usersApi.change(a, { preview: true }), (x) => usersApi.change(a, x), { note, onSaved: after });

  function next(f: PersonForm) {
    const u = dialog?.user ?? null;
    const limited = !!data!.groups.find((g) => g.key === f.group)?.limited;
    const staff = limited ? f.staff_id || null : null;
    setDialog(null);
    if (!u) {
      const a: UserAction = { type: "user_add", full_name: f.full_name.trim(), email: f.email.trim(), group: f.group, staff_id: staff };
      run(a, `Add ${a.full_name} (${groupLabel(f.group)})`, "Add", `${a.full_name} added`, "Nobody loses access. Next you see their temporary password, once.", (s) => {
        if (s.temporaryPassword) setTemp({ name: a.full_name, email: a.email.toLowerCase(), password: s.temporaryPassword, reset: false });
      });
      return;
    }
    const a: UserAction = { type: "user_update", userId: u.id };
    if (f.full_name.trim() !== (u.full_name ?? "")) a.full_name = f.full_name.trim();
    if (f.email.trim().toLowerCase() !== u.email) a.email = f.email.trim();
    if (f.group !== u.group) a.group = f.group;
    if ((staff ?? null) !== (u.staff_id ?? null)) a.staff_id = staff;
    if (Object.keys(a).length === 2) {
      toast({ title: "Nothing to change" });
      return;
    }
    run(a, `Edit ${name(u)}`, "Save", `${name(u)} saved`);
  }

  return (
    <div className="flex flex-col gap-6">
      {ch.dialog}
      <PersonDialog open={!!dialog} user={dialog?.user ?? null} data={data} reps={reps} busy={ch.busy} onClose={() => setDialog(null)} onNext={next} />
      <TempPasswordDialog shown={temp} onClose={() => setTemp(null)} />

      <Section
        title="Users"
        note={
          <>
            Everyone with a Stock Data login, with their own email and password (not the CRM&apos;s sign-in). &quot;Can sign in&quot; says whether the login is on:
            Turn off signs them out at once and stops them signing in (nothing of theirs is removed); Turn on lets them sign in again. Nobody is ever deleted.
            What each group may do is on the{" "}
            <Link to="/settings?tab=access" className="underline">
              Access
            </Link>{" "}
            tab. Every change asks why and is in the Change log.
          </>
        }
        right={
          <Button size="sm" disabled={ch.busy} onClick={() => openDialog(null)}>
            Add a person
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          {/* a search box, not a sign-in: password managers must not offer to fill it */}
          <Input id="users-search" className="h-9 w-72" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find by name, email, group or rep name" autoComplete="off" name="users-search" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" />
          <select className={SELECT} value={show} onChange={(e) => setShow(e.target.value as "all" | "on" | "off")} aria-label="Show">
            <option value="all">Everyone ({data.users.length})</option>
            <option value="on">Can sign in ({data.users.length - offCount})</option>
            <option value="off">Turned off: cannot sign in ({offCount})</option>
          </select>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name / email</TableHead>
                <TableHead>
                  <HelpTerm text="Group" />
                </TableHead>
                <TableHead>
                  <HelpTerm text="Rep name" />
                </TableHead>
                <TableHead title="Whether this login can sign in to Stock Data. Turn off stops it at once (nothing of theirs is removed); Turn on lets them sign in again.">Can sign in</TableHead>
                <TableHead>Last sign-in / added</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-muted-foreground">
                    Nobody matches.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((u) => {
                const isTs = u.group === "tech_support";
                const open = openUser === u.id;
                const me = u.id === data.me;
                return (
                  <Fragment key={u.id}>
                    <TableRow className={u.active ? "" : "opacity-60"} data-user-row={u.email}>
                      <TableCell className="align-top">
                        <div className="font-medium">
                          {name(u)}
                          {me && <span className="ml-1 text-xs text-muted-foreground">(you)</span>}
                        </div>
                        <div className="text-xs text-muted-foreground">{u.email}</div>
                        {u.must_change_password && u.active && <div className="text-xs text-amber-700 dark:text-amber-400">temporary password: must choose their own</div>}
                      </TableCell>
                      <TableCell className="align-top">
                        {groupLabel(u.group)}
                        {u.overrides.length > 0 && (
                          <div className="text-xs text-muted-foreground">
                            {u.overrides.length} permission{u.overrides.length === 1 ? "" : "s"} changed for them
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="align-top">{u.staff_id || "—"}</TableCell>
                      <TableCell className="align-top">
                        {u.active ? (
                          <span className="font-semibold text-green-700 dark:text-green-400">Yes</span>
                        ) : (
                          <span title={u.active_reason ?? ""} className="block max-w-[9rem] [overflow-wrap:anywhere]">
                            <span className="font-semibold">No, turned off</span>
                            <span className="block text-xs text-muted-foreground">
                              {day(u.active_changed_at)}
                              {u.active_changed_by ? ` by ${u.active_changed_by}` : ""}
                            </span>
                            {u.active_reason && <span className="block max-w-[10rem] text-xs text-muted-foreground">“{u.active_reason}”</span>}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="whitespace-nowrap">{u.last_login_at ? when(u.last_login_at) : "never signed in"}</div>
                        <div className="max-w-[11rem] text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          added {day(u.created_at)} {u.created_by ? `by ${u.created_by}` : "(set up locally)"}
                        </div>
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="ml-auto flex w-44 flex-wrap justify-end gap-1 [&_button]:h-7 [&_button]:px-2 [&_button]:text-xs">
                          <Button size="sm" variant="outline" disabled={ch.busy} onClick={() => openDialog(u)}>
                            Edit
                          </Button>
                          {!me && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={ch.busy}
                              onClick={() =>
                                run(
                                  { type: "user_password", userId: u.id },
                                  `Reset ${name(u)}'s password`,
                                  "Reset password",
                                  `${name(u)}: temporary password set`,
                                  "Next you see their temporary password, once.",
                                  (s) => s.temporaryPassword && setTemp({ name: name(u), email: u.email, password: s.temporaryPassword, reset: true }),
                                )
                              }
                            >
                              Reset password
                            </Button>
                          )}
                          {!me && (
                            <Button
                              size="sm"
                              variant={u.active ? "outline" : "default"}
                              disabled={ch.busy}
                              onClick={() =>
                                u.active
                                  ? run(
                                      { type: "user_active", userId: u.id, active: false },
                                      `Turn off ${name(u)}`,
                                      "Turn off",
                                      `${name(u)} turned off`,
                                      "Only this person is affected.",
                                    )
                                  : run({ type: "user_active", userId: u.id, active: true }, `Turn ${name(u)} back on`, "Turn on", `${name(u)} turned on`, "Nobody loses access.")
                              }
                            >
                              {u.active ? "Turn off" : "Turn on"}
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" onClick={() => setOpenUser(open ? null : u.id)}>
                            {open ? "Hide" : "Show"}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                    {open && (
                      <TableRow>
                        <TableCell colSpan={6} className="bg-muted/30">
                          <div className="flex flex-col gap-4">
                            <div className="flex max-w-xl flex-col gap-2 text-sm">
                              <div className="font-semibold">
                                <HelpTerm text="Extra permission" /> / <HelpTerm text="Taken away" />
                              </div>
                              {u.overrides.length === 0 ? (
                                <span className="text-muted-foreground">None: exactly what the group says.</span>
                              ) : (
                                u.overrides.map((o) => (
                                  <div key={o.permission} className="flex items-start gap-2">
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
                                ))
                              )}
                              <div className="mt-2 font-semibold">Give or take away one permission</div>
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
                            <PersonAccess
                              name={name(u)}
                              groupLabel={groupLabel(u.group)}
                              isTechSupport={isTs}
                              active={u.active}
                              permissions={data.permissions}
                              effective={u.effective}
                              overrides={u.overrides}
                            />
                            {u.password_changed_at && <p className="text-xs text-muted-foreground">Password last set {when(u.password_changed_at)}.</p>}
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
        <p className="text-xs text-muted-foreground">
          Test logins have emails ending @test.stockdata.local; “Clear all test data” on the Testing page turns them off. Signing in shows “This account is turned off” to anyone turned off.
        </p>
      </Section>
    </div>
  );
};

export default UsersCard;

