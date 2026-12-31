import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/lib/api";

// The book setup (Settings > Book setup, Tech Support only): channels, markets, pack. Every page reads it
// through useBookConfig(); plain helpers (the pack check, the glossary) read bookConfigNow(). Until the
// server answers, both are the setup Stock Data shipped with, so nothing flickers or changes.

export type CountsAs = "wholesale" | "buy_center" | "trade" | "d2d";
export type BcKind = "regular" | "fleet" | "driveway";

export interface BookChannel {
  id: string;
  seed_key: string | null;
  name: string;
  counts_as: CountsAs;
  bc_kind: BcKind | null;
  sort_order: number;
  active: boolean;
  color: string;
}
export interface BookMarket {
  id: string;
  seed_key: string | null;
  name: string;
  label: string;
  spellings: string[];
  state: string | null;
  sort_order: number;
  active: boolean;
}
export interface PackCell {
  channel_id: string;
  market_id: string | null;
  amount: number;
}
export interface ClientBookConfig {
  channels: BookChannel[];
  markets: BookMarket[];
  pack: PackCell[];
  packOther: number;
  fleetAccounts: { name: string; spellings: string[] }[];
  crmChannel: string;
  buybackChannel: string;
}

const ch = (k: string, name: string, counts_as: CountsAs, bc_kind: BcKind | null, n: number, color: string, active = true): BookChannel => ({
  id: `seed:${k}`, seed_key: k, name, counts_as, bc_kind, sort_order: n, active, color,
});
export const SEED_BOOK: ClientBookConfig = {
  channels: [
    ch("wholesale", "Wholesale", "wholesale", null, 1, "series-1"),
    ch("bc_regular", "BC regular", "buy_center", "regular", 2, "series-2"),
    ch("bc_fleet", "BC fleet", "buy_center", "fleet", 3, "series-3"),
    ch("bc_driveway", "BC driveway", "buy_center", "driveway", 4, "series-4"),
    ch("trade", "Trade", "trade", null, 5, "series-neutral"),
    ch("d2d", "D2D", "d2d", null, 6, "series-neutral", false),
  ],
  markets: [
    { id: "seed:phoenix", seed_key: "phoenix", name: "PHOENIX", label: "PHOENIX", spellings: [], state: "AZ", sort_order: 1, active: true },
    { id: "seed:dallas", seed_key: "dallas", name: "DALLAS", label: "DALLAS", spellings: [], state: "TX", sort_order: 2, active: true },
  ],
  pack: [
    { channel_id: "seed:wholesale", market_id: null, amount: 350 },
    { channel_id: "seed:wholesale", market_id: "seed:phoenix", amount: 250 },
    { channel_id: "seed:bc_regular", market_id: null, amount: 350 },
    { channel_id: "seed:bc_fleet", market_id: null, amount: 350 },
    { channel_id: "seed:bc_driveway", market_id: null, amount: 350 },
    { channel_id: "seed:trade", market_id: null, amount: 350 },
    { channel_id: "seed:d2d", market_id: null, amount: 0 },
  ],
  packOther: 350,
  fleetAccounts: [
    { name: "UNITED RENTALS", spellings: ["UNTIED RENTALS"] },
    { name: "EZ K LIQUIDATORS", spellings: ["EZK LIQUIDATOR", "EZK LIQUIDATORS"] },
    { name: "HERC RENTALS", spellings: ["HERCRENTALS"] },
    { name: "GOLF CART FARM", spellings: [] },
  ],
  crmChannel: "BC regular",
  buybackChannel: "Wholesale",
};

let current: ClientBookConfig = SEED_BOOK;
export const bookConfigNow = () => current;

const BookContext = createContext<{ config: ClientBookConfig; reload: () => void }>({ config: SEED_BOOK, reload: () => undefined });

export function BookConfigProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [config, setConfig] = useState<ClientBookConfig>(SEED_BOOK);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!user) return;
    api
      .get<{ success: boolean; data: ClientBookConfig }>("/api/book-config")
      .then((r) => {
        if (r.data?.success) {
          current = r.data.data;
          setConfig(r.data.data);
        }
      })
      .catch(() => undefined);
  }, [user, n]);
  return <BookContext.Provider value={{ config, reload: () => setN((x) => x + 1) }}>{children}</BookContext.Provider>;
}

export const useBookConfig = () => useContext(BookContext).config;
export const useReloadBookConfig = () => useContext(BookContext).reload;

// ---------------------------------------------------------------- helpers

