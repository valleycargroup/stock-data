import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can, isTechSupport, peopleApi, usersApi, type UnlinkedLogin, type AppUserToCheck, type NameToCheck, type PeopleDirectory, type Person, type PersonUse } from "@/lib/api";

// People (Michael 2026-11-18): one record per person who buys, sells, books or is paid a commission, with a permanent
// id. Their names are every spelling the book uses ("also known as"); a person needs no login in any app. Step 1: the
// directory and its matching. Payroll, the boards and a rep's own cars count by person (lib/nameDirectory.ts on the server).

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

// "used as the booker on 13 lead source rows · on 2 Buy Center commission lines"
function usedWhere(uses: PersonUse[]): string {
  const words: Record<string, (n: string) => string> = {
    book_buyer: (n) => `as the buyer on ${n} car${n === "1" ? "" : "s"}`,
    book_seller: (n) => `as the seller on ${n} car${n === "1" ? "" : "s"}`,
    comm_wholesale_buyer: (n) => `on ${n} wholesale buyer commission line${n === "1" ? "" : "s"}`,
    comm_wholesale_seller: (n) => `on ${n} wholesale seller commission line${n === "1" ? "" : "s"}`,
    comm_bc: (n) => `on ${n} Buy Center commission line${n === "1" ? "" : "s"}`,
    pay_run: (n) => `on ${n} pay run line${n === "1" ? "" : "s"}`,
    pay_adjustment: (n) => `on ${n} bonus or chargeback line${n === "1" ? "" : "s"}`,
    d2d_buyer: (n) => `as the buyer rep on ${n} D2D deal${n === "1" ? "" : "s"}`,
    d2d_seller: (n) => `as the seller rep on ${n} D2D deal${n === "1" ? "" : "s"}`,
    lead_booker: (n) => `as the booker on ${n} lead source row${n === "1" ? "" : "s"}`,
    login: (n) => `as the rep name on ${n} Stock Data login${n === "1" ? "" : "s"}`,
    crm_buyer: (n) => `as the buyer on ${n} purchased car${n === "1" ? "" : "s"}`,
    crm_searcher: (n) => `as the searcher on ${n} purchased car${n === "1" ? "" : "s"}`,
    crm_booker: (n) => `as the booker on ${n} purchased car${n === "1" ? "" : "s"}`,
    crm_agent: (n) => `as the agent on ${n} purchased car${n === "1" ? "" : "s"}`,
  };
  return uses
    .slice()
    .sort((a, b) => b.count - a.count)
    .map((u) => (words[u.source] ? words[u.source](n(u.count)) : `${u.label} ${n(u.count)}`))
    .join(", ");
}

// The questions people ask about this page (Michael's own, 2026-11-18), answered where they are asked. Add a question
// here whenever someone asks one about People.
const FAQ: [string, ReactNode][] = [
  [
    "Where do the names come from?",
    <>
      They are typed by hand: in the spreadsheets (the BUYER and SELLER columns of STOCK_DATA, the COMMISSIONS column of the Buy Center commission
      sheet, the BOOKER column of LEAD_SOURCE, the BUYER REP and SELLER REP columns of the D2D sheet) and in Stock Data itself (bonuses and chargebacks
      in Payroll, the rep name on a login). Each card under Names to check lists exactly where its name was typed and how many times.
    </>,
  ],
  [
    "Why do they need to be matched?",
    <>
      Because the same person is often typed more than one way ("STEPHEN RUSSO" and "STEPEHN RUSSO"). Until they are matched, Stock Data counts them as
      two people, so that person's cars and pay are split between two rows. Matching says "these are one person", so everything typed under either
      spelling counts together.
    </>,
  ],
  [
    "Link to what? What does pressing Yes do?",
    <>
      "Yes, same person" adds the typed name to that person's list of names. It does not change the sheet, the car, the commission line or any payment:
      it only records that the two spellings are one person. It can be undone with Unlink… on the person, with a reason.
    </>,
  ],
  [
    "What is a CRM login, and why match it?",
    <>
      The account a person signs in to the CRM with. When the spreadsheet stops being used, the CRM is where Stock Data learns who bought each car, and
      the CRM identifies people by their login's id, not by a typed name. Matching a person to their login (once) means Stock Data knows them even if
      their name is changed in the CRM. A login whose name is exactly one person's name is matched by itself; the rest are asked under Logins to check.
    </>,
  ],
  [
    "Does someone have to match every login by hand?",
    <>
      No. Stock Data matches a login by itself when it is clear: the login's email is one this person already has (from their login in another app, or
      their Stock Data login), or the login's name is exactly one person's name. Only logins it cannot be sure about are asked under Logins to check.
      Each person shows how each login was matched ("the same email as their other login", "the same name as one of theirs", or "linked by hand").
    </>,
  ],
  [
    "What if a login is deleted in the CRM, the Auction or Fleet Command?",
    <>
      Stock Data sees it on that app's next pull and marks the login "deleted in the app" (or "no longer in the app" if it disappears from the app's list).
      The person stays, with all their names, cars and pay. Nobody is ever deleted here.
    </>,
  ],
  [
    "Why doesn't someone have a login shown?",
    <>
      Either they have no login in that app (many people who are paid never sign in, and that is fine), or the name on their login is typed differently
      from the book and from their other logins. Open the person and use "Add a … login…" for that app to pick it.
    </>,
  ],
  [
    "Does Archive turn off their login?",
    <>
      Not by itself. Archive only records here that the person is no longer with the company; it keeps all their names, cars, commissions and pay,
      and Restore undoes it. The Archive dialog lists their logins and which are still on, and has a box "Also turn off their Stock Data login"
      (unticked to begin with): tick it and their Stock Data login is turned off in the same step, exactly as Settings &gt; Users would. Left
      unticked, they can still sign in. Their CRM, Auction and Fleet Command logins are always turned off in each of those apps.
    </>,
  ],
  [
    "What does \"Not a person\" / \"Not a real person\" do?",
    <>
      It sets the name or login aside: it stops being asked about and is listed under "set aside" with who did it and why. Use it for a company name, a
      placeholder or a test login. "Bring back" undoes it.
    </>,
  ],
  [
    "Does any of this change the money?",
    <>
      It changes which row the money is in, never the totals. Payroll, Buyers &amp; Sellers, Buy Center and a rep's own cars count by person: every
      spelling linked here is that person. Before this was switched on, every total was checked to be the same counted by spelling and by person. Tech
      Support can switch back to counting by spelling in Settings &gt; Book Rules.
    </>,
  ],
];

