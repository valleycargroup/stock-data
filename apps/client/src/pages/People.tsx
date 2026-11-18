import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can, peopleApi, type NameToCheck, type PeopleDirectory, type Person, type PersonUse } from "@/lib/api";

// People (Michael 2026-11-18): one record per person who buys, sells, books or is paid a commission, with a permanent
// id. Their names are every spelling the book uses ("also known as"); a person needs no login in any app. Step 1: the
// directory and its matching. The board, commissions and payroll still count by name until the next step.

const when = (v: string | null | undefined) => (v ? new Date(v).toLocaleString() : "—");
const n = (x: number) => x.toLocaleString();

function Chip({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{children}</span>;
}

function Uses({ uses }: { uses: PersonUse[] }) {
  if (!uses.length) return <span className="text-muted-foreground">not used in the book now</span>;
  return (
    <span>
      {uses
        .slice()
        .sort((a, b) => b.count - a.count)
        .map((u) => `${u.label} ${n(u.count)}`)
        .join(" · ")}
    </span>
  );
}

const HOW: Record<string, string> = { sheet: "from the book", hand: "linked by hand", rename: "an earlier name" };

function CheckRow({ c, people, manage, run }: { c: NameToCheck; people: Person[]; manage: boolean; run: (p: Promise<unknown>, done: string) => Promise<void> }) {
  const [mode, setMode] = useState<"" | "new" | "skip" | "other">("");
  const [text, setText] = useState("");
  const [pick, setPick] = useState("");
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <span className="font-semibold">{c.name}</span>
          {c.spellings.length > 1 || c.spellings[0] !== c.name ? <span className="ml-2 text-xs text-muted-foreground">typed as {c.spellings.map((s) => `"${s}"`).join(", ")}</span> : null}
        </div>
        <span className="text-xs text-muted-foreground">
          <Uses uses={c.uses} />
        </span>
      </div>
      {c.suggestions.length ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Could be:</span>
          {c.suggestions.map((s) => (
            <span key={s.personId} className="flex items-center gap-2 rounded-md bg-muted px-2 py-1">
              <span className="font-medium">{s.personName}</span>
              <span className="text-xs text-muted-foreground">({s.why})</span>
              {manage && (
                <Button size="sm" variant="outline" className="h-7" onClick={() => run(peopleApi.link(c.name, s.personId), `${c.name} is now one of ${s.personName}'s names`)}>
                  Link
                </Button>
              )}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No one close. Make a new person if this is someone, or Skip it.</p>
      )}
      {manage && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => (setMode(mode === "new" ? "" : "new"), setText(c.name))}>
            New person
          </Button>
          <Button size="sm" variant="outline" onClick={() => (setMode(mode === "other" ? "" : "other"), setPick(""))}>
            Link to someone else
          </Button>
          <Button size="sm" variant="outline" onClick={() => (setMode(mode === "skip" ? "" : "skip"), setText(""))}>
            Skip
          </Button>
          {mode === "new" && (
            <>
              <Input className="h-8 w-64" value={text} onChange={(e) => setText(e.target.value)} aria-label="The person's name" />
              <Button size="sm" disabled={!text.trim()} onClick={() => run(peopleApi.newPerson(c.name, text.trim()), `${text.trim()} added`)}>
                Add
              </Button>
            </>
          )}
          {mode === "other" && (
            <>
              <select className="h-8 rounded-md border bg-background px-2 text-sm" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Person">
                <option value="">Pick a person…</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <Button size="sm" disabled={!pick} onClick={() => run(peopleApi.link(c.name, pick), `${c.name} linked`)}>
                Link
              </Button>
            </>
          )}
          {mode === "skip" && (
            <>
              <Input className="h-8 w-72" placeholder="Why (optional), e.g. not a person" value={text} onChange={(e) => setText(e.target.value)} aria-label="Why skip" />
              <Button size="sm" onClick={() => run(peopleApi.skip(c.name, text.trim() || null), `${c.name} skipped`)}>
                Skip it
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function PersonDetail({ p, manage, run }: { p: Person; manage: boolean; run: (q: Promise<unknown>, done: string) => Promise<void> }) {
  const [rename, setRename] = useState(p.name);
  const [unlinkId, setUnlinkId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [statusReason, setStatusReason] = useState("");
  const links: [string, ReactNode][] = [
    [
      "Stock Data login",
      p.logins.length ? (
        p.logins.map((l) => `${l.email}${l.active ? "" : " (turned off)"}`).join(", ")
      ) : (
        <span className="text-muted-foreground">none with this person's name as its rep name</span>
      ),
    ],
    ["CRM user", <span className="text-muted-foreground">not linked yet (next step)</span>],
    ["Auction user", <span className="text-muted-foreground">not linked yet (next step)</span>],
    ["Fleet Command user", <span className="text-muted-foreground">not linked yet (next step)</span>],
  ];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="mb-1 text-sm font-medium">Names in the book ({p.aliases.length})</div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="py-1 pr-4 font-medium">Name</th>
              <th className="py-1 pr-4 font-medium">How</th>
              <th className="py-1 pr-4 font-medium">Used on</th>
              <th className="py-1 font-medium" />
            </tr>
          </thead>
          <tbody>
            {p.aliases.map((a) => (
              <Fragment key={a.id}>
                <tr className="border-t align-top">
                  <td className="py-1 pr-4 font-medium">
                    {a.alias}
                    {a.spellings.some((s) => s !== a.alias) && <div className="text-xs font-normal text-muted-foreground">typed as {a.spellings.map((s) => `"${s}"`).join(", ")}</div>}
                  </td>
                  <td className="py-1 pr-4">
                    {HOW[a.source] ?? a.source}
                    {a.source !== "sheet" && a.createdBy && <div className="text-xs text-muted-foreground">by {a.createdBy}, {when(a.createdAt)}</div>}
                  </td>
                  <td className="py-1 pr-4">
                    <Uses uses={a.uses} />
                  </td>
                  <td className="py-1 text-right">
                    {manage && (
                      <Button size="sm" variant="ghost" className="h-7" onClick={() => (setUnlinkId(unlinkId === a.id ? null : a.id), setReason(""))}>
                        Unlink…
                      </Button>
                    )}
                  </td>
                </tr>
                {unlinkId === a.id && (
                  <tr>
                    <td colSpan={4} className="pb-2">
                      <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm">
                        <span>
                          Take "{a.alias}" off {p.name}? It goes back to Names to check; nothing in the book changes.
                        </span>
                        <Input className="h-8 w-72" placeholder="Why (5 characters or more)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Why unlink" />
                        <Button size="sm" variant="destructive" disabled={reason.trim().length < 5} onClick={() => run(peopleApi.unlink(a.id, reason.trim()), `"${a.alias}" taken off ${p.name}`)}>
                          Unlink
                        </Button>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {p.aliases.length === 0 && (
              <tr>
                <td colSpan={4} className="py-1 text-muted-foreground">
                  No names in the book.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <dl className="grid grid-cols-[11rem_1fr] gap-x-4 gap-y-1 text-sm">
        {links.map(([k, v]) => (
          <Fragment key={k}>
            <dt className="text-muted-foreground">{k}</dt>
            <dd>{v}</dd>
          </Fragment>
        ))}
        <dt className="text-muted-foreground">Added</dt>
        <dd>
          {when(p.createdAt)} by {p.createdBy || "—"}
        </dd>
      </dl>
      {manage && (
        <div className="flex flex-wrap items-center gap-2">
          <Input className="h-8 w-64" value={rename} onChange={(e) => setRename(e.target.value)} aria-label="Name shown" />
          <Button size="sm" variant="outline" disabled={!rename.trim() || rename.trim() === p.name} onClick={() => run(peopleApi.rename(p.id, rename.trim()), `Renamed to ${rename.trim()}`)}>
            Rename
          </Button>
          <span className="mx-2 h-6 w-px bg-border" />
          <Input className="h-8 w-64" placeholder={p.status === "current" ? "Why (optional), e.g. left in October" : "Why (optional)"} value={statusReason} onChange={(e) => setStatusReason(e.target.value)} aria-label="Why" />
          <Button
            size="sm"
            variant="outline"
            onClick={() => run(peopleApi.status(p.id, p.status === "current" ? "left" : "current", statusReason.trim() || null), p.status === "current" ? `${p.name} marked as left` : `${p.name} marked as current`)}
          >
            {p.status === "current" ? "Mark as left" : "Mark as current"}
          </Button>
        </div>
      )}
    </div>
  );
}

export default function People() {
  const { toast } = useToast();
  const { user } = useAuth();
  const manage = can(user, "people.manage");
  const [data, setData] = useState<PeopleDirectory | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"current" | "left" | "all">("current");
  const [open, setOpen] = useState<string | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);

  const load = useCallback(() => {
    peopleApi
      .get()
      .then(setData)
      .catch((e) => toast({ variant: "destructive", title: "Failed to load People", description: e instanceof Error ? e.message : undefined }));
  }, [toast]);
  useEffect(load, [load]);

  const run = async (p: Promise<unknown>, done: string) => {
    try {
      await p;
      toast({ title: "Saved", description: done });
      load();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not save", description: e instanceof Error ? e.message : undefined });
    }
  };

  const list = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toUpperCase();
    return data.people.filter((p) => (status === "all" || p.status === status) && (!s || p.name.toUpperCase().includes(s) || p.aliases.some((a) => a.alias.includes(s) || a.spellings.some((x) => x.toUpperCase().includes(s)))));
  }, [data, q, status]);

  if (!data) return <Skeleton className="h-64 w-full" />;
  const current = data.people.filter((p) => p.status === "current").length;
  const left = data.people.length - current;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">People</h1>
        <p className="text-sm text-muted-foreground">
          Everyone who buys, sells, books or is paid a commission, each with a permanent id so a corrected spelling never splits someone's history.
          Their names are every spelling the book uses. Nobody needs a login, and nobody is ever deleted: someone who left is marked so. The
          board, commissions and payroll still go by name for now; they switch to people in the next step, with a check that every total stays the same.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["People", n(current), "current"],
          ["Left", n(left), "kept with all their history"],
          ["Names to check", n(data.toCheck.length), "close to someone, or not a full name"],
          ["Skipped", n(data.skipped.length), "names that are no one"],
        ].map(([label, value, note]) => (
          <Card key={label}>
            <CardContent className="flex flex-col gap-1 p-4">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
              <span className="text-2xl font-semibold tabular-nums">{value}</span>
              <span className="text-xs text-muted-foreground">{note}</span>
            </CardContent>
          </Card>
        ))}
      </div>

      {data.toCheck.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold">Names to check ({data.toCheck.length})</CardTitle>
            <p className="text-sm text-muted-foreground">
              Names in the book that are close to someone already here (a typo, a first name only, an initial, a number in brackets) or are not a full
              name. Nothing is linked by itself: Link it to the right person, make a New person, or Skip it if it is no one.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {data.toCheck.map((c) => (
              <CheckRow key={c.name} c={c} people={data.people} manage={manage} run={run} />
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">People</CardTitle>
          <p className="text-sm text-muted-foreground">Busiest first. "Used on" counts the cars, commission lines, pay lines and so on that carry any of the person's names. Click a person for their names and links.</p>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Input className="h-9 w-72" placeholder="Find a person or a spelling" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a person" />
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status">
              <option value="current">Current</option>
              <option value="left">Left</option>
              <option value="all">Everyone</option>
            </select>
            <span className="text-sm text-muted-foreground">{n(list.length)} shown</span>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Names</TableHead>
                <TableHead>Used on</TableHead>
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((p) => (
                <Fragment key={p.id}>
                  <TableRow className="cursor-pointer align-top" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{p.name}</span>
                        {p.status === "left" && <Chip tone="bg-slate-100 text-slate-700">Left</Chip>}
                        {p.logins.length > 0 && <Chip tone="bg-sky-100 text-sky-800">login</Chip>}
                      </div>
                      {p.status === "left" && p.statusReason && <div className="text-xs text-muted-foreground">{p.statusReason}</div>}
                    </TableCell>
                    <TableCell className="text-sm">{p.aliases.map((a) => a.alias).join(" / ") || "—"}</TableCell>
                    <TableCell className="text-sm">
                      <Uses uses={p.uses} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{n(p.total)}</TableCell>
                  </TableRow>
                  {open === p.id && (
                    <TableRow>
                      <TableCell colSpan={4} className="bg-muted/40">
                        <PersonDetail key={`${p.id}|${p.name}|${p.status}`} p={p} manage={manage} run={run} />
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {data.skipped.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <button className="text-left" onClick={() => setShowSkipped(!showSkipped)}>
              <CardTitle className="text-base font-semibold">Skipped names ({data.skipped.length}) {showSkipped ? "▾" : "▸"}</CardTitle>
            </button>
          </CardHeader>
          {showSkipped && (
            <CardContent className="flex flex-col gap-2 text-sm">
              {data.skipped.map((s) => (
                <div key={s.name} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                  <span>
                    <span className="font-medium">{s.name}</span> · used on {n(s.total)} · skipped by {s.by || "—"} {when(s.at)}
                    {s.reason && <span className="text-muted-foreground"> · "{s.reason}"</span>}
                  </span>
                  {manage && (
                    <Button size="sm" variant="outline" className="h-7" onClick={() => run(peopleApi.unskip(s.name), `${s.name} back in Names to check`)}>
                      Bring back
                    </Button>
                  )}
                </div>
              ))}
            </CardContent>
          )}
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">Recent changes</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          {data.changes.length === 0 ? (
            <p className="text-muted-foreground">None yet.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {data.changes.slice(0, 15).map((c) => (
                <li key={c.id}>
                  <span className="text-muted-foreground">{when(c.at)}</span> · {c.by || "—"} · <span className="font-medium">{c.action}</span>
                  {c.person_name && <> · {c.person_name}</>}
                  {c.alias && c.alias !== c.person_name && <> · "{c.alias}"</>}
                  {c.detail && <span className="text-muted-foreground"> · {c.detail}</span>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
