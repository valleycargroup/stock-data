import { can } from "@/lib/api";
import { NAV_ITEMS, canNav } from "@/lib/nav";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { connectionsApi, type Connection } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";

// The Connections strip at the top of every page (VB-811): each app's feed, whether it is updating by
// itself, and when it last did. Green: fine. Amber: not updated for a while, or waiting for its first
// pull. Red: failing or paused. Grey: not set up. A full admin can click through to the feed's page.

function ago(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

const LOOK: Record<Connection["state"], { dot: string; text: string }> = {
  ok: { dot: "bg-emerald-500", text: "" },
  waiting: { dot: "bg-amber-400", text: "waiting for its first pull" },
  stale: { dot: "bg-amber-400", text: "not updated for a while" },
  failing: { dot: "bg-red-500", text: "last update failed" },
  paused: { dot: "bg-red-500", text: "paused" },
  off: { dot: "bg-slate-300", text: "not set up" },
};

function describe(c: Connection): string {
  const how = c.pullMinutes ? `updates by itself (when the ${c.label} pings, and every ${c.pullMinutes} min)` : `updates when the ${c.label} pings`;
  const last = c.lastRun ? `Last update ${new Date(c.lastRun.at).toLocaleString()}${c.lastRun.triggeredBy ? ` (${c.lastRun.triggeredBy})` : ""}.` : "Never updated yet.";
  const err = c.state === "failing" && c.lastRun?.error ? ` Error: ${c.lastRun.error}` : "";
  return `${c.label}: ${how}. ${last}${err}`;
}

const ConnectionsStrip = () => {
  const { user } = useAuth();
  const [feeds, setFeeds] = useState<Connection[] | null>(null);
  const [, tick] = useState(0);

  useEffect(() => {
    let alive = true;
    const load = () => connectionsApi.list().then((f) => alive && setFeeds(f)).catch(() => {});
    load();
    const poll = setInterval(() => document.visibilityState === "visible" && load(), 60_000);
    const clock = setInterval(() => tick((n) => n + 1), 30_000); // keeps "x min ago" current
    return () => {
      alive = false;
      clearInterval(poll);
      clearInterval(clock);
    };
  }, []);

  if (!feeds) return null;
  // each app links to its page for whoever may open that page
  const linkable = (page: string) => { const item = NAV_ITEMS.find((i) => i.to === page); return !!item && canNav(user, item.permission); };
  const allOk = feeds.every((f) => f.state === "ok" || f.state === "off");

  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-md border bg-card px-3 py-1.5 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">Connections</span>
      {feeds.map((c) => {
        const look = LOOK[c.state];
        const inner = (
          <span className="inline-flex items-center gap-1.5" title={describe(c)}>
            <span className={`inline-block h-2 w-2 rounded-full ${look.dot}`} aria-hidden />
            <span className="text-foreground">{c.label}</span>
            <span>{look.text || `updated ${ago(c.lastGoodRun)}`}</span>
          </span>
        );
        return linkable(c.page) ? (
          <Link key={c.source} to={c.page} className="hover:underline">
            {inner}
          </Link>
        ) : (
          <span key={c.source}>{inner}</span>
        );
      })}
      <span className="ml-auto">{allOk ? "Automatic" : "Needs attention"}</span>
    </div>
  );
};

export default ConnectionsStrip;