function Faq() {
  return (
    <details className="rounded-md border bg-background p-3">
      <summary className="cursor-pointer font-medium">Questions people ask (where the names come from, why match them, what each button does)</summary>
      <dl className="mt-2 flex flex-col gap-3">
        {FAQ.map(([q, a]) => (
          <div key={q}>
            <dt className="font-semibold">{q}</dt>
            <dd className="text-muted-foreground">{a}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

// A search box, not a sign-in: password managers (LastPass, 1Password, Bitwarden, Dashlane) must not offer to fill it.
const NO_PASSWORD_MANAGER = { autoComplete: "off", name: "people-search", "data-lpignore": "true", "data-1p-ignore": "true", "data-bwignore": "true", "data-form-type": "other" } as const;

// Type to find: a box that narrows a list as you type and shows at most 8 matches; click one to choose it.
function SearchPick<T>({
  items,
  label,
  text,
  sub,
  placeholder,
  value,
  onPick,
}: {
  items: T[];
  label: (x: T) => string;
  text?: (x: T) => string; // what the search looks in (default: the label)
  sub?: (x: T) => string | null;
  placeholder: string;
  value: T | null;
  onPick: (x: T | null) => void;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const hits = useMemo(() => {
    const s = q.trim().toUpperCase();
    return (s ? items.filter((x) => (text ? text(x) : label(x)).toUpperCase().includes(s)) : items).slice(0, 8);
  }, [items, q, label, text]);
  if (value) {
    return (
      <span className="flex items-center gap-2 rounded-md border bg-background px-2 py-1 text-sm">
        <b>{label(value)}</b>
        {sub?.(value) && <span className="text-muted-foreground">{sub(value)}</span>}
        <button className="text-muted-foreground hover:text-foreground" onClick={() => onPick(null)} aria-label="Pick someone else">
          ✕
        </button>
      </span>
    );
  }
  return (
    <span className="relative inline-block">
      <Input
        className="h-8 w-72"
        placeholder={placeholder}
        value={q}
        onChange={(e) => (setQ(e.target.value), setOpen(true))}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        aria-label={placeholder}
        {...NO_PASSWORD_MANAGER}
      />
      {open && (
        <div className="absolute z-20 mt-1 max-h-72 w-96 overflow-auto rounded-md border bg-background shadow-lg">
          {hits.length === 0 && <div className="px-3 py-2 text-sm text-muted-foreground">No match. Try part of a first or last name.</div>}
          {hits.map((x, i) => (
            <button key={i} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-muted" onMouseDown={(e) => e.preventDefault()} onClick={() => (onPick(x), setQ(""), setOpen(false))}>
              <span className="font-medium">{label(x)}</span>
              {sub?.(x) && <span className="ml-2 text-xs text-muted-foreground">{sub(x)}</span>}
            </button>
          ))}
          {items.length > hits.length && !q && <div className="px-3 py-1 text-xs text-muted-foreground">Type to find more ({items.length} in all)</div>}
        </div>
      )}
    </span>
  );
}

// Where exactly a typed name comes from: the file (and its column) or the screen it was typed on, and what it is used
// for, so it is clear why the name matters.
const SOURCE: Record<string, { where: string; matters: string }> = {
  book_buyer: { where: "the BUYER column of the STOCK_DATA sheet (cars)", matters: "who bought the car: the Buyers & Sellers board and buyer commission" },
  book_seller: { where: "the SELLER column of the STOCK_DATA sheet (cars)", matters: "who sold the car: the board and seller commission" },
  comm_wholesale_buyer: { where: "the wholesale commission upload (buyer lines)", matters: "commission paid in Payroll" },
  comm_wholesale_seller: { where: "the wholesale commission upload (seller lines)", matters: "commission paid in Payroll" },
  comm_bc: { where: "the COMMISSIONS column of the Buy Center commission sheet (or typed in on Buy Center)", matters: "Buy Center commission paid in Payroll" },
  pay_run: { where: "pay runs closed in Payroll", matters: "what this person was paid" },
  pay_adjustment: { where: "bonuses and chargebacks typed in Payroll", matters: "what this person is paid" },
  d2d_buyer: { where: "the BUYER REP column of the D2D sheet", matters: "D2D commission" },
  d2d_seller: { where: "the SELLER REP column of the D2D sheet", matters: "D2D commission" },
  lead_booker: { where: "the BOOKER column of the LEAD_SOURCE sheet", matters: "who booked the Buy Center car (fleet credit on Rules & Data Check)" },
  login: { where: "the rep name on a Stock Data login (Settings > Users)", matters: "which cars and pay that rep can see" },
};

function Sources({ uses }: { uses: PersonUse[] }) {
  return (
    <ul className="ml-5 list-disc text-sm">
      {uses
        .slice()
        .sort((a, b) => b.count - a.count)
        .map((u) => (
          <li key={u.source}>
            <b>{n(u.count)}</b> {u.count === 1 ? "row" : "rows"} in {SOURCE[u.source]?.where ?? u.label}
            {SOURCE[u.source] && <span className="text-muted-foreground">: used for {SOURCE[u.source].matters}</span>}
          </li>
        ))}
    </ul>
  );
}

function CheckRow({ c, people, manage, run }: { c: NameToCheck; people: Person[]; manage: boolean; run: (p: Promise<unknown>, done: string) => Promise<void> }) {
  const [mode, setMode] = useState<"" | "new" | "skip" | "other">("");
  const [text, setText] = useState("");
  const [pick, setPick] = useState("");
  return (
    <div className="flex flex-col gap-3 rounded-md border p-4">
      <div className="flex flex-col gap-1">
        <div className="text-base">
          Someone typed the name <span className="font-semibold">"{c.name}"</span> in:
        </div>
        <Sources uses={c.uses} />
        {(c.spellings.length > 1 || c.spellings[0] !== c.name) && <div className="text-xs text-muted-foreground">Exactly as typed: {c.spellings.map((s) => `"${s}"`).join(", ")}.</div>}
      </div>
      {c.suggestions.map((s) => (
        <div key={s.personId} className="flex flex-col gap-1 rounded-md bg-muted px-3 py-2">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Is "{c.name}" really <span className="font-semibold">{s.personName}</span>? <span className="text-sm text-muted-foreground">({s.why})</span>
            </span>
            {manage && (
              <Button size="sm" className="h-8" onClick={() => run(peopleApi.link(c.name, s.personId), `"${c.name}" now counts as ${s.personName}`)}>
                Yes, same person
              </Button>
            )}
          </div>
          <div className="text-xs text-muted-foreground">
            Yes: those rows count as {s.personName}'s, together with their other rows. No: "{c.name}" stays a separate person. Nothing in the sheets
            or the rows themselves is changed either way.
          </div>
        </div>
      ))}
      {!c.suggestions.length && <p className="text-sm text-muted-foreground">Nobody in the book has a name close to it.</p>}
      {manage && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => (setMode(mode === "new" ? "" : "new"), setText(c.name))}>
              No, a different person
            </Button>
            <Button size="sm" variant="outline" onClick={() => (setMode(mode === "other" ? "" : "other"), setPick(""))}>
              It is someone else in the list…
            </Button>
            <Button size="sm" variant="outline" onClick={() => (setMode(mode === "skip" ? "" : "skip"), setText(""))}>
              Not a person
            </Button>
          </div>
          {mode === "new" && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
              <span>Add "{c.name}" as a new person, named:</span>
              <Input {...NO_PASSWORD_MANAGER} className="h-8 w-64" value={text} onChange={(e) => setText(e.target.value)} aria-label="The person's name" />
              <Button size="sm" disabled={!text.trim()} onClick={() => run(peopleApi.newPerson(c.name, text.trim()), `${text.trim()} added as a new person`)}>
                Add person
              </Button>
                <Button size="sm" variant="ghost" onClick={() => setMode("")}>
                  Cancel
                </Button>
            </div>
          )}
          {mode === "other" && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
              <span>"{c.name}" is:</span>
              <SearchPick
                items={people}
                label={(p) => p.name}
                text={(p) => [p.name, ...p.aliases.map((a) => a.alias)].join(" ")}
                sub={(p) => (p.aliases.length > 1 ? `also ${p.aliases.filter((a) => a.alias !== p.name).map((a) => a.alias).join(", ")}` : null)}
                placeholder="Type a name to find the person"
                value={people.find((p) => p.id === pick) ?? null}
                onPick={(p) => setPick(p?.id ?? "")}
              />
              <Button size="sm" disabled={!pick} onClick={() => run(peopleApi.link(c.name, pick), `"${c.name}" now counts as ${people.find((p) => p.id === pick)?.name}`)}>
                Save
              </Button>
                <Button size="sm" variant="ghost" onClick={() => setMode("")}>
                  Cancel
                </Button>
            </div>
          )}
          {mode === "skip" && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
              <span>"{c.name}" is not a person (e.g. a company or a placeholder). Why (optional):</span>
              <Input {...NO_PASSWORD_MANAGER} className="h-8 w-64" value={text} onChange={(e) => setText(e.target.value)} aria-label="Why skip" />
              <Button size="sm" onClick={() => run(peopleApi.skip(c.name, text.trim() || null), `"${c.name}" set aside as not a person`)}>
                Set aside
              </Button>
                <Button size="sm" variant="ghost" onClick={() => setMode("")}>
                  Cancel
                </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AppCheckRow({ c, people, manage, run }: { c: AppUserToCheck; people: Person[]; manage: boolean; run: (p: Promise<unknown>, done: string) => Promise<void> }) {
  const [mode, setMode] = useState<"" | "new" | "skip" | "other">("");
  const [text, setText] = useState("");
  const [pick, setPick] = useState("");
  const who = c.name || c.externalId;
  return (
    <div className="flex flex-col gap-3 rounded-md border p-4">
      <div>
        <div className="text-base">
          The {c.systemLabel} login <span className="font-semibold">{who}</span>
          {c.email && <span className="text-muted-foreground"> ({c.email})</span>} appears in the {c.systemLabel} {usedWhere(c.uses)}.
        </div>
        <div className="text-sm text-muted-foreground">Which person in the book is this login?</div>
      </div>
      {c.suggestions.map((s) => (
        <div key={s.personId} className="flex flex-wrap items-center gap-3 rounded-md bg-muted px-3 py-2">
          <span>
            Is it <span className="font-semibold">{s.personName}</span>? <span className="text-sm text-muted-foreground">({s.why})</span>
          </span>
          {manage && (
            <Button size="sm" className="h-8" onClick={() => run(peopleApi.linkApp(c.system, c.externalId, s.personId), `The ${c.systemLabel} login ${who} is now ${s.personName}'s`)}>
              Yes, it is {s.personName}
            </Button>
          )}
        </div>
      ))}
      {!c.suggestions.length && <p className="text-sm text-muted-foreground">Nobody in the book has a name close to it.</p>}
      {manage && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => (setMode(mode === "other" ? "" : "other"), setPick(""))}>
              It is someone in the list…
            </Button>
            <Button size="sm" variant="outline" onClick={() => (setMode(mode === "new" ? "" : "new"), setText((c.name || "").toUpperCase()))}>
              A new person, not in the book yet
            </Button>
            <Button size="sm" variant="outline" onClick={() => (setMode(mode === "skip" ? "" : "skip"), setText(""))}>
              Not a real person (test or placeholder login)
            </Button>
          </div>
          {mode === "other" && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
              <span>
                The {c.systemLabel} login {who} belongs to:
              </span>
              <SearchPick
                items={people}
                label={(p) => p.name}
                text={(p) => [p.name, ...p.aliases.map((a) => a.alias)].join(" ")}
                sub={(p) => (p.aliases.length > 1 ? `also ${p.aliases.filter((a) => a.alias !== p.name).map((a) => a.alias).join(", ")}` : null)}
                placeholder="Type a name to find the person"
                value={people.find((p) => p.id === pick) ?? null}
                onPick={(p) => setPick(p?.id ?? "")}
              />
              <Button size="sm" disabled={!pick} onClick={() => run(peopleApi.linkApp(c.system, c.externalId, pick), `The ${c.systemLabel} login ${who} is now ${people.find((p) => p.id === pick)?.name}'s`)}>
                Save
              </Button>
                <Button size="sm" variant="ghost" onClick={() => setMode("")}>
                  Cancel
                </Button>
            </div>
          )}
          {mode === "new" && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
              <span>Add a new person with this login, named:</span>
              <Input {...NO_PASSWORD_MANAGER} className="h-8 w-64" value={text} onChange={(e) => setText(e.target.value)} aria-label="The person's name" />
              <Button size="sm" disabled={!text.trim()} onClick={() => run(peopleApi.newFromApp(c.system, c.externalId, text.trim()), `${text.trim()} added with the ${c.systemLabel} login ${who}`)}>
                Add person
              </Button>
                <Button size="sm" variant="ghost" onClick={() => setMode("")}>
                  Cancel
                </Button>
            </div>
          )}
          {mode === "skip" && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
              <span>Set this login aside as not a real person. Why (optional):</span>
              <Input {...NO_PASSWORD_MANAGER} className="h-8 w-64" placeholder="e.g. a test account" value={text} onChange={(e) => setText(e.target.value)} aria-label="Why skip" />
              <Button size="sm" onClick={() => run(peopleApi.skipApp(c.system, c.externalId, text.trim() || null), `The ${c.systemLabel} login ${who} set aside`)}>
                Set aside
              </Button>
                <Button size="sm" variant="ghost" onClick={() => setMode("")}>
                  Cancel
                </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function PersonDetail({ p, manage, run, logins }: { p: Person; manage: boolean; run: (q: Promise<unknown>, done: string) => Promise<void>; logins: UnlinkedLogin[] }) {
  const [adding, setAdding] = useState<string | null>(null);
  const [loginPick, setLoginPick] = useState<UnlinkedLogin | null>(null);
  const loginState = (a: { deleted: boolean; gone: boolean }) => (a.gone ? " (no longer in the app)" : a.deleted ? " (deleted in the app)" : "");
  const [rename, setRename] = useState(p.name);
  const [unlinkId, setUnlinkId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [statusReason, setStatusReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [unlinkApp, setUnlinkApp] = useState<string | null>(null);
  // One row per login, the same columns for every app: App | Login | Status | How it was matched | action.
  type Row = { key: string; app: string; system: "stock_data" | "crm" | "auction" | "fleet_command"; who: string | null; sub: string | null; status: "active" | "off" | "deleted" | "gone" | "none"; how: string | null; linkId?: string };
  const APPS: { system: "crm" | "auction" | "fleet_command"; label: string }[] = [
    { system: "crm", label: "CRM" },
    { system: "auction", label: "Auction" },
    { system: "fleet_command", label: "Fleet Command" },
  ];
  const rows: Row[] = [
    ...(p.logins.length
      ? p.logins.map((l) => ({ key: `sd|${l.id}`, app: "Stock Data", system: "stock_data" as const, who: l.email, sub: l.full_name, status: (l.active ? "active" : "off") as Row["status"], how: "its rep name is one of their names" }))
      : [{ key: "sd|none", app: "Stock Data", system: "stock_data" as const, who: null, sub: null, status: "none" as const, how: null }]),
    ...APPS.flatMap(({ system, label }): Row[] => {
      const mine = p.apps.filter((a) => a.system === system);
      if (!mine.length) return [{ key: `${system}|none`, app: label, system, who: null, sub: null, status: "none", how: null }];
      return mine.map((a): Row => ({
        key: a.id,
        app: label,
        system,
        who: a.email || a.name || a.externalId,
        sub: a.email ? a.name : null,
        status: (a.gone ? "gone" : a.deleted ? "deleted" : "active") as Row["status"],
        how: `${a.how}${a.how === "linked by hand" && a.linkedBy ? ` by ${a.linkedBy}` : ""}, ${when(a.linkedAt)}`,
        linkId: a.id,
      }));
    }),
  ];
  const STATUS: Record<Row["status"], { text: string; tone: string }> = {
    active: { text: "Active", tone: "bg-green-100 text-green-800" },
    off: { text: "Turned off", tone: "bg-slate-100 text-slate-700" },
    deleted: { text: "Deleted in the app", tone: "bg-red-100 text-red-800" },
    gone: { text: "No longer in the app", tone: "bg-red-100 text-red-800" },
    none: { text: "None", tone: "text-muted-foreground" },
  };
  const optionsFor = (system: string) =>
    logins
      .filter((l) => l.system === system && (l.name || l.email))
      .sort((a, b) => Number(a.deleted || a.gone) - Number(b.deleted || b.gone) || Number(!a.name) - Number(!b.name) || (a.name || a.email || "").localeCompare(b.name || b.email || ""));
  const th = "py-1.5 pr-4 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground";
  return (
    <div className="flex flex-col gap-5">
      <section>
        <h3 className="mb-1 text-sm font-semibold">Names in the book ({p.aliases.length})</h3>
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Name</th>
              <th className={th}>Where it came from</th>
              <th className={th}>Used on</th>
              <th className={`${th} w-28`} />
            </tr>
          </thead>
          <tbody>
            {p.aliases.map((a) => (
              <Fragment key={a.id}>
                <tr className="border-t align-top">
                  <td className="py-1.5 pr-4 font-medium">
                    {a.alias}
                    {a.spellings.some((s) => s !== a.alias) && <div className="text-xs font-normal text-muted-foreground">typed as {a.spellings.map((s) => `"${s}"`).join(", ")}</div>}
                  </td>
                  <td className="py-1.5 pr-4">
                    {HOW[a.source] ?? a.source}
                    {a.source !== "sheet" && a.createdBy && <div className="text-xs text-muted-foreground">by {a.createdBy}, {when(a.createdAt)}</div>}
                  </td>
                  <td className="py-1.5 pr-4">
                    <Uses uses={a.uses} />
                  </td>
                  <td className="py-1.5 text-right">
                    {manage && (
                      <Button size="sm" variant="outline" className="h-7" onClick={() => (setUnlinkId(unlinkId === a.id ? null : a.id), setReason(""))}>
                        Unlink…
                      </Button>
                    )}
                  </td>
                </tr>
                {unlinkId === a.id && (
                  <tr>
                    <td colSpan={4} className="pb-2">
                      <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm">
                        <span>Take "{a.alias}" off {p.name}? It goes back to Names to check; nothing in the book changes.</span>
                        <Input {...NO_PASSWORD_MANAGER} className="h-8 w-72" placeholder="Why (5 characters or more)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Why unlink" />
                        <Button size="sm" variant="destructive" disabled={reason.trim().length < 5} onClick={() => run(peopleApi.unlink(a.id, reason.trim()), `"${a.alias}" taken off ${p.name}`)}>
                          Unlink
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setUnlinkId(null)}>
                          Cancel
                        </Button>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {p.aliases.length === 0 && (
              <tr>
                <td colSpan={4} className="py-1.5 text-muted-foreground">
                  No names in the book.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section>
        <h3 className="mb-1 text-sm font-semibold">Logins</h3>
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={`${th} w-36`}>App</th>
              <th className={th}>Login</th>
              <th className={`${th} w-44`}>Status</th>
              <th className={th}>How it was matched</th>
              <th className={`${th} w-28`} />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const canAdd = manage && r.status === "none" && r.system !== "stock_data" && optionsFor(r.system).length > 0;
              const appLabel = r.app;
              return (
                <Fragment key={r.key}>
                  <tr className="border-t align-top">
                    <td className="py-1.5 pr-4 font-medium">{r.app}</td>
                    <td className="py-1.5 pr-4">
                      {r.who ? (
                        <>
                          <div>{r.who}</div>
                          {r.sub && <div className="text-xs text-muted-foreground">{r.sub}</div>}
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-1.5 pr-4">
                      {r.status === "none" ? <span className="text-muted-foreground">None</span> : <Chip tone={STATUS[r.status].tone}>{STATUS[r.status].text}</Chip>}
                    </td>
                    <td className="py-1.5 pr-4 text-muted-foreground">{r.how ?? (r.system === "stock_data" ? "managed in Settings > Users" : "")}</td>
                    <td className="py-1.5 text-right">
                      {manage && r.linkId && (
                        <Button size="sm" variant="outline" className="h-7" onClick={() => (setUnlinkApp(unlinkApp === r.linkId ? null : r.linkId!), setReason(""))}>
                          Unlink…
                        </Button>
                      )}
                      {canAdd && (
                        <Button size="sm" variant="outline" className="h-7" onClick={() => (setAdding(r.system), setLoginPick(null))}>
                          Add…
                        </Button>
                      )}
                    </td>
                  </tr>
                  {r.linkId && unlinkApp === r.linkId && (
                    <tr>
                      <td colSpan={5} className="pb-2">
                        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm">
                          <span>Take this {appLabel} login off {p.name}? It goes back to Logins to check; nothing in the book changes.</span>
                          <Input {...NO_PASSWORD_MANAGER} className="h-8 w-72" placeholder="Why (5 characters or more)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Why unlink" />
                          <Button size="sm" variant="destructive" disabled={reason.trim().length < 5} onClick={() => run(peopleApi.unlinkApp(r.linkId!, reason.trim()), `${appLabel} login taken off ${p.name}`)}>
                            Unlink
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setUnlinkApp(null)}>
                            Cancel
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )}
                  {canAdd && adding === r.system && (
                    <tr>
                      <td colSpan={5} className="pb-2">
                        <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
                          <span>
                            {p.name}'s {appLabel} login is:
                          </span>
                          <SearchPick
                            items={optionsFor(r.system)}
                            label={(l) => l.name || l.email || l.externalId}
                            text={(l) => `${l.name || ""} ${l.email || ""}`}
                            sub={(l) => [l.email, l.total ? `${l.total} purchased car${l.total === 1 ? "" : "s"}` : null, loginState(l).trim() || null].filter(Boolean).join(" · ") || null}
                            placeholder={`Type part of a name in the ${appLabel}`}
                            value={loginPick}
                            onPick={setLoginPick}
                          />
                          <Button
                            size="sm"
                            disabled={!loginPick}
                            onClick={() => loginPick && run(peopleApi.linkApp(r.system as "crm" | "auction" | "fleet_command", loginPick.externalId, p.id), `${appLabel} login ${loginPick.name || loginPick.externalId} is now ${p.name}'s`)}
                          >
                            Save
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setAdding(null)}>
                            Cancel
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </section>
      <div className="flex flex-wrap items-end justify-between gap-3 border-t pt-3">
        {manage ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Name shown on this page</span>
            <span className="flex items-center gap-2">
              <Input {...NO_PASSWORD_MANAGER} className="h-8 w-64" value={rename} onChange={(e) => setRename(e.target.value)} aria-label="Name shown" />
              <Button size="sm" variant="outline" disabled={!rename.trim() || rename.trim() === p.name} onClick={() => run(peopleApi.rename(p.id, rename.trim()), `Renamed to ${rename.trim()}`)}>
                Rename
              </Button>
            </span>
          </label>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-3">
          <label
            className="flex items-center gap-2 text-sm"
            title="Unticked, the Buy Center commission rate table gives them no line; a booker's amount goes to the buyer instead (Settings > Book setup > Buy Center commission). Lines already made, and lines typed by hand, are not changed."
          >
            <input
              type="checkbox"
              checked={p.bcCommission}
              disabled={!manage}
              onChange={(e) => run(peopleApi.bcCommission(p.id, e.target.checked), e.target.checked ? `${p.name} is paid Buy Center commission` : `${p.name} is not paid Buy Center commission`)}
            />
            Paid Buy Center commission
          </label>
          <span className="text-xs text-muted-foreground">
            Added {when(p.createdAt)} by {p.createdBy || "—"}
          </span>
          {manage && (
            <Button size="sm" variant={p.status === "current" ? "destructive" : "outline"} onClick={() => (setStatusReason(""), setConfirming(true))}>
              {p.status === "current" ? "Archive…" : "Restore…"}
            </Button>
          )}
        </div>
      </div>
      <ArchiveDialog
        open={confirming}
        p={p}
        reason={statusReason}
        setReason={setStatusReason}
        onClose={() => setConfirming(false)}
        onConfirm={async () => {
          await run(peopleApi.status(p.id, p.status === "current" ? "left" : "current", statusReason.trim() || null), p.status === "current" ? `${p.name} archived` : `${p.name} restored`);
          setConfirming(false);
        }}
      />
    </div>
  );
}

// Archive is not a quick click (Michael 2026-11-18: "there needs to be a dialog, warning, confirm and an explanation
// of what will happen"). It says what changes and what does not, lists the person's logins and whether each is still
// active (Archive turns none of them off), and needs the person's name typed and a reason. Restore says the same, briefly.
function ArchiveDialog({ open, p, reason, setReason, onClose, onConfirm }: { open: boolean; p: Person; reason: string; setReason: (s: string) => void; onClose: () => void; onConfirm: () => Promise<void> }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  // "Also turn off their Stock Data login" (Michael 2026-11-18). Only for their active Stock Data logins, only for
  // someone allowed to turn logins off (Manage access), unticked to begin with. It goes through Settings > Users'
  // own change (lib/accessChanges.ts on the server): same safety rules, same change log, and when the person is the
  // only one with some access, the same extra step of typing their email.
  const canTurnOff = can(user, "settings.access");
  const activeLogins = p.logins.filter((l) => l.active);
  const [turnOff, setTurnOff] = useState(false);
  const [previews, setPreviews] = useState<Record<string, { guarded: boolean; word: string; lines: string[] } | { error: string }>>({});
  const [loginWords, setLoginWords] = useState<Record<string, string>>({});
  useEffect(() => {
    if (open) {
      setTyped("");
      setTurnOff(false);
      setPreviews({});
      setLoginWords({});
    }
  }, [open]);
  useEffect(() => {
    if (!turnOff) return;
    for (const l of activeLogins) {
      if (previews[l.id]) continue;
      usersApi
        .change({ type: "user_active", userId: l.id, active: false }, { preview: true })
        .then((r) => setPreviews((s) => ({ ...s, [l.id]: { guarded: r.guarded, word: r.word, lines: r.impact.lines } })))
        .catch((e) => setPreviews((s) => ({ ...s, [l.id]: { error: e instanceof Error ? e.message : "Cannot turn this login off" } })));
    }
  }, [turnOff]); // eslint-disable-line react-hooks/exhaustive-deps
  const archiving = p.status === "current";
  const nameOk = typed.trim().toUpperCase() === p.name.trim().toUpperCase();
  const reasonOk = reason.trim().length >= 5;
  // with the box ticked: every login must be checkable, not refused, and confirmed where Settings > Users would ask
  const loginsOk =
    !turnOff ||
    activeLogins.every((l) => {
      const pv = previews[l.id];
      if (!pv || "error" in pv) return false;
      return !pv.guarded || (loginWords[l.id] || "").trim().toUpperCase() === pv.word.trim().toUpperCase();
    });
  const canSave = archiving ? nameOk && reasonOk && loginsOk : reasonOk;
  const turnOffLogins = async () => {
    for (const l of activeLogins) {
      const pv = previews[l.id];
      await usersApi.change({ type: "user_active", userId: l.id, active: false }, { reason: reason.trim(), confirm: pv && "word" in pv && pv.guarded ? loginWords[l.id] : undefined });
    }
  };
  const logins: { where: string; who: string; active: boolean; turnOff: string }[] = [
    ...p.logins.map((l) => ({ where: "Stock Data", who: l.email, active: l.active, turnOff: "Settings > Users > Turn off" })),
    ...p.apps.map((a) => ({ where: a.systemLabel, who: a.email || a.name || a.externalId, active: !a.deleted && !a.gone, turnOff: `in the ${a.systemLabel} itself` })),
  ];
  const stillActive = logins.filter((l) => l.active);
  // the "Also turn off their Stock Data login" box is shown only when there is one to turn off and you may
  const showBox = activeLogins.length > 0 && canTurnOff;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{archiving ? `Archive ${p.name}?` : `Restore ${p.name}?`}</DialogTitle>
          <DialogDescription>
            {archiving
              ? "Archive means this person is no longer with the company. Read what happens before you confirm."
              : "Restore means this person is with the company again."}
          </DialogDescription>
        </DialogHeader>
        {archiving ? (
          <div className="flex flex-col gap-3 text-sm">
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3">
              <div className="font-semibold">What happens</div>
              <ul className="ml-5 list-disc">
                <li>{p.name} is listed under Archived on this page instead of Current, with your name, the time and your reason.</li>
                <li>Nothing is deleted. Their names, their {n(p.total)} {p.total === 1 ? "row" : "rows"} in the book, their cars, commissions and pay all stay exactly as they are.</li>
                <li>It can be undone at any time with Restore.</li>
              </ul>
            </div>
            <div className="rounded-md border bg-muted/40 p-3">
              <div className="font-semibold">Archiving a person is not the same as turning off a login</div>
              <ul className="ml-5 list-disc">
                <li>
                  <b>Archive</b> (this page) records that the person is no longer with the company. It changes who is shown as current here, nothing else.
                </li>
                <li>
                  <b>Turning off a login</b> stops that login from signing in. Each app does its own: Stock Data in Settings &gt; Users
                  {showBox ? " (or with the box below)" : ""}, the CRM, Auction and Fleet Command in each app.
                </li>
                <li>
                  {logins.length
                    ? "So someone archived here can still sign in anywhere their login is still on."
                    : `${p.name} has no login known in any app, so archiving is all there is to do.`}
                </li>
              </ul>
            </div>
            <div className="rounded-md border p-3">
              <div className="font-semibold">What does NOT happen</div>
              <ul className="ml-5 list-disc">
                <li>
                  {showBox
                    ? "No login is turned off, in Stock Data or in any other app, unless you tick the box below for their Stock Data login."
                    : "No login is turned off, in Stock Data or in any other app."}
                </li>
                <li>No commission or payment is stopped or changed.</li>
              </ul>
            </div>
            <div className="rounded-md border p-3">
              <div className="font-semibold">Their logins</div>
              {logins.length === 0 ? (
                <p className="text-muted-foreground">None known. Nothing else to turn off.</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {logins.map((l, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-2">
                      <span className={l.active ? "font-semibold text-red-700" : "text-muted-foreground"}>{l.active ? "Still active" : "Already off"}</span>
                      <span>
                        {l.where}: {l.who}
                      </span>
                      {l.active && <span className="text-xs text-muted-foreground">turn off: {l.turnOff}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {stillActive.length > 0 && (
                <p className="mt-2 text-red-700">
                  {stillActive.length} {stillActive.length === 1 ? "login is" : "logins are"} still active. If {p.name} has left, turn {stillActive.length === 1 ? "it" : "them"} off as
                  well, or they can still sign in.
                </p>
              )}
              {activeLogins.length > 0 && canTurnOff && (
                <div className="mt-3 flex flex-col gap-2 rounded-md border border-red-200 bg-red-50 p-2">
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-1" checked={turnOff} onChange={(e) => setTurnOff(e.target.checked)} />
                    <span>
                      <b>Also turn off their Stock Data login{activeLogins.length > 1 ? "s" : ""}</b> ({activeLogins.map((l) => l.email).join(", ")}). They are signed out
                      at once and cannot sign in until turned back on in Settings &gt; Users. Nothing they did is removed. Logins in the CRM, Auction and Fleet
                      Command are not touched: turn those off in each app.
                    </span>
                  </label>
                  {!turnOff && (
                    <div className="font-medium text-red-700">
                      Not ticked: {p.name} is only archived here and can still sign in to Stock Data with {activeLogins.map((l) => l.email).join(" and ")}.
                    </div>
                  )}
                  {turnOff &&
                    activeLogins.map((l) => {
                      const pv = previews[l.id];
                      if (!pv) return <div key={l.id} className="text-muted-foreground">Checking {l.email}…</div>;
                      if ("error" in pv) return <div key={l.id} className="font-medium text-red-700">{l.email}: {pv.error}. Untick the box to archive without it.</div>;
                      return (
                        <div key={l.id} className="flex flex-col gap-1">
                          {pv.lines.map((line, i) => (
                            <div key={i} className={i === 0 ? "" : "font-medium text-red-700"}>
                              {line}
                            </div>
                          ))}
                          {pv.guarded && (
                            <label className="flex flex-col gap-1">
                              <span>
                                To also turn this login off, type <b>{pv.word}</b>
                              </span>
                              <Input {...NO_PASSWORD_MANAGER} value={loginWords[l.id] || ""} onChange={(e) => setLoginWords((s) => ({ ...s, [l.id]: e.target.value }))} aria-label={`Type ${pv.word} to confirm`} />
                            </label>
                          )}
                        </div>
                      );
                    })}
                </div>
              )}
              {activeLogins.length > 0 && !canTurnOff && (
                <p className="mt-2 text-muted-foreground">Their Stock Data login is turned off in Settings &gt; Users by someone with Manage access.</p>
              )}
            </div>
            <label className="flex flex-col gap-1">
              <span>
                Why? <span className="text-muted-foreground">(5 characters or more, e.g. "No longer with the company since 11/15")</span>
              </span>
              <Input {...NO_PASSWORD_MANAGER} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Why archive" />
            </label>
            <label className="flex flex-col gap-1">
              <span>
                To confirm, type the name <b>{p.name}</b>
              </span>
              <Input {...NO_PASSWORD_MANAGER} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type the name to confirm" />
            </label>
          </div>
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            <p>
              {p.name} goes back under Current. Nothing else changes; logins that were turned off stay off until they are turned on where they live.
            </p>
            <label className="flex flex-col gap-1">
              <span>Why? (5 characters or more)</span>
              <Input {...NO_PASSWORD_MANAGER} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Why restore" />
            </label>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={archiving ? "destructive" : "default"}
            disabled={!canSave || busy}
            onClick={async () => {
              setBusy(true);
              try {
                // the login first: if Settings > Users refuses it, nothing is archived and the reason is shown
                if (archiving && turnOff) {
                  try {
                    await turnOffLogins();
                  } catch (e) {
                    toast({ variant: "destructive", title: "The Stock Data login was not turned off, so nothing was archived", description: e instanceof Error ? e.message : undefined });
                    return;
                  }
                }
                await onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {archiving ? (turnOff ? `Archive ${p.name} and turn off the login` : `Archive ${p.name}`) : `Restore ${p.name}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Add a person by hand (Michael 2026-12-09): someone to pay or track who is in no sheet and has no login yet. A name close
// to someone already here is shown first, so a typo does not become a second person.
function AddPersonBox({ onAdded }: { onAdded: () => void }) {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [close, setClose] = useState<{ name: string; why: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const add = async (confirmed: boolean) => {
    setBusy(true);
    try {
      const r = await peopleApi.add(name, confirmed);
      if (r.close) {
        setClose(r.close);
        return;
      }
      toast({ title: "Saved", description: `${name.trim()} added to People` });
      setName("");
      setClose(null);
      onAdded();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not add", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Add a person</span>
        <Input {...NO_PASSWORD_MANAGER} className="h-8 w-64" placeholder="First and last name" value={name} onChange={(e) => { setName(e.target.value); setClose(null); }} aria-label="New person's name" />
        <Button size="sm" className="h-8" disabled={busy || !name.trim()} onClick={() => add(false)}>
          Add
        </Button>
        <span className="text-xs text-muted-foreground">For someone to pay or track who is in no sheet yet (a new hire, an outside booker). No login needed. Their cars and bonuses count as them once typed with this name.</span>
      </div>
      {close && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2 dark:bg-amber-950/30">
          <p>
            <b>{name.trim().toUpperCase()}</b> is close to someone already here:
          </p>
          <ul className="ml-5 list-disc">
            {close.map((c) => (
              <li key={c.name}>
                {c.name} ({c.why})
              </li>
            ))}
          </ul>
          <p className="mt-1">If it is the same person, press Cancel: they are already here, and this spelling, once typed in the book, is asked about under Names to check. Only add a new person if it really is someone else.</p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="outline" className="h-7" onClick={() => setClose(null)}>
              Cancel
            </Button>
            <Button size="sm" className="h-7" disabled={busy} onClick={() => add(true)}>
              It is someone else: add them
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function People() {
  const { toast } = useToast();
  const { user } = useAuth();
  const manage = can(user, "people.manage");
  const tech = isTechSupport(user); // the questions (names / logins to check) are Tech Support's only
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
        <div className="mt-2 flex flex-col gap-2 rounded-md border bg-muted/40 p-4 text-sm">
          <p>
            <b>What this page is for.</b> Today Stock Data only knows people as names typed into the book: on cars, commission lines and pay runs. When
            one person's name is typed two ways ("STEPHEN RUSSO" and "STEPEHN RUSSO"), Stock Data treats them as two people, and their cars and pay
            are split. This page gives each real person one record, and lists every way their name is typed.
          </p>
          {tech && (
          <>
          <p>
            <b>What you do here.</b> Answer the questions in the two yellow-edged boxes below:
          </p>
          <ul className="ml-5 list-disc">
            <li>
              <b>Names to check:</b> is this typed name the same person as someone already here? Example: "STEPEHN RUSSO" on 1 Buy Center commission
              line is most likely STEPHEN RUSSO with two letters swapped, so press "Yes, same person".
            </li>
            <li>
              <b>Logins to check:</b> which person does this CRM login belong to? Then Stock Data knows that person's CRM account by its id, so it keeps
              working if their name is changed in the CRM, and once the spreadsheet is no longer used.
            </li>
          </ul>
          </>
          )}
          <p className="text-muted-foreground">
            Nothing here changes any car, commission or payment: it only records who is who. Nobody needs a login, nobody is deleted (someone no longer with the company is
            archived, and can be restored), and every answer can be undone. Payroll, the boards and a rep's own cars count by person, so a name linked here moves its
            cars and pay into that person's row (every total stays the same).
          </p>
          {tech && <Faq />}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["People", n(current), "current"],
          ["Archived", n(left), "no longer with the company, all history kept"],
          ...(tech
            ? [
                ["Names to check", n(data.toCheck.length), "typed names that may be someone already here"],
                ["Logins to check", n(data.appsToCheck.length), "CRM logins not matched to a person yet"],
              ]
            : []),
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

      {tech && data.toCheck.length > 0 && (
        <Card className="border-amber-300">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold">Names to check ({data.toCheck.length})</CardTitle>
            <p className="text-sm text-muted-foreground">
              Names are typed by hand into the spreadsheets and Stock Data, so the same person is sometimes typed differently: a typo, a first name only, an
              initial, a number added. Each card shows a name typed differently from someone already here, where it was typed, and who it looks like.
              Stock Data does not guess, because the answer decides whose cars and pay those rows count toward. For each one, say whether it is the same
              person.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {data.toCheck.map((c) => (
              <CheckRow key={c.name} c={c} people={data.people} manage={manage} run={run} />
            ))}
          </CardContent>
        </Card>
      )}

      {tech && (data.appsToCheck.length > 0 || data.appsSkipped.length > 0) && (
        <Card className="border-amber-300">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold">Logins to check ({data.appsToCheck.length})</CardTitle>
            <p className="text-sm text-muted-foreground">
              Logins in the CRM that worked a purchased car and could not be matched by themselves. Stock Data needs to know which person in the book each login belongs to. A login whose name is
              exactly one person's name was matched already (shown on that person); these could not be. For each one, say who it is, or set it aside if it
              is a test or placeholder login.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {data.appsToCheck.map((c) => (
              <AppCheckRow key={`${c.system}|${c.externalId}`} c={c} people={data.people} manage={manage} run={run} />
            ))}
            {data.appsSkipped.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">Logins set aside ({data.appsSkipped.length})</summary>
                {data.appsSkipped.map((s) => (
                  <div key={`${s.system}|${s.externalId}`} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                    <span>
                      {s.systemLabel} · <span className="font-medium">{s.name || s.externalId}</span> {s.email && <span className="text-muted-foreground">{s.email}</span>} · skipped by {s.by || "—"} {when(s.at)}
                      {s.reason && <span className="text-muted-foreground"> · "{s.reason}"</span>}
                    </span>
                    {manage && (
                      <Button size="sm" variant="outline" className="h-7" onClick={() => run(peopleApi.unskipApp(s.system, s.externalId), `${s.name || s.externalId} back in Logins to check`)}>
                        Bring back
                      </Button>
                    )}
                  </div>
                ))}
              </details>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">People</CardTitle>
          <p className="text-sm text-muted-foreground">Busiest first. "Used on" counts the cars, commission lines, pay lines and so on that carry any of the person's names. Click a person for their names and links.</p>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {manage && <AddPersonBox onAdded={load} />}
          <div className="flex flex-wrap items-center gap-3">
            <Input {...NO_PASSWORD_MANAGER} className="h-9 w-72" placeholder="Find a person or a spelling" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a person" />
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status">
              <option value="current">Current</option>
              <option value="left">Archived</option>
              <option value="all">Everyone</option>
            </select>
            <span className="text-sm text-muted-foreground">{n(list.length)} shown</span>
          </div>
          <Paged rows={list} size={50} resetKey={`${q}|${status}`}>
            {(page) => (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Person</TableHead>
                    <TableHead>Names in the book</TableHead>
                    <TableHead>Stock Data login</TableHead>
                    <TableHead>CRM login</TableHead>
                    <TableHead>Auction login</TableHead>
                    <TableHead>Fleet Command login</TableHead>
                    <TableHead className="text-right">Used on</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.map((p) => {
                    const isOpen = open === p.id;
                    // one cell per system: the login's name or email, or a dash
                    const appCell = (system: string) => {
                      const mine = p.apps.filter((a) => a.system === system);
                      return mine.length ? (
                        <span className="text-sm">
                          {mine.map((a) => (
                            <div key={a.id}>
                              <span className={a.deleted || a.gone ? "text-red-600" : "text-green-700"}>{a.deleted || a.gone ? "✕" : "✓"}</span> {a.email || a.name || a.externalId}
                              {(a.deleted || a.gone) && <span className="text-xs text-red-700"> ({a.gone ? "no longer in the app" : "deleted"})</span>}
                            </div>
                          ))}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      );
                    };
                    return (
                      <Fragment key={p.id}>
                        <TableRow className={`cursor-pointer align-top ${isOpen ? "bg-muted/40" : ""}`} onClick={() => setOpen(isOpen ? null : p.id)} aria-expanded={isOpen}>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="w-3 text-muted-foreground" aria-hidden>
                                {isOpen ? "▾" : "▸"}
                              </span>
                              <span className="font-medium">{p.name}</span>
                              {p.status === "left" && <Chip tone="bg-slate-100 text-slate-700">Archived</Chip>}
                            </div>
                            {p.status === "left" && p.statusReason && <div className="ml-5 text-xs text-muted-foreground">{p.statusReason}</div>}
                          </TableCell>
                          <TableCell className="text-sm">{p.aliases.map((a) => a.alias).join(" / ") || "—"}</TableCell>
                          <TableCell className="text-sm">
                            {p.logins.length ? (
                              p.logins.map((l) => (
                                <div key={l.id}>
                                  <span className="text-green-700">✓</span> {l.email}
                                </div>
                              ))
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                          <TableCell>{appCell("crm")}</TableCell>
                          <TableCell>{appCell("auction")}</TableCell>
                          <TableCell>{appCell("fleet_command")}</TableCell>
                          <TableCell className="text-right tabular-nums" title={usedWhere(p.uses)}>
                            {n(p.total)}
                          </TableCell>
                        </TableRow>
                        {isOpen && (
                          <TableRow>
                            <TableCell colSpan={7} className="bg-muted/40">
                              <div className="mb-2 flex items-center justify-between">
                                <span className="text-sm text-muted-foreground">
                                  {p.name} appears in the book {usedWhere(p.uses) || "nowhere at the moment"}.
                                </span>
                                <Button size="sm" variant="outline" className="h-7" onClick={() => setOpen(null)}>
                                  Close ✕
                                </Button>
                              </div>
                              <PersonDetail key={`${p.id}|${p.name}|${p.status}`} p={p} manage={manage} run={run} logins={data.unlinkedLogins} />
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Paged>
        </CardContent>
      </Card>

      {data.skipped.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <button className="text-left" onClick={() => setShowSkipped(!showSkipped)}>
              <CardTitle className="text-base font-semibold">Names set aside as not a person ({data.skipped.length}) {showSkipped ? "▾" : "▸"}</CardTitle>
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
