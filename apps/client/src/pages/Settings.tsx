import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { api, can, settingsApi, type SettingChange, type SettingUpdate, type SettingsFeed, type StockDataSettings } from "@/lib/api";
import AccessCard from "@/components/settings/AccessCard";
import UsersCard from "@/components/settings/UsersCard";
import { useAccessChange } from "@/components/settings/useAccessChange";
import { useAuth } from "@/contexts/AuthContext";
import BookSetupCard from "@/components/settings/BookSetupCard";
import BcRatesCard from "@/components/settings/BcRatesCard";
import WsRatesCard from "@/components/settings/WsRatesCard";
import DecisionsCard from "@/components/settings/DecisionsCard";
import BuyCenterFromCard from "@/components/settings/BuyCenterFromCard";
import QuickBooksCard from "@/components/settings/QuickBooksCard";
import { useBookGuard } from "@/components/settings/useBookGuard";
import { useBookConfig, useReloadBookConfig } from "@/lib/bookConfig";
// dashboard-d2d package (2026-12-04)

// Settings (Tech Support): every switch for how Stock Data gets its data, in one place. The feed pages keep
// their own pause and pull buttons; these are the same switches. Tabs along the top (Michael 2026-11-10: "can
// these be a separate setting tab"); the open tab is in the address (?tab=book …) so a link or reload keeps it.

