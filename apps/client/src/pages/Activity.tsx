import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  activityApi,
  type ActivityChange,
  type ActivityPerson,
  type ActivitySignIn,
  type ActivitySummary,
  type ActivityVisit,
} from "@/lib/api";

// Activity (Darren 2026-11-18: "who is logged in etc like the CRM and Auction have, as well as a detailed change
// log"). Four tabs, the open one kept in the address (?tab=changes …):
//   On now     who used Stock Data in the last 5 minutes, and today's counts
//   People     everyone who can sign in: last on, last sign-in, how often, changes; open one for each visit
//   Sign-ins   every sign-in, failed sign-in, sign-out and password change, with IP address, browser and place
//   Change log every change people made (field by field, before and after), and with a tick what the feeds wrote

const TABS = [
  { id: "now", label: "On now" },
  { id: "people", label: "People" },
  { id: "sign-ins", label: "Sign-ins" },
  { id: "changes", label: "Change log" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const when = (v: string | null | undefined) => (v ? new Date(v).toLocaleString() : "—");

function ago(v: string | null | undefined): string {
  if (!v) return "never";
  const s = Math.max(0, Math.round((Date.now() - new Date(v).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

// "Chrome on Windows" from the browser's user agent
export function browserName(ua: string | null | undefined): string {
  if (!ua) return "—";
  const b = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const os = /iPhone|iPad/.test(ua) ? "iPhone / iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : null;
  if (!b && !os) return ua.length > 40 ? ua.slice(0, 40) + "…" : ua;
  return [b, os].filter(Boolean).join(" on ");
}

const place = (r: { city?: string | null; region?: string | null; country?: string | null }) =>
  [r.city, r.region, r.country].filter(Boolean).join(", ") || "—";

const PAGE_NAMES: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/vehicles": "Vehicles",
  "/reps": "Buyers & Sellers",
  "/buy-center": "Buy Center",
  "/payroll": "Payroll",
  "/payables": "Seller Payments",
  "/to-pay": "Seller Payments",
  "/payment-review": "Payment Review",
  "/accounts-payable": "Accounts Payable Report",
  "/recon": "Recon",
  "/transport": "Transport",
  "/dealers": "Dealers",
  "/d2d": "Dealer to Dealer",
  "/titles": "Titles",
  "/accounts": "Accounts",
  "/fleet-command": "Fleet Command",
  "/crm-feed": "CRM",
  "/auction-feed": "Auction",
  "/quickbooks": "QuickBooks",
  "/rules": "Rules & Data Check",
  "/settings": "Settings",
  "/testing": "Testing",
  "/activity": "Activity",
};
const pageName = (p: string | null | undefined) => {
  if (!p) return "—";
  const top = "/" + (p.split("/")[1] || "");
  return PAGE_NAMES[top] ?? p;
};

const KIND: Record<string, { label: string; tone: string }> = {
  signed_in: { label: "Signed in", tone: "bg-green-100 text-green-800" },
  dev_sign_in: { label: "Signed in (local picker)", tone: "bg-green-100 text-green-800" },
  failed: { label: "Failed sign-in", tone: "bg-red-100 text-red-800" },
  signed_out: { label: "Signed out", tone: "bg-slate-100 text-slate-700" },
  password_changed: { label: "Password changed", tone: "bg-amber-100 text-amber-800" },
};

function Chip({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{children}</span>;
}

function Tile({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-1 p-4">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
        <span className="text-2xl font-semibold tabular-nums">{value}</span>
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
      </CardContent>
    </Card>
  );
}

function Pager({ page, total, pageSize, onPage }: { page: number; total: number; pageSize: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
      <span>
        {total.toLocaleString()} {total === 1 ? "row" : "rows"}
        {pages > 1 && ` · page ${page} of ${pages}`}
      </span>
      {pages > 1 && (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            Newer
          </Button>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            Older
          </Button>
        </div>
      )}
    </div>
  );
}

function DateBoxes({ from, to, set }: { from: string; to: string; set: (k: "from" | "to", v: string) => void }) {
  return (
    <>
      <label className="flex items-center gap-1 text-sm text-muted-foreground">
        From
        <Input type="date" className="h-9 w-40" value={from} onChange={(e) => set("from", e.target.value)} aria-label="From date" />
      </label>
      <label className="flex items-center gap-1 text-sm text-muted-foreground">
        To
        <Input type="date" className="h-9 w-40" value={to} onChange={(e) => set("to", e.target.value)} aria-label="To date" />
      </label>
    </>
  );
}

// ------------------------------------------------------------------------------------------- On now

function OnNow() {
  const { toast } = useToast();
  const [data, setData] = useState<ActivitySummary | null>(null);
  const load = useCallback(() => {
    activityApi.summary().then(setData).catch((e) => toast({ variant: "destructive", title: "Failed to load activity", description: e instanceof Error ? e.message : undefined }));
  }, [toast]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  if (!data) return <Skeleton className="h-48 w-full" />;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="On now" value={data.onNow.length} note={`used Stock Data in the last ${data.onNowMinutes} minutes`} />
        <Tile label="Signed in today" value={data.signedInToday} note={`of ${data.people} people who can sign in`} />
        <Tile label="Failed sign-ins today" value={data.failedToday} note="wrong password, unknown email, turned off" />
        <Tile label="Changes today" value={data.changesToday} note="saves, uploads, pulls and settings" />
      </div>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">On now</CardTitle>
          <p className="text-sm text-muted-foreground">
            Everyone who used Stock Data in the last {data.onNowMinutes} minutes and has not signed out. Updates every minute.
          </p>
        </CardHeader>
        <CardContent>
          {data.onNow.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nobody right now.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Person</TableHead>
                  <TableHead>Group</TableHead>
                  <TableHead>Last seen</TableHead>
                  <TableHead>On page</TableHead>
                  <TableHead>Browser</TableHead>
                  <TableHead>IP address</TableHead>
                  <TableHead>Place</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.onNow.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 shrink-0 rounded-full bg-green-500" aria-hidden />
                        <span className="font-medium">{u.full_name || u.email}</span>
                      </div>
                      <div className="text-xs text-muted-foreground">{u.email}</div>
                    </TableCell>
                    <TableCell>{u.group_label || "—"}</TableCell>
                    <TableCell title={when(u.last_seen_at)}>{ago(u.last_seen_at)}</TableCell>
                    <TableCell>{pageName(u.last_event?.page)}</TableCell>
                    <TableCell>{browserName(u.last_event?.user_agent)}</TableCell>
                    <TableCell className="tabular-nums">{u.last_event?.ip_address || "—"}</TableCell>
                    <TableCell>{u.last_event ? place(u.last_event) : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- People

function Visits({ userId }: { userId: string }) {
  const [rows, setRows] = useState<ActivityVisit[] | null>(null);
  useEffect(() => {
    activityApi.visits(userId).then(setRows).catch(() => setRows([]));
  }, [userId]);
  if (!rows) return <Skeleton className="h-16 w-full" />;
  if (!rows.length) return <p className="text-sm text-muted-foreground">No visits recorded yet.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>When</TableHead>
          <TableHead>On page</TableHead>
          <TableHead>Browser</TableHead>
          <TableHead>IP address</TableHead>
          <TableHead>Place</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id}>
            <TableCell>{when(r.occurred_at)}</TableCell>
            <TableCell>{pageName(r.page)}</TableCell>
            <TableCell title={r.user_agent || undefined}>{browserName(r.user_agent)}</TableCell>
            <TableCell className="tabular-nums">{r.ip_address || "—"}</TableCell>
            <TableCell>{place(r)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function People({ openChanges, openSignIns }: { openChanges: (userId: string) => void; openSignIns: (userId: string) => void }) {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [range, setRange] = useState({ from: "", to: "" });
  const [data, setData] = useState<{ people: ActivityPerson[]; throttleMinutes: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      activityApi
        .people({ search, ...range })
        .then(setData)
        .catch((e) => toast({ variant: "destructive", title: "Failed to load people", description: e instanceof Error ? e.message : undefined }));
    }, 250);
    return () => clearTimeout(t);
  }, [search, range, toast]);
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">People</CardTitle>
        <p className="text-sm text-muted-foreground">
          Everyone who can sign in, most recently on first. The counts are for the dates chosen (all time when empty). A visit is
          counted at most once every {data?.throttleMinutes ?? 15} minutes per person. Click a person to see each visit.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Input className="h-9 w-64" placeholder="Find a person, email or group" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Find a person" />
          <DateBoxes from={range.from} to={range.to} set={(k, v) => setRange((r) => ({ ...r, [k]: v }))} />
        </div>
        {!data ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Group</TableHead>
                <TableHead>Last on</TableHead>
                <TableHead>Last sign-in</TableHead>
                <TableHead className="text-right">Visits</TableHead>
                <TableHead className="text-right">Sign-ins</TableHead>
                <TableHead className="text-right">Failed</TableHead>
                <TableHead className="text-right">Changes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.people.map((p) => (
                <Fragment key={p.id}>
                  <TableRow className="cursor-pointer" onClick={() => setOpen(open === p.id ? null : p.id)}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${p.on_now ? "bg-green-500" : "bg-slate-300"}`} aria-hidden />
                        <span className="font-medium">{p.full_name || p.email}</span>
                        {p.on_now && <Chip tone="bg-green-100 text-green-800">On now</Chip>}
                        {!p.active && <Chip tone="bg-slate-100 text-slate-700">Turned off</Chip>}
                      </div>
                      <div className="text-xs text-muted-foreground">{p.email}</div>
                    </TableCell>
                    <TableCell>{p.group_label || "—"}</TableCell>
                    <TableCell title={when(p.last_seen_at)}>{ago(p.last_seen_at)}</TableCell>
                    <TableCell title={when(p.last_login_at)}>{p.last_login_at ? when(p.last_login_at) : "never"}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.activity_count}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <button className="underline" onClick={(e) => (e.stopPropagation(), openSignIns(p.id))}>
                        {p.sign_in_count}
                      </button>
                    </TableCell>
                    <TableCell className={`text-right tabular-nums ${p.failed_count ? "text-red-600" : ""}`}>{p.failed_count}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <button className="underline" onClick={(e) => (e.stopPropagation(), openChanges(p.id))}>
                        {p.change_count}
                      </button>
                    </TableCell>
                  </TableRow>
                  {open === p.id && (
                    <TableRow>
                      <TableCell colSpan={8} className="bg-muted/40">
                        <div className="mb-2 text-sm font-medium">Visits by {p.full_name || p.email} (latest 200)</div>
                        <Visits userId={p.id} />
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------- Sign-ins

function SignIns({ userId, clearUser }: { userId: string; clearUser: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState({ search: "", kind: "", from: "", to: "" });
  const [p, setP] = useState(1);
  const [data, setData] = useState<{ rows: ActivitySignIn[]; total: number; pageSize: number } | null>(null);
  useEffect(() => setP(1), [f, userId]);
  useEffect(() => {
    const t = setTimeout(() => {
      activityApi
        .signIns({ ...f, userId, page: p })
        .then(setData)
        .catch((e) => toast({ variant: "destructive", title: "Failed to load sign-ins", description: e instanceof Error ? e.message : undefined }));
    }, 250);
    return () => clearTimeout(t);
  }, [f, p, userId, toast]);
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">Sign-ins</CardTitle>
        <p className="text-sm text-muted-foreground">
          Every sign-in, failed sign-in, sign-out and password change, newest first. A failed sign-in shows the email typed and why it failed;
          a password is never kept. Place is worked out from the IP address and is only roughly right.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Input className="h-9 w-64" placeholder="Find a person, email, IP or place" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })} aria-label="Find a sign-in" />
          <select className="h-9 rounded-md border bg-background px-2 text-sm" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="What happened">
            <option value="">Everything</option>
            <option value="signed_in">Signed in</option>
            <option value="failed">Failed sign-ins</option>
            <option value="signed_out">Signed out</option>
            <option value="password_changed">Password changed</option>
          </select>
          <DateBoxes from={f.from} to={f.to} set={(k, v) => setF({ ...f, [k]: v })} />
          {userId && (
            <Button size="sm" variant="outline" onClick={clearUser}>
              Showing one person · show everyone
            </Button>
          )}
        </div>
        {!data ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead>Person</TableHead>
                  <TableHead>Why</TableHead>
                  <TableHead>Browser</TableHead>
                  <TableHead>IP address</TableHead>
                  <TableHead>Place</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">{when(r.occurred_at)}</TableCell>
                    <TableCell>
                      <Chip tone={KIND[r.kind]?.tone ?? "bg-slate-100 text-slate-700"}>{KIND[r.kind]?.label ?? r.kind}</Chip>
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{r.full_name || r.email || "—"}</div>
                      {r.full_name && r.email && <div className="text-xs text-muted-foreground">{r.email}</div>}
                    </TableCell>
                    <TableCell>{r.reason || ""}</TableCell>
                    <TableCell title={r.user_agent || undefined}>{browserName(r.user_agent)}</TableCell>
                    <TableCell className="tabular-nums">{r.ip_address || "—"}</TableCell>
                    <TableCell>{place(r)}</TableCell>
                  </TableRow>
                ))}
                {data.rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-sm text-muted-foreground">
                      Nothing matches.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            <Pager page={p} total={data.total} pageSize={data.pageSize} onPage={setP} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------- Change log

const RECORD_LINK: Record<string, (id: string) => string> = {
  vehicle: (id) => `/vehicles/${id}`,
  title: (id) => `/titles/${id}`,
  d2d_deal: (id) => `/d2d/${id}`,
};

function Value({ v }: { v: string | null }) {
  return v === null || v === "" ? <span className="italic text-muted-foreground">blank</span> : <span className="break-words">{v}</span>;
}

function detailLines(c: ActivityChange): { label: string; value: string }[] {
  const d = c.detail || {};
  const out: { label: string; value: string }[] = [];
  if (d.file) out.push({ label: "File", value: `${d.file.name ?? "?"}${d.file.bytes ? ` (${Math.round(d.file.bytes / 1024).toLocaleString()} KB)` : ""}` });
  // what it did, in words: "sales 2 · cars updated 2 · fields written 5" (counts of nothing are left out)
  const result = Object.entries(d.result ?? {}).filter(([, v]) => Number(v) !== 0);
  if (result.length)
    out.push({
      label: "Result",
      value: result.map(([k, v]) => `${k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._]/g, " ").toLowerCase()} ${Number(v).toLocaleString()}`).join(" · "),
    });
  if (d.sent && Object.keys(d.sent).length && !(c.changes?.length))
    out.push({ label: "Sent", value: Object.entries(d.sent).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ") });
  if (d.source) out.push({ label: "Source", value: c.user_name || d.source });
  if (c.ip_address) out.push({ label: "IP address", value: c.ip_address });
  return out;
}

function ChangeLog({ userId, setUserId }: { userId: string; setUserId: (id: string) => void }) {
  const { toast } = useToast();
  const [f, setF] = useState({ search: "", area: "", from: "", to: "", feeds: false });
  const [p, setP] = useState(1);
  const [data, setData] = useState<{ rows: ActivityChange[]; total: number; pageSize: number; areas: string[]; people: { id: string; name: string }[] } | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  useEffect(() => setP(1), [f, userId]);
  useEffect(() => {
    const t = setTimeout(() => {
      activityApi
        .changes({ ...f, userId, page: p })
        .then(setData)
        .catch((e) => toast({ variant: "destructive", title: "Failed to load the change log", description: e instanceof Error ? e.message : undefined }));
    }, 250);
    return () => clearTimeout(t);
  }, [f, p, userId, toast]);
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">Change log</CardTitle>
        <p className="text-sm text-muted-foreground">
          Everything people changed in Stock Data, newest first: saves, uploads, Pull now, settings and access. Click a row for each field
          before and after, the file, what it did and the reason given. Tick "What the feeds wrote" to add the values the CRM, Fleet Command
          and Auction feeds and the STOCK_DATA upload wrote onto cars.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Input className="h-9 w-72" placeholder="Find a person, VIN, stock #, field or value" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })} aria-label="Find a change" />
          <select className="h-9 rounded-md border bg-background px-2 text-sm" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} aria-label="Tab">
            <option value="">Every tab</option>
            {(data?.areas ?? []).map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <select className="h-9 rounded-md border bg-background px-2 text-sm" value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Who">
            <option value="">Everyone</option>
            {f.feeds && <option value="feeds">The feeds and the upload only</option>}
            {(data?.people ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <DateBoxes from={f.from} to={f.to} set={(k, v) => setF({ ...f, [k]: v })} />
          <label htmlFor="change-log-feeds" className="flex cursor-pointer select-none items-center gap-2 text-sm">
            <input id="change-log-feeds" type="checkbox" checked={f.feeds} onChange={(e) => setF({ ...f, feeds: e.target.checked })} />
            <span>What the feeds wrote</span>
          </label>
        </div>
        {!data ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>Tab</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead>Record</TableHead>
                  <TableHead>Changed</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((c) => {
                  const isOpen = open.has(c.id);
                  const link = c.record_type && c.record_id ? RECORD_LINK[c.record_type]?.(c.record_id) : null;
                  const fields = c.changes ?? [];
                  return (
                    <Fragment key={c.id}>
                      <TableRow className="cursor-pointer align-top" onClick={() => toggle(c.id)} aria-expanded={isOpen}>
                        <TableCell className="whitespace-nowrap">{when(c.occurred_at)}</TableCell>
                        <TableCell>
                          <div className="font-medium">{c.user_name || c.user_email || "—"}</div>
                          {c.kind === "feed" ? <Chip tone="bg-sky-100 text-sky-800">feed</Chip> : c.user_name && c.user_email && <div className="text-xs text-muted-foreground">{c.user_email}</div>}
                        </TableCell>
                        <TableCell>{c.area}</TableCell>
                        <TableCell>
                          <div>{c.action}</div>
                          {c.summary && <div className="text-xs text-muted-foreground">{c.summary}</div>}
                          {c.reason && <div className="text-xs text-muted-foreground">Reason: {c.reason}</div>}
                        </TableCell>
                        <TableCell className="max-w-[18rem]">
                          {c.record_label ? (
                            link ? (
                              <Link to={link} className="underline" onClick={(e) => e.stopPropagation()}>
                                {c.record_label}
                              </Link>
                            ) : (
                              c.record_label
                            )
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="text-sm">
                          {fields.length === 0 ? (
                            <span className="text-muted-foreground">{isOpen ? "Hide" : "Details"}</span>
                          ) : (
                            <span>
                              {fields.slice(0, 3).map((x) => x.label).join(", ")}
                              {fields.length > 3 && ` +${fields.length - 3} more`}
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow>
                          <TableCell colSpan={6} className="bg-muted/40">
                            {fields.length > 0 && (
                              <table className="mb-2 w-full max-w-3xl text-sm">
                                <thead>
                                  <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                                    <th className="py-1 pr-4 font-medium">Field</th>
                                    <th className="py-1 pr-4 font-medium">Before</th>
                                    <th className="py-1 font-medium">After</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {fields.map((x) => (
                                    <tr key={x.field} className="border-t">
                                      <td className="py-1 pr-4 font-medium">{x.label}</td>
                                      <td className="py-1 pr-4 text-red-700">
                                        <Value v={x.from} />
                                      </td>
                                      <td className="py-1 text-green-700">
                                        <Value v={x.to} />
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                            <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-1 text-sm">
                              {detailLines(c).map((d) => (
                                <Fragment key={d.label}>
                                  <dt className="text-muted-foreground">{d.label}</dt>
                                  <dd className="break-words">{d.value}</dd>
                                </Fragment>
                              ))}
                            </dl>
                            {fields.length === 0 && detailLines(c).length === 0 && <p className="text-sm text-muted-foreground">No more detail for this change.</p>}
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
                {data.rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-sm text-muted-foreground">
                      Nothing matches.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            <Pager page={p} total={data.total} pageSize={data.pageSize} onPage={setP} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------- page

export default function Activity() {
  const [params, setParams] = useSearchParams();
  const tab: TabId = (TABS.find((t) => t.id === params.get("tab"))?.id ?? "now") as TabId;
  const userId = params.get("user") ?? "";
  const go = (id: TabId, user?: string) => {
    const next = new URLSearchParams();
    next.set("tab", id);
    if (user) next.set("user", user);
    setParams(next, { replace: true });
  };
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Activity</h1>
        <p className="text-sm text-muted-foreground">Who is using Stock Data, every sign-in, and a change log of everything that was changed and by whom.</p>
      </div>
      <div role="tablist" aria-label="Activity" className="-mt-2 flex flex-wrap gap-1 border-b">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => go(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors ${tab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "now" && <OnNow />}
      {tab === "people" && <People openChanges={(id) => go("changes", id)} openSignIns={(id) => go("sign-ins", id)} />}
      {tab === "sign-ins" && <SignIns userId={userId} clearUser={() => go("sign-ins")} />}
      {tab === "changes" && <ChangeLog userId={userId} setUserId={(id) => go("changes", id || undefined)} />}
    </div>
  );
}
