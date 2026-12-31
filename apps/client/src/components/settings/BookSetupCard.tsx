import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { HelpTerm } from "@/components/HelpTerm";
import { useToast } from "@/hooks/use-toast";
import type { AxiosResponse } from "axios";
import { api } from "@/lib/api";
import { useReloadBookConfig, type BcKind, type BookChannel, type BookMarket, type CountsAs, type PackCell } from "@/lib/bookConfig";
import { useBookGuard } from "./useBookGuard";

// Settings > Book setup (Tech Support only, Michael 2026-11-10): the channels, markets, pack, how the STOCK_DATA
// upload picks a car's channel, the fleet accounts and the channel the apps add cars on. Set up on a new server
// exactly as Stock Data worked before; every save is logged in the change log at the bottom of Settings.
// Server: apps/server/src/routes/book-config.route.ts and lib/bookConfig.ts.
// A change that affects cars already in the book (a rename, switching off, a market, the pack, a rule or fleet
// account removed or moved, a reset, the apps' channel) opens the red warning (useBookGuard + DangerConfirm):
// the cars and money it touches, the word to type and a reason, all checked again on the server
// (lib/bookConfigChanges.ts). A change that affects no car saves straight away ("No cars affected").

type MatchType = "equals" | "contains" | "fleet_account";
interface Rule {
  column_name: string;
  match: MatchType;
  value: string | null;
  channel_id: string;
}
interface FleetAccount {
  name: string;
  spellings: string[];
  loose: string[];
}
interface Setup {
  config: {
    channels: BookChannel[];
    markets: BookMarket[];
    pack: PackCell[];
    packOther: number;
    rules: (Rule & { id: string })[];
    uploadDefaultId: string;
    fleetAccounts: FleetAccount[];
    crmChannelId: string;
    buybackChannelId: string;
  };
  channelCars: Record<string, number>;
  unknownChannels: { name: string; cars: number }[];
  locations: { location: string | null; cars: number }[];
}

const COUNTS: { value: CountsAs; label: string }[] = [
  { value: "wholesale", label: "Wholesale" },
  { value: "buy_center", label: "Buy Center" },
  { value: "trade", label: "Trade" },
  { value: "d2d", label: "D2D (dealer to dealer)" },
];
const KINDS: { value: BcKind; label: string }[] = [
  { value: "regular", label: "Regular" },
  { value: "fleet", label: "Fleet" },
  { value: "driveway", label: "Driveway" },
];
const COLOURS = [
  { value: "series-1", label: "Blue" },
  { value: "series-2", label: "Orange" },
  { value: "series-3", label: "Green" },
  { value: "series-4", label: "Yellow" },
  { value: "series-neutral", label: "Grey" },
];
const MATCHES: { value: MatchType; label: string }[] = [
  { value: "equals", label: "is exactly" },
  { value: "contains", label: "contains" },
  { value: "fleet_account", label: "is a fleet account" },
];
const COLUMNS = ["FROM", "FLEET BC", "ORIGIN", "LOCATION", "SOLD TO"];

const SUBSECTIONS = [
  { id: "book-channels", label: "Channels" },
  { id: "book-markets", label: "Markets" },
  { id: "book-pack", label: "Pack" },
  { id: "book-rules", label: "Channel rules" },
  { id: "book-fleet", label: "Fleet accounts" },
  { id: "book-apps", label: "App channels" },
];

const selectClass =
  "h-8 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";
const list = (s: string) => s.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
const move = <T,>(xs: T[], i: number, d: -1 | 1): T[] => {
  const j = i + d;
  if (j < 0 || j >= xs.length) return xs;
  const out = [...xs];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
};

function Part({ id, title, note, onReset, busy, children }: { id: string; title: string; note: ReactNode; onReset: () => void; busy: boolean; children: ReactNode }) {
  return (
    <div id={id} className="flex scroll-mt-4 flex-col gap-2 rounded-md border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className="font-medium">{title}</span>
          <span className="text-sm text-muted-foreground">{note}</span>
        </div>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onReset}>
          Reset to how it was set up
        </Button>
      </div>
      <div className="overflow-x-auto">{children}</div>
    </div>
  );
}