const TABS = [
  { id: "connections", label: "Connections" },
  { id: "book", label: "Book setup" },
  // every choice about how the book counts, grouped by area (lib/decisions.ts on the server); since 2026-12-09 it also
  // holds the payroll choices (was a Payroll tab) and the D2D ones (was "How the book decides" on Connections)
  { id: "decisions", label: "Book Rules" },
  // who may see and do what (Manage access); it took over the old Payroll access tab
  { id: "access", label: "Access" },
  // Stock Data's own logins: add a person, edit, reset a password, turn off / on (Manage access, like Access)
  { id: "users", label: "Users" },
  { id: "help", label: "Help" },
  { id: "log", label: "Change log" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const NAMES: Record<string, string> = {
  fc_cost_lines: "Recon and transport costs from Fleet Command",
  qb_connection: "QuickBooks connection",
  qb_write_dates: "Write payment dates from QuickBooks",
  qb_pull_minutes: "QuickBooks pull timing",
  qb_lookback_days: "QuickBooks look back (days)",
  qb_seller_accounts: "QuickBooks accounts that mean paying a seller",
  auction_d2d: "D2D sales from the Auction",
  testing_tab: "Access: Testing tab on this site",
  tech_only_testing: "Access: Testing for Tech Support only",
  tech_only_proposals: "Access: Proposed Changes for Tech Support only",
  tech_only_quickbooks: "Access: QuickBooks for Tech Support only",
  forgot_password: "Access: forgot password link on the sign-in page",
  help_tips_everyone: "Explanations on labels for everyone",
  apps_beat_sheet: "The apps win over the spreadsheet",
  crm_pull_minutes: "CRM pull timing",
  auction_pull_minutes: "Auction pull timing",
  fleet_command_pull_minutes: "Fleet Command pull timing",
  crm_auto_add: "Add new purchases from the CRM",
  crm_paused: "CRM: sync paused",
  auction_paused: "Auction: sync paused",
  fleet_command_paused: "Fleet Command: sync paused",
  book_channels: "Book setup: channels",
  book_markets: "Book setup: markets",
  book_pack: "Book setup: pack",
  book_rules: "Book setup: channel rules for the upload",
  book_fleet: "Book setup: fleet accounts",
  book_apps: "Book setup: channel the apps add cars on",
  access_group_permission: "Access: a group's permission",
  access_group_add: "Access: group added",
  access_group_update: "Access: group renamed",
  access_group_delete: "Access: group removed",
  access_user_group: "Access: a person's group",
  access_user_override: "Access: a permission given or taken away",
  access_user_add: "Users: person added",
  access_user_update: "Users: person edited",
  access_user_active: "Users: turned off / on",
  access_user_password: "Users: password reset",
  access_user_email: "Users: email sent",
  access_user_own_password: "Users: changed their own password",
  // Settings > Book Rules, by group (server lib/decisions.ts)
  pay_weekend_rule: "Book Rules, Payroll: a weekend payday is paid (0 = the Monday after, 1 = the Friday before)",
  pay_holidays_move: "Book Rules, Payroll: a payday on a bank holiday moves off it",
  pay_negative_buyer_comm: "Book Rules, Payroll: a losing car's negative buyer commission is taken off pay",
  pay_retail_lane: "Book Rules, Payroll: cars with a RETAIL GROSS are paid on the Retail run",
  pay_retail_sale_paid_funded: "Book Rules, Payroll: the sale paid date counts as funded when none is typed",
  pay_bc_seller_waits: "Book Rules, Payroll: the seller's commission on a Buy Center car waits for delivered + dealer paid",
  show_fc_waiting: "Book Rules, Cars and costs: the Vehicles page card of cars in Fleet Command waiting for purchase details",
  crm_seller_paid_sets_paid: "Book Rules, Payroll: a buyer's \"paid the seller\" in the CRM sets the date we paid for the car",
  dateless_delivery_pays: "Book Rules, Payroll: a car delivered with no date can be paid",
  d2d_auction_costs_against_gross: "Book Rules, Dealer to Dealer: the AUCTION_ sheets are counted in the deal's figures",
  d2d_fill_blanks: "Book Rules, Dealer to Dealer: a blank margin or commission is worked out",
  d2d_unwind_both_halves: "Book Rules, Dealer to Dealer: an unwound deal's original is left out too",
  crm_auto_channel: "Book Rules, Cars and costs: the channel of a car the CRM adds is worked out",
  fleet_meaning: "Book Rules, Cars and costs: what BC fleet means (1 = cars bought from a fleet account, 2 = our standard car inventory)",
  auction_fee_in_cost: "Book Rules, Cars and costs: the auction fee paid counts in total cost",
  retail_pdi_no_paid_date_unpaid: "Book Rules, Cars and costs: RETAIL PDI lines with no paid date count as unpaid",
  open_car_definition: "Book Rules, Reps and people: which cars count as open (1 = not sold-and-delivered and unpaid, 2 = not sold-and-delivered, 3 = unpaid)",
  rep_at_cost_with_pack: "Book Rules, Reps and people: a rep's own at cost includes pack",
  people_directory_counts: "Book Rules, Reps and people: count by person (People), not by spelling",
  title_role_sees_money: "Book Rules, Titles: title staff see money",
  dealer_name_auto_merge: "Book Rules, Dealers: names that differ only by spaces, punctuation or capitals are one dealer",
};
const shown = (v: unknown) => (v === null || v === undefined ? "server default" : v === true ? "on" : v === false ? "off" : v === 0 ? "off" : `${v}`);

function Section({ title, children, note }: { title: string; note?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">{children}</CardContent>
    </Card>
  );
}

function Toggle({ label, help, on, onChange, busy }: { label: string; help: ReactNode; on: boolean; onChange: (on: boolean) => void; busy: boolean }) {
  return (
    <div className="flex items-start justify-between gap-6 rounded-md border p-4">
      <div className="flex flex-col gap-1">
        <span className="font-medium">{label}</span>
        <span className="text-sm text-muted-foreground">{help}</span>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <span className={`text-sm font-semibold ${on ? "text-green-700 dark:text-green-400" : "text-muted-foreground"}`}>{on ? "On" : "Off"}</span>
        <Button size="sm" variant={on ? "outline" : "default"} disabled={busy} onClick={() => onChange(!on)}>
          {on ? "Turn off" : "Turn on"}
        </Button>
      </div>
    </div>
  );
}

function FeedRow({ feed, busy, save }: { feed: SettingsFeed; busy: boolean; save: (u: SettingUpdate, done: string) => void }) {
  const [minutes, setMinutes] = useState(String(feed.minutes));
  useEffect(() => setMinutes(String(feed.minutes)), [feed.minutes]);
  const status = !feed.configured ? "Not set up on this server" : feed.pause.paused ? "Paused" : feed.minutes === 0 ? "Automatic pulls off (pulls on request and when the app pings)" : `Pulls every ${feed.minutes} minutes`;
  return (
    <TableRow>
      <TableCell className="font-medium">
        <Link to={feed.page} className="underline">
          {feed.label}
        </Link>
      </TableCell>
      <TableCell>
        {status}
        {feed.pause.paused && feed.pause.changedBy && <div className="text-xs text-muted-foreground">by {feed.pause.changedBy}</div>}
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-2">
          <Input className="h-8 w-20" type="number" min={0} max={1440} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          <span className="text-sm text-muted-foreground">min</span>
          <Button size="sm" variant="outline" disabled={busy || minutes === String(feed.minutes) || minutes === ""}
            onClick={() => save({ setting: "pullMinutes", feed: feed.feed, minutes: Number(minutes) }, `${feed.label}: ${Number(minutes) === 0 ? "automatic pulls off" : `every ${Math.max(5, Number(minutes))} minutes`}`)}>
            Save
          </Button>
        </div>
        <div className="mt-1 text-xs text-muted-foreground">
          {feed.minutesFrom === "settings" ? (
            <>
              set here ·{" "}
              <button className="underline" disabled={busy} onClick={() => save({ setting: "pullMinutes", feed: feed.feed, minutes: null }, `${feed.label}: back to the server's ${feed.serverMinutes || "off"}`)}>
                use the server's ({feed.serverMinutes ? `${feed.serverMinutes} min` : "off"})
              </button>
            </>
          ) : (
            "the server's setting · 0 = off, at least 5"
          )}
        </div>
      </TableCell>
      <TableCell className="text-right">
        <Button size="sm" variant={feed.pause.paused ? "default" : "outline"} disabled={busy}
          onClick={() => save({ setting: "paused", feed: feed.feed, paused: !feed.pause.paused }, `${feed.label} ${feed.pause.paused ? "resumed" : "paused"}`)}>
          {feed.pause.paused ? "Resume" : "Pause"}
        </Button>
      </TableCell>
    </TableRow>
  );
}

const Settings = () => {
  const { toast } = useToast();
  const [data, setData] = useState<StockDataSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [fromDate, setFromDate] = useState("");
  const book = useBookConfig();
  const reloadBook = useReloadBookConfig();
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const tabs = TABS.filter((t) => (t.id !== "access" && t.id !== "users") || can(user, "settings.access"));
  const asked = params.get("tab") === "payroll" ? "decisions" : params.get("tab"); // the old Payroll tab's choices live in Decisions (Payroll) now
  const tab: TabId = tabs.find((t) => t.id === asked)?.id ?? "connections";
  const openTab = (id: TabId) => {
    const next = new URLSearchParams(params);
    next.set("tab", id);
    setParams(next, { replace: true });
  };

  const load = useCallback(() => {
    settingsApi.get().then(setData).catch((e) => toast({ variant: "destructive", title: "Failed to load settings", description: e instanceof Error ? e.message : undefined }));
  }, [toast]);
  useEffect(load, [load]);
  // Change log rows for a Decisions choice show the choice's own words, not 0 / 1 / on / off.
  const decisionByKey = new Map((data?.decisions ?? []).filter((d) => d.key).map((d) => [d.key as string, d]));
  const settingName = (key: string) => {
    const d = decisionByKey.get(key);
    return d ? `Book Rules, ${d.group}: ${d.label}` : NAMES[key] || key;
  };
  const logValue = (key: string, v: unknown) => {
    if (key.startsWith("access_")) return String(v ?? "—");
    const d = decisionByKey.get(key);
    if (!d) return shown(v);
    const value = v === null || v === undefined ? d.starting : v;
    const label = d.choices.find((c) => c.value === value)?.label ?? shown(v);
    return v === null || v === undefined ? `${label} (starting choice)` : label;
  };
  const guard = useBookGuard(() => {
    load();
    reloadBook();
  });
  const access = useAccessChange(load);
  // Restore on a Book setup or Access row: put back what was there before that change (guarded like any other change)
  const restore = (c: SettingChange) =>
    c.key.startsWith("access_")
      ? void access.restore(c.id, `Restore ${settingName(c.key)} from ${new Date(c.changed_at).toLocaleString()}`)
      : void guard.runAfterPreview(
      { title: `Restore ${settingName(c.key)} from ${new Date(c.changed_at).toLocaleString()}`, action: "Restore", done: `${settingName(c.key)}: put back`, send: (x) => api.post(`/api/settings/book/restore/${c.id}`, x ?? {}) },
      { action: "restore", id: c.id },
      `Put back ${settingName(c.key)} as it was before the change of ${new Date(c.changed_at).toLocaleString()}?`,
    );

  async function save(update: SettingUpdate, done: string) {
    setBusy(true);
    try {
      await settingsApi.save(update);
      toast({ title: "Saved", description: done });
      load();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not save", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-sm text-muted-foreground">How Stock Data gets its data, how the book is set up, and who may see and do what. Tech Support only; every change is in the Change log tab.</p>
      </div>

      {guard.dialog}
      {access.dialog}
      <div role="tablist" aria-label="Settings" className="-mt-2 flex flex-wrap gap-1 border-b">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => openTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors ${tab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "connections" && (
      <>
      <Section title="Connections" note="Each app is pulled by itself on a timer, and straight away when the app says something changed. Pause stops one app's pulls completely (nothing is read or written) until resumed.">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>App</TableHead>
              <TableHead>Now</TableHead>
              <TableHead>Pull every</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.feeds.map((f) => (
              <FeedRow key={f.feed} feed={f} busy={busy} save={save} />
            ))}
          </TableBody>
        </Table>
      </Section>

      <Section title="Adding cars to the book" note="The spreadsheet upload stays available on the Vehicles page; a car already in the book is updated, never added twice.">
        <Toggle
          label="Add new purchases from the CRM"
          busy={busy}
          on={data.crmAutoAdd.enabled}
          onChange={(on) => save({ setting: "crmAutoAdd", enabled: on, fromDate: on ? fromDate || null : null }, on ? "New CRM purchases will be added" : "CRM purchases are no longer added")}
          help={
            <>
              A car the CRM marks Purchased is added to the book (channel {book.crmChannel}, bought from its buy center).{" "}
              {data.crmAutoAdd.enabled ? `On: cars purchased from ${data.crmAutoAdd.fromDate ?? "—"}.` : "Only cars purchased on or after the date you pick (today if blank)."}
              {!data.crmAutoAdd.enabled && (
                <span className="mt-2 flex items-center gap-2">
                  From <Input type="date" className="h-8 w-40" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
                  <span className="text-xs">The date is saved when you press Turn on.</span>
                </span>
              )}
              <span className="mt-1 block">
                What it added is listed on the <Link to="/crm-feed" className="underline">CRM</Link> page.
              </span>
            </>
          }
        />
        <BuyCenterFromCard rows={data.buyCenterFrom ?? []} busy={busy} save={save} />
        <div className="rounded-md border p-4 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Cars bought at auction or traded in</span> are not in the CRM. They show on the{" "}
          <Link to="/vehicles" className="underline">Vehicles</Link> page as "waiting for purchase details" once Fleet Command has them; Add fills in what Fleet Command knows and you enter the price.
        </div>
      </Section>

      <Section title="Money from the other apps">
        <p className="rounded-md border p-4 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">When an app and the spreadsheet disagree</span>, the order in{" "}
          <Link to="/settings?tab=decisions" className="underline">Book Rules &gt; Who wins</Link> decides, the same for every field. Now:{" "}
          {data.appsBeatSheet ? "the apps come before the spreadsheet" : "the spreadsheet comes before the apps"}. Set aside now:{" "}
          {data.setAside.lines.toLocaleString()} spreadsheet cost {data.setAside.lines === 1 ? "line" : "lines"} on {data.setAside.cars.toLocaleString()}{" "}
          {data.setAside.cars === 1 ? "car" : "cars"}, ${Math.round(data.setAside.total).toLocaleString()} (never deleted; they come back if Fleet Command stops sending that cost).
        </p>
        <Toggle
          label="Recon and transport costs from Fleet Command"
          busy={busy}
          on={data.fcCostLines}
          onChange={(on) => save({ setting: "fcCostLines", enabled: on }, on ? "Fleet Command costs on" : "Fleet Command costs off (lines already written stay)")}
          help={
            <>
              Completed recon jobs (wholesale and retail) and inbound / outbound transport, including transport from before a kick, with
              whether each job is approved and paid. Paying stays in Fleet Command. Where the spreadsheet also has that kind of cost for a car,
              {data.appsBeatSheet ? " Fleet Command's lines are used and the spreadsheet's are set aside (see above)." : " the spreadsheet wins."} Now:{" "}
              {data.costs.lines.toLocaleString()} lines on {data.costs.cars.toLocaleString()} cars, $
              {Math.round(data.costs.total).toLocaleString()}; {data.costs.paid} paid, {data.costs.approved_unpaid} approved and not paid yet.
            </>
          }
        />
        <Toggle
          label="D2D sales from the Auction"
          busy={busy}
          on={data.auctionD2d}
          onChange={(on) => save({ setting: "auctionD2d", enabled: on }, on ? "D2D from the Auction on" : "D2D from the Auction off (deals already written stay)")}
          help={
            <>
              Another dealer's car sold through our Auction goes into the <Link to="/d2d" className="underline">Dealer to Dealer</Link> book: date,
              seller, buyer, price and buy fee. The sale fee and goodwill are still typed in. Now: {data.d2d.from_auction} {data.d2d.from_auction === 1 ? "deal" : "deals"} from the Auction,{" "}
              {data.d2d.missing_fee} still {data.d2d.missing_fee === 1 ? "needs" : "need"} a sale fee.
            </>
          }
        />
      </Section>

      {can(user, "quickbooks.view") && <QuickBooksCard />}

      <p className="text-sm text-muted-foreground">How the book counts what these feeds bring in (D2D costs, blanks, unwinds and the rest) is on the Book Rules tab.</p>
      </>
      )}

      {tab === "help" && (
      <Section title="Help">
        <Toggle
          label="Explanations on labels for everyone"
          busy={busy}
          on={data.helpTipsEveryone}
          onChange={(on) => save({ setting: "helpTipsEveryone", enabled: on }, on ? "Everyone sees the explanations (after reloading the page)" : "Only Tech Support sees the explanations")}
          help="Labels like GPU, Pack, Fully exposed and Due show a dotted underline; hovering explains them in plain words. Tech Support always sees them. Turn this on to show them to every login."
        />
      </Section>
      )}

      {tab === "book" && (
        <div className="flex flex-col gap-4">
          <BookSetupCard />
          <BcRatesCard />
          <WsRatesCard />
        </div>
      )}

      {tab === "access" && <AccessCard />}

      {tab === "users" && <UsersCard />}

      {tab === "decisions" && (
        <DecisionsCard decisions={data.decisions ?? []} groups={data.decisionGroups ?? []} busy={busy} onSave={(name, value, label) => save({ setting: "decision", name, value }, label)} />
      )}

      {tab === "log" && (
      <Section title="Change log" note="The latest 30 changes. A Book setup change keeps why it was made, how many cars it touched and what was there before; Restore puts that back (with the same warning if it touches cars).">
        {data.changes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No changes yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Setting</TableHead>
                <TableHead>From</TableHead>
                <TableHead>To</TableHead>
                <TableHead>Why</TableHead>
                <TableHead className="text-right">Cars / people</TableHead>
                <TableHead>By</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.changes.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="whitespace-nowrap align-top">{new Date(c.changed_at).toLocaleString()}</TableCell>
                  <TableCell className="min-w-[16rem] align-top">
                    {settingName(c.key)}
                    {c.restored_from && <div className="text-xs text-muted-foreground">a Restore</div>}
                  </TableCell>
                  <TableCell className="max-w-xs whitespace-normal break-words align-top">{logValue(c.key, c.old_value)}</TableCell>
                  <TableCell className="max-w-xs whitespace-normal break-words align-top">{logValue(c.key, c.new_value)}</TableCell>
                  <TableCell className="max-w-[14rem] whitespace-normal break-words align-top">{c.reason || "—"}</TableCell>
                  <TableCell className="text-right align-top tabular-nums" title={c.impact?.lines?.join("\n")}>
                    {c.impact ? (c.key.startsWith("access_") ? `${c.impact.users ?? 0} lose access` : c.impact.cars.toLocaleString()) : "—"}
                  </TableCell>
                  <TableCell className="align-top">{c.changed_by || "—"}</TableCell>
                  <TableCell className="text-right align-top">
                    {(c.key === "access_user_password" || c.key === "access_user_own_password") && (
                      <span className="text-xs text-muted-foreground">A password change can't be put back</span>
                    )}
                    {c.can_restore && (!c.key.startsWith("access_") || can(user, "settings.access")) && (
                      <Button size="sm" variant="outline" disabled={guard.busy || access.busy} onClick={() => restore(c)}>
                        Restore
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
      )}
    </div>
  );
};

export default Settings;