export const activeChannels = (c: ClientBookConfig) => c.channels.filter((x) => x.active);
export const activeMarkets = (c: ClientBookConfig) => c.markets.filter((x) => x.active);
export const channelByName = (c: ClientBookConfig, name: string | null | undefined) => (name ? c.channels.find((x) => x.name === name) : undefined);
// a name typed by hand that is not in the list counts as Buy Center when it starts "BC", as it always did
export const isBuyCenter = (c: ClientBookConfig, name: string | null | undefined) => {
  const x = channelByName(c, name);
  return x ? x.counts_as === "buy_center" : String(name ?? "").startsWith("BC");
};
export const channelsOfKind = (c: ClientBookConfig, kind: BcKind) => c.channels.filter((x) => x.counts_as === "buy_center" && x.bc_kind === kind);
// the heading for a Buy Center column: the channel's name when one channel is that column
export function kindLabel(c: ClientBookConfig, kind: BcKind): string {
  const list = channelsOfKind(c, kind).filter((x) => x.active);
  return list.length ? list.map((x) => x.name).join(" / ") : `Buy Center ${kind}`;
}
export const firstOfKind = (c: ClientBookConfig, counts: CountsAs) => c.channels.find((x) => x.active && x.counts_as === counts)?.name;

export const channelColor = (c: ClientBookConfig, name: string) => `var(--${channelByName(c, name)?.color ?? "series-neutral"})`;

// "PHOENIX" -> "Phoenix" (an all-capitals label), anything else as written
export function marketWord(m: Pick<BookMarket, "label">): string {
  const l = m.label.trim();
  return l === l.toUpperCase() ? l.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (_x, a: string, b: string) => a + b.toUpperCase()) : l;
}
// what to show for a car's location: its market's label (a spelling counts as the market), else as written
export function locationLabel(c: ClientBookConfig, location: string | null | undefined): string {
  if (!location) return location ?? "";
  const up = location.trim().toUpperCase();
  const m = activeMarkets(c).find((x) => x.name === location || x.spellings.includes(up));
  return m ? m.label : location;
}

export function marketContaining(c: ClientBookConfig, location: string | null | undefined): BookMarket | undefined {
  const up = String(location ?? "").trim().toUpperCase();
  const loc = String(location ?? "").toUpperCase();
  return activeMarkets(c).find((m) => m.spellings.includes(up) || loc.includes(m.name.toUpperCase()));
}

export function expectedPack(c: ClientBookConfig, location: string | null, channel: string | null): number {
  const chn = channelByName(c, channel);
  if (!chn) return c.packOther;
  const mk = marketContaining(c, location);
  const cell = mk && c.pack.find((p) => p.channel_id === chn.id && p.market_id === mk.id);
  if (cell) return cell.amount;
  const def = c.pack.find((p) => p.channel_id === chn.id && p.market_id === null);
  return def ? def.amount : c.packOther;
}

// ---- the pack rule in words (the same facts, in the phrasing each place has always used)

const dollars = (n: number) => `$${Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const inSentence = (name: string) => name.replace(/^([A-Z])([a-z]\S*)/, (_m, a: string, b: string) => a.toLowerCase() + b);

interface PackFacts {
  cells: { amount: number; market: string; channel: string }[]; // a market that differs from the channel's own amount
  rest: number;
  channels: { amount: number; channel: string; d2d: boolean }[]; // a channel that differs from "everywhere else"
}
function packFacts(c: ClientBookConfig): PackFacts {
  const cells: PackFacts["cells"] = [];
  const channels: PackFacts["channels"] = [];
  for (const chn of c.channels) {
    const def = c.pack.find((p) => p.channel_id === chn.id && p.market_id === null);
    const base = def ? def.amount : c.packOther;
    for (const m of activeMarkets(c)) {
      const cell = c.pack.find((p) => p.channel_id === chn.id && p.market_id === m.id);
      if (cell && cell.amount !== base) cells.push({ amount: cell.amount, market: marketWord(m), channel: chn.name });
    }
    if (def && def.amount !== c.packOther) channels.push({ amount: def.amount, channel: chn.name, d2d: chn.counts_as === "d2d" });
  }
  return { cells, rest: c.packOther, channels };
}
// "Phoenix wholesale $250, $350 everywhere else, $0 on D2D" (the car form and car page)
export function packRuleForm(c: ClientBookConfig): string {
  const f = packFacts(c);
  return [...f.cells.map((x) => `${x.market} ${inSentence(x.channel)} ${dollars(x.amount)}`), `${dollars(f.rest)} everywhere else`, ...f.channels.map((x) => `${dollars(x.amount)} on ${x.channel}`)].join(", ");
}
// "$250 Phoenix wholesale, $350 everywhere else, $0 on D2D" (the "pack amount" explanation)
export function packRuleShort(c: ClientBookConfig): string {
  const f = packFacts(c);
  return [...f.cells.map((x) => `${dollars(x.amount)} ${x.market} ${inSentence(x.channel)}`), `${dollars(f.rest)} everywhere else`, ...f.channels.map((x) => `${dollars(x.amount)} on ${x.channel}`)].join(", ");
}
// "$250 on a Phoenix wholesale car, $350 on every other car, $0 on a D2D deal" (the "pack" explanation)
export function packRuleLong(c: ClientBookConfig): string {
  const f = packFacts(c);
  return [
    ...f.cells.map((x) => `${dollars(x.amount)} on a ${x.market} ${inSentence(x.channel)} car`),
    `${dollars(f.rest)} on every other car`,
    ...f.channels.map((x) => `${dollars(x.amount)} on a ${x.channel} ${x.d2d ? "deal" : "car"}`),
  ].join(", ");
}