const IconButton = ({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) => (
  <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30">
    {children}
  </button>
);

// ---------------------------------------------------------------- channels

function ChannelRow({ c, cars, busy, save, remove, order }: { c: BookChannel; cars: number; busy: boolean; save: (c: BookChannel, was: BookChannel) => void; remove: (c: BookChannel) => void; order: ReactNode }) {
  const [d, setD] = useState(c);
  useEffect(() => setD(c), [c]);
  const changed = JSON.stringify(d) !== JSON.stringify(c);
  return (
    <TableRow>
      <TableCell className="whitespace-nowrap">{order}</TableCell>
      <TableCell>
        <Input className="h-8 w-40" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} aria-label="Channel name" />
      </TableCell>
      <TableCell>
        <select className={selectClass} value={d.counts_as} onChange={(e) => setD({ ...d, counts_as: e.target.value as CountsAs, bc_kind: e.target.value === "buy_center" ? d.bc_kind ?? "regular" : null })} aria-label="Counts as">
          {COUNTS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </TableCell>
      <TableCell>
        {d.counts_as === "buy_center" ? (
          <select className={selectClass} value={d.bc_kind ?? "regular"} onChange={(e) => setD({ ...d, bc_kind: e.target.value as BcKind })} aria-label="Buy Center column">
            {KINDS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-2">
          <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: `var(--${d.color})` }} />
          <select className={selectClass} value={d.color} onChange={(e) => setD({ ...d, color: e.target.value })} aria-label="Colour">
            {COLOURS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </span>
      </TableCell>
      <TableCell>
        <input type="checkbox" className="h-4 w-4" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} aria-label="Switched on" />
      </TableCell>
      <TableCell className="text-right tabular-nums">{cars.toLocaleString()}</TableCell>
      <TableCell className="whitespace-nowrap text-right">
        <Button size="sm" variant={changed ? "default" : "outline"} disabled={busy || !changed || !d.name.trim()} onClick={() => save(d, c)}>
          Save
        </Button>{" "}
        {changed ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setD(c)}>
            Undo
          </Button>
        ) : (
          <Button size="sm" variant="ghost" disabled={busy || cars > 0} title={cars > 0 ? "Cars use this channel: switch it off instead" : "Delete"} onClick={() => remove(c)}>
            Delete
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

// ---------------------------------------------------------------- markets

const carsInMarket = (m: Pick<BookMarket, "name" | "spellings">, locations: Setup["locations"]) =>
  locations.filter((l) => l.location && (l.location === m.name || m.spellings.includes(l.location.trim().toUpperCase()))).reduce((s, l) => s + l.cars, 0);

function MarketRow({ m, locations, busy, save, remove, order }: { m: BookMarket; locations: Setup["locations"]; busy: boolean; save: (m: BookMarket, was: BookMarket) => void; remove: (m: BookMarket) => void; order: ReactNode }) {
  const [d, setD] = useState({ ...m, spellingsText: m.spellings.join(", ") });
  useEffect(() => setD({ ...m, spellingsText: m.spellings.join(", ") }), [m]);
  const next: BookMarket = { ...m, name: d.name.trim().toUpperCase(), label: d.label, state: d.state, active: d.active, spellings: list(d.spellingsText) };
  const changed = JSON.stringify(next) !== JSON.stringify(m);
  return (
    <TableRow>
      <TableCell className="whitespace-nowrap">{order}</TableCell>
      <TableCell>
        <Input className="h-8 w-32" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} aria-label="Name on the cars" />
      </TableCell>
      <TableCell>
        <Input className="h-8 w-32" value={d.label} onChange={(e) => setD({ ...d, label: e.target.value })} aria-label="Shown as" />
      </TableCell>
      <TableCell>
        <Input className="h-8 w-48" value={d.spellingsText} placeholder="e.g. PHX, PHOENIX AZ" onChange={(e) => setD({ ...d, spellingsText: e.target.value })} aria-label="Other spellings" />
      </TableCell>
      <TableCell>
        <Input className="h-8 w-14" maxLength={2} value={d.state ?? ""} onChange={(e) => setD({ ...d, state: e.target.value.toUpperCase() || null })} aria-label="Home state" />
      </TableCell>
      <TableCell>
        <input type="checkbox" className="h-4 w-4" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} aria-label="Switched on" />
      </TableCell>
      <TableCell className="text-right tabular-nums">{carsInMarket(next, locations).toLocaleString()}</TableCell>
      <TableCell className="whitespace-nowrap text-right">
        <Button size="sm" variant={changed ? "default" : "outline"} disabled={busy || !changed || !d.name.trim() || !d.label.trim()} onClick={() => save(next, m)}>
          Save
        </Button>{" "}
        {changed ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setD({ ...m, spellingsText: m.spellings.join(", ") })}>
            Undo
          </Button>
        ) : (
          <Button size="sm" variant="ghost" disabled={busy || carsInMarket(m, locations) > 0} title={carsInMarket(m, locations) > 0 ? "Cars are in this market: switch it off instead" : "Delete"} onClick={() => remove(m)}>
            Delete
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

// ---------------------------------------------------------------- the card

const BookSetupCard = () => {
  const { toast } = useToast();
  const reloadBook = useReloadBookConfig();
  const [data, setData] = useState<Setup | null>(null);
  const [newChannel, setNewChannel] = useState({ name: "", counts_as: "wholesale" as CountsAs, bc_kind: null as BcKind | null, color: "series-neutral", active: true });
  const [newMarket, setNewMarket] = useState({ name: "", label: "", spellings: "", state: "" });
  const [pack, setPack] = useState<Record<string, string>>({});
  const [packOther, setPackOther] = useState("");
  const [rules, setRules] = useState<Rule[]>([]);
  const [uploadDefault, setUploadDefault] = useState("");
  const [fleet, setFleet] = useState<{ name: string; spellings: string; loose: string }[]>([]);
  const [apps, setApps] = useState({ crm: "", buyback: "" });

  const load = useCallback(() => {
    api
      .get<{ success: boolean; data: Setup }>("/api/settings/book")
      .then((r) => {
        const s = r.data.data;
        setData(s);
        const p: Record<string, string> = {};
        s.config.pack.forEach((c) => (p[`${c.channel_id}|${c.market_id ?? ""}`] = String(c.amount)));
        setPack(p);
        setPackOther(String(s.config.packOther));
        setRules(s.config.rules.map(({ column_name, match, value, channel_id }) => ({ column_name, match, value, channel_id })));
        setUploadDefault(s.config.uploadDefaultId);
        setFleet(s.config.fleetAccounts.map((f) => ({ name: f.name, spellings: f.spellings.join(", "), loose: f.loose.join(", ") })));
        setApps({ crm: s.config.crmChannelId, buyback: s.config.buybackChannelId });
      })
      .catch((e) => toast({ variant: "destructive", title: "Failed to load the book setup", description: e instanceof Error ? e.message : undefined }));
  }, [toast]);
  useEffect(load, [load]);

  const guard = useBookGuard(() => {
    load();
    reloadBook();
  });
  const busy = guard.busy;
  // every save goes through the guard: no cars affected saves; cars affected opens the red warning
  const run = (title: string, action: string, done: string, send: (x?: { confirm: string; reason: string }) => Promise<AxiosResponse>) => guard.run({ title, action, done, send });
  const reset = (section: string, what: string, word: string) =>
    void guard.runAfterPreview(
      { title: `Reset ${what} to how it was set up`, action: "Reset", done: `${word}: back to how it was set up`, send: (x) => api.post(`/api/settings/book/reset/${section}`, x ?? {}) },
      { action: "reset", id: section },
      `Put ${what} back to how Stock Data was set up? What was changed here is replaced (the change log keeps what was there, and Restore can put it back).`,
    );

  if (!data) return <Skeleton className="h-64 w-full" />;
  const cfg = data.config;
  const carsOn = (name: string) => data.channelCars[name] ?? 0;
  const activeMarketList = cfg.markets.filter((m) => m.active);
  const unplaced = data.locations.filter((l) => l.location && !cfg.markets.some((m) => m.active && carsInMarket(m, [l]) > 0));

  const saveChannel = (c: BookChannel, was: BookChannel) => {
    const { name, counts_as, bc_kind, color, active } = c;
    const renamed = name.trim() !== was.name;
    const what = renamed ? `Rename the channel "${was.name}" to "${name.trim()}"` : was.active && !active ? `Switch off the channel "${was.name}"` : `Change the channel "${was.name}"`;
    void run(what, renamed ? "Rename" : "Save", `Channel ${name.trim()} saved`, (x) => api.put(`/api/settings/book/channels/${c.id}`, { name: name.trim(), counts_as, bc_kind, color, active, ...x }));
  };
  const removeChannel = (c: BookChannel) => {
    if (!window.confirm(`Delete the channel "${c.name}"? No car uses it. The change log keeps it and Restore can put it back.`)) return;
    void run(`Delete the channel "${c.name}"`, "Delete", `Channel ${c.name} deleted`, (x) => api.delete(`/api/settings/book/channels/${c.id}`, { data: x ?? {} }));
  };
  const orderChannels = (i: number, d: -1 | 1) =>
    void run("Change the channel order", "Save order", "Channel order saved", (x) => api.post("/api/settings/book/channels/order", { ids: move(cfg.channels, i, d).map((c) => c.id), ...x }));
  const saveMarket = (m: BookMarket, was: BookMarket) =>
    void run(
      was.active && !m.active ? `Switch off the market "${was.label}"` : `Change the market "${was.label}"`,
      "Save",
      `Market ${m.label} saved`,
      (x) => api.put(`/api/settings/book/markets/${m.id}`, { name: m.name, label: m.label.trim(), spellings: m.spellings, state: m.state ?? "", active: m.active, ...x }),
    );
  const removeMarket = (m: BookMarket) => {
    if (!window.confirm(`Delete the market "${m.label}"? No car is in it. Its pack amounts go too; the change log keeps them and Restore can put them back.`)) return;
    void run(`Delete the market "${m.label}"`, "Delete", `Market ${m.label} deleted`, (x) => api.delete(`/api/settings/book/markets/${m.id}`, { data: x ?? {} }));
  };
  const orderMarkets = (i: number, d: -1 | 1) =>
    void run("Change the market order", "Save order", "Market order saved", (x) => api.post("/api/settings/book/markets/order", { ids: move(cfg.markets, i, d).map((m) => m.id), ...x }));

  const savePack = () => {
    const cells: PackCell[] = [];
    for (const [k, v] of Object.entries(pack)) {
      if (v.trim() === "") continue;
      const [channel_id, market_id] = k.split("|");
      cells.push({ channel_id, market_id: market_id || null, amount: Number(v) });
    }
    if (cells.some((c) => !Number.isFinite(c.amount) || c.amount < 0) || !Number.isFinite(Number(packOther))) {
      toast({ variant: "destructive", title: "Pack amounts are dollars, 0 or more" });
      return;
    }
    void run("Change the pack", "Save pack", "Pack saved", (x) => api.put("/api/settings/book/pack", { packOther: Number(packOther), cells, ...x }));
  };
  const saveRules = () => void run("Change the channel rules for the STOCK_DATA upload", "Save rules", "Channel rules saved", (x) => api.put("/api/settings/book/rules", { uploadDefaultId: uploadDefault, rules, ...x }));
  const saveFleet = () =>
    void run("Change the fleet accounts", "Save fleet accounts", "Fleet accounts saved", (x) =>
      api.put("/api/settings/book/fleet", { accounts: fleet.filter((f) => f.name.trim()).map((f) => ({ name: f.name.trim(), spellings: list(f.spellings), loose: list(f.loose) })), ...x }),
    );
  const channelOptions = (onlyOn = false) =>
    cfg.channels
      .filter((c) => !onlyOn || c.active)
      .map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
          {c.active ? "" : " (off)"}
        </option>
      ));

  return (
    <Card>
      {guard.dialog}
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">Book setup</CardTitle>
        <p className="text-sm text-muted-foreground">
          The channels, markets and pack every page counts with, and how a car gets its channel. Set up as Stock Data has always worked;
          change them here when the business changes. Tech Support only; every change is in the change log. A change that affects cars already
          in the book shows them first and needs the name typed and a reason.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <nav aria-label="Book setup sections" className="flex flex-wrap gap-2 text-sm">
          {SUBSECTIONS.map((x) => (
            <button key={x.id} type="button" className="rounded-md border px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => document.getElementById(x.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
              {x.label}
            </button>
          ))}
        </nav>
        {/* ---- channels */}
        <Part
          id="book-channels"
          title="Channels"
          busy={busy}
          onReset={() => reset("channels", "the channels", "Channels")}
          note={
            <>
              What kind of purchase a car was. <HelpTerm text="Counts as" /> decides how every page treats it: Buy Center channels pay on the Buy
              Center payroll gate and fill the Buy Center board&apos;s Regular / Fleet / Driveway columns; Wholesale channels are in the Buyers &amp;
              Sellers market comparison. Renaming a channel renames it on its cars, so it asks for the old name and a reason first. A channel cars use can&apos;t be deleted:
              switch it off and it is no longer offered on the car form.
            </>
          }
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead />
                <TableHead>Name</TableHead>
                <TableHead><HelpTerm text="Counts as" /></TableHead>
                <TableHead><HelpTerm text="Buy Center column" /></TableHead>
                <TableHead>Colour</TableHead>
                <TableHead>On</TableHead>
                <TableHead className="text-right">Cars</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {cfg.channels.map((c, i) => (
                <ChannelRow key={c.id} c={c} cars={carsOn(c.name)} busy={busy} save={saveChannel} remove={removeChannel} order={<Order first={i === 0} last={i === cfg.channels.length - 1} busy={busy} up={() => orderChannels(i, -1)} down={() => orderChannels(i, 1)} />} />
              ))}
              <TableRow>
                <TableCell />
                <TableCell>
                  <Input className="h-8 w-40" placeholder="New channel" value={newChannel.name} onChange={(e) => setNewChannel({ ...newChannel, name: e.target.value })} aria-label="New channel name" />
                </TableCell>
                <TableCell>
                  <select className={selectClass} value={newChannel.counts_as} onChange={(e) => setNewChannel({ ...newChannel, counts_as: e.target.value as CountsAs, bc_kind: e.target.value === "buy_center" ? "regular" : null })} aria-label="New channel counts as">
                    {COUNTS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </TableCell>
                <TableCell>
                  {newChannel.counts_as === "buy_center" && (
                    <select className={selectClass} value={newChannel.bc_kind ?? "regular"} onChange={(e) => setNewChannel({ ...newChannel, bc_kind: e.target.value as BcKind })} aria-label="New channel Buy Center column">
                      {KINDS.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  )}
                </TableCell>
                <TableCell>
                  <select className={selectClass} value={newChannel.color} onChange={(e) => setNewChannel({ ...newChannel, color: e.target.value })} aria-label="New channel colour">
                    {COLOURS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </TableCell>
                <TableCell />
                <TableCell />
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    disabled={busy || !newChannel.name.trim()}
                    onClick={() =>
                      run(`Add the channel "${newChannel.name.trim()}"`, "Add", `Channel ${newChannel.name.trim()} added`, (x) => api.post("/api/settings/book/channels", { ...newChannel, name: newChannel.name.trim(), ...x })).then(
                        (saved) => saved && setNewChannel({ name: "", counts_as: "wholesale", bc_kind: null, color: "series-neutral", active: true }),
                      )
                    }
                  >
                    Add
                  </Button>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
          {data.unknownChannels.length > 0 && (
            <p className="mt-2 text-sm text-muted-foreground">
              Typed on cars but not in this list: {data.unknownChannels.map((u) => `${u.name} (${u.cars})`).join(", ")}. A name starting &quot;BC&quot; counts
              as Buy Center; add it here to set what it counts as.
            </p>
          )}
        </Part>

        {/* ---- markets */}
        <Part
          id="book-markets"
          title="Markets"
          busy={busy}
          onReset={() => reset("markets", "the markets", "Markets")}
          note={
            <>
              Where a car is. <b>Name on the cars</b> is how the car&apos;s location is written in the book; <b>Shown as</b> is what the pages show.{" "}
              <HelpTerm text="Other spellings" /> are read as the market everywhere (reports, the Vehicles filter). A location that is none of these
              shows as Other. The first two markets are the Buyers &amp; Sellers head-to-head; the home state is used by the &quot;hauled here, no
              inbound transport&quot; check.
            </>
          }
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead />
                <TableHead>Name on the cars</TableHead>
                <TableHead>Shown as</TableHead>
                <TableHead><HelpTerm text="Other spellings" /></TableHead>
                <TableHead>State</TableHead>
                <TableHead>On</TableHead>
                <TableHead className="text-right">Cars</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {cfg.markets.map((m, i) => (
                <MarketRow key={m.id} m={m} locations={data.locations} busy={busy} save={saveMarket} remove={removeMarket} order={<Order first={i === 0} last={i === cfg.markets.length - 1} busy={busy} up={() => orderMarkets(i, -1)} down={() => orderMarkets(i, 1)} />} />
              ))}
              <TableRow>
                <TableCell />
                <TableCell>
                  <Input className="h-8 w-32" placeholder="e.g. TUCSON" value={newMarket.name} onChange={(e) => setNewMarket({ ...newMarket, name: e.target.value })} aria-label="New market name" />
                </TableCell>
                <TableCell>
                  <Input className="h-8 w-32" placeholder="Shown as" value={newMarket.label} onChange={(e) => setNewMarket({ ...newMarket, label: e.target.value })} aria-label="New market shown as" />
                </TableCell>
                <TableCell>
                  <Input className="h-8 w-48" placeholder="Other spellings" value={newMarket.spellings} onChange={(e) => setNewMarket({ ...newMarket, spellings: e.target.value })} aria-label="New market other spellings" />
                </TableCell>
                <TableCell>
                  <Input className="h-8 w-14" maxLength={2} value={newMarket.state} onChange={(e) => setNewMarket({ ...newMarket, state: e.target.value.toUpperCase() })} aria-label="New market state" />
                </TableCell>
                <TableCell />
                <TableCell />
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    disabled={busy || !newMarket.name.trim()}
                    onClick={() =>
                      run(`Add the market "${newMarket.name.trim().toUpperCase()}"`, "Add", `Market ${newMarket.name.trim().toUpperCase()} added`, (x) =>
                        api.post("/api/settings/book/markets", { name: newMarket.name.trim(), label: newMarket.label.trim() || newMarket.name.trim().toUpperCase(), spellings: list(newMarket.spellings), state: newMarket.state, active: true, ...x }),
                      ).then((saved) => saved && setNewMarket({ name: "", label: "", spellings: "", state: "" }))
                    }
                  >
                    Add
                  </Button>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
          {unplaced.length > 0 && (
            <p className="mt-2 text-sm text-muted-foreground">
              Locations on cars that are in no market (shown as Other): {unplaced.map((l) => `${l.location} (${l.cars})`).join(", ")}.
            </p>
          )}
        </Part>

        {/* ---- pack */}
        <Part
          id="book-pack"
          title="Pack"
          busy={busy}
          onReset={() => reset("pack", "the pack", "Pack")}
          note={
            <>
              The company&apos;s fixed charge per car, by channel and market. A blank market box uses the channel&apos;s own amount; a channel with
              no amount uses &quot;any other channel&quot;. A car the CRM adds starts with this amount; the check on the car (the red
              &quot;doesn&apos;t match&quot; box) and the explanations use it too. Changing it here never changes cars already in the book: their pack
              is what the sheet, the CRM or the person typing it put there, and is changed on the car&apos;s Edit page.
            </>
          }
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Channel</TableHead>
                <TableHead>Every market</TableHead>
                {activeMarketList.map((m) => (
                  <TableHead key={m.id}>{m.label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {cfg.channels.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className={c.active ? "font-medium" : "text-muted-foreground"}>
                    {c.name}
                    {c.active ? "" : " (off)"}
                  </TableCell>
                  {[null, ...activeMarketList.map((m) => m.id)].map((mid) => {
                    const k = `${c.id}|${mid ?? ""}`;
                    return (
                      <TableCell key={k}>
                        <span className="flex items-center gap-1">
                          $
                          <Input
                            className="h-8 w-20"
                            inputMode="decimal"
                            placeholder={mid ? "same" : packOther}
                            value={pack[k] ?? ""}
                            onChange={(e) => setPack({ ...pack, [k]: e.target.value })}
                            aria-label={`Pack ${c.name} ${mid ? cfg.markets.find((m) => m.id === mid)?.label : "every market"}`}
                          />
                        </span>
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
              <TableRow>
                <TableCell className="font-medium">Any other channel</TableCell>
                <TableCell>
                  <span className="flex items-center gap-1">
                    $
                    <Input className="h-8 w-20" inputMode="decimal" value={packOther} onChange={(e) => setPackOther(e.target.value)} aria-label="Pack for any other channel" />
                  </span>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <div className="mt-2">
            <Button size="sm" disabled={busy} onClick={savePack}>
              Save pack
            </Button>
          </div>
        </Part>

        {/* ---- channel rules */}
        <Part
          id="book-rules"
          title="Channel rules for the STOCK_DATA upload"
          busy={busy}
          onReset={() => reset("rules", "the channel rules", "Channel rules")}
          note={
            <>
              When the spreadsheet is uploaded on the Vehicles page, each car&apos;s channel comes from the first rule that matches its row,
              top to bottom; a row no rule matches gets the &quot;anything else&quot; channel. Words are compared in capitals with spaces at the ends
              trimmed. A rule changes cars already in the book at the next upload (the upload rewrites their channel), so a change shows how many cars from the
              sheet would get a different channel before it saves.
            </>
          }
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>Column in the file</TableHead>
                <TableHead>Match</TableHead>
                <TableHead>Words</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.map((r, i) => (
                <TableRow key={i}>
                  <TableCell className="tabular-nums">{i + 1}</TableCell>
                  <TableCell>
                    <Input className="h-8 w-32" list="stock-data-columns" value={r.column_name} onChange={(e) => setRules(rules.map((x, j) => (j === i ? { ...x, column_name: e.target.value.toUpperCase() } : x)))} aria-label="Column" />
                  </TableCell>
                  <TableCell>
                    <select className={selectClass} value={r.match} onChange={(e) => setRules(rules.map((x, j) => (j === i ? { ...x, match: e.target.value as MatchType, value: e.target.value === "fleet_account" ? null : x.value ?? "" } : x)))} aria-label="Match">
                      {MATCHES.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </TableCell>
                  <TableCell>
                    {r.match === "fleet_account" ? (
                      <span className="text-sm text-muted-foreground">one of the fleet accounts below</span>
                    ) : (
                      <Input className="h-8 w-40" value={r.value ?? ""} onChange={(e) => setRules(rules.map((x, j) => (j === i ? { ...x, value: e.target.value.toUpperCase() } : x)))} aria-label="Words" />
                    )}
                  </TableCell>
                  <TableCell>
                    <select className={selectClass} value={r.channel_id} onChange={(e) => setRules(rules.map((x, j) => (j === i ? { ...x, channel_id: e.target.value } : x)))} aria-label="Channel">
                      {channelOptions()}
                    </select>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <IconButton label="Move up" disabled={i === 0} onClick={() => setRules(move(rules, i, -1))}>
                      <ArrowUp className="h-4 w-4" />
                    </IconButton>
                    <IconButton label="Move down" disabled={i === rules.length - 1} onClick={() => setRules(move(rules, i, 1))}>
                      <ArrowDown className="h-4 w-4" />
                    </IconButton>
                    <IconButton label="Remove rule" onClick={() => setRules(rules.filter((_, j) => j !== i))}>
                      <X className="h-4 w-4" />
                    </IconButton>
                  </TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell />
                <TableCell colSpan={3} className="text-sm">
                  Anything else
                </TableCell>
                <TableCell>
                  <select className={selectClass} value={uploadDefault} onChange={(e) => setUploadDefault(e.target.value)} aria-label="Channel for anything else">
                    {channelOptions()}
                  </select>
                </TableCell>
                <TableCell />
              </TableRow>
            </TableBody>
          </Table>
          <datalist id="stock-data-columns">
            {COLUMNS.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setRules([...rules, { column_name: "FROM", match: "equals", value: "", channel_id: cfg.channels[0]?.id ?? "" }])}>
              Add a rule
            </Button>
            <Button size="sm" disabled={busy} onClick={saveRules}>
              Save rules
            </Button>
          </div>
        </Part>

        {/* ---- fleet accounts */}
        <Part
          id="book-fleet"
          title="Fleet accounts"
          busy={busy}
          onReset={() => reset("fleet", "the fleet accounts", "Fleet accounts")}
          note={
            <>
              The accounts a &quot;is a fleet account&quot; rule matches in the FLEET BC column. <HelpTerm text="Other spellings" /> are exact (in
              capitals). <HelpTerm text="Rules check matches" /> are only for Rules &amp; Data Check naming where a fleet car came from: letters only,
              end with * for &quot;starts with&quot; (UNITEDRENTAL* also catches UNITED RENTAL and UNTIED RENTALS typos).
            </>
          }
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Account</TableHead>
                <TableHead><HelpTerm text="Other spellings" /></TableHead>
                <TableHead><HelpTerm text="Rules check matches" /></TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {fleet.map((f, i) => (
                <TableRow key={i}>
                  <TableCell>
                    <Input className="h-8 w-48" value={f.name} onChange={(e) => setFleet(fleet.map((x, j) => (j === i ? { ...x, name: e.target.value.toUpperCase() } : x)))} aria-label="Account" />
                  </TableCell>
                  <TableCell>
                    <Input className="h-8 w-64" value={f.spellings} placeholder="comma between" onChange={(e) => setFleet(fleet.map((x, j) => (j === i ? { ...x, spellings: e.target.value } : x)))} aria-label="Other spellings" />
                  </TableCell>
                  <TableCell>
                    <Input className="h-8 w-64" value={f.loose} placeholder="e.g. HERCRENTAL*" onChange={(e) => setFleet(fleet.map((x, j) => (j === i ? { ...x, loose: e.target.value } : x)))} aria-label="Rules check matches" />
                  </TableCell>
                  <TableCell>
                    <IconButton label="Remove account" onClick={() => setFleet(fleet.filter((_, j) => j !== i))}>
                      <X className="h-4 w-4" />
                    </IconButton>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setFleet([...fleet, { name: "", spellings: "", loose: "" }])}>
              Add an account
            </Button>
            <Button size="sm" disabled={busy} onClick={saveFleet}>
              Save fleet accounts
            </Button>
          </div>
        </Part>

        {/* ---- the apps */}
        <Part
          id="book-apps"
          title="Channel the apps add cars on"
          busy={busy}
          onReset={() => reset("apps", "the apps' channels", "App channels")}
          note="A car added by the CRM (Settings > Adding cars to the book) and a buyback record made from Fleet Command start on these channels; change it on the car when it is something else."
        >
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-2">
              CRM purchases
              <select className={selectClass} value={apps.crm} onChange={(e) => setApps({ ...apps, crm: e.target.value })}>
                {channelOptions(true)}
              </select>
            </label>
            <label className="flex items-center gap-2">
              Fleet Command buybacks
              <select className={selectClass} value={apps.buyback} onChange={(e) => setApps({ ...apps, buyback: e.target.value })}>
                {channelOptions(true)}
              </select>
            </label>
            <Button
              size="sm"
              disabled={busy || (apps.crm === cfg.crmChannelId && apps.buyback === cfg.buybackChannelId)}
              onClick={() => run("Change the channel the apps add cars on", "Save", "Channels for the apps saved", (x) => api.put("/api/settings/book/apps", { crmChannelId: apps.crm, buybackChannelId: apps.buyback, ...x }))}
            >
              Save
            </Button>
          </div>
        </Part>
      </CardContent>
    </Card>
  );
};

// up / down arrows (channels and markets keep their order on the server)
function Order({ first, last, busy, up, down }: { first: boolean; last: boolean; busy: boolean; up: () => void; down: () => void }) {
  return (
    <>
      <IconButton label="Move up" disabled={busy || first} onClick={up}>
        <ArrowUp className="h-4 w-4" />
      </IconButton>
      <IconButton label="Move down" disabled={busy || last} onClick={down}>
        <ArrowDown className="h-4 w-4" />
      </IconButton>
    </>
  );
}

export default BookSetupCard;
