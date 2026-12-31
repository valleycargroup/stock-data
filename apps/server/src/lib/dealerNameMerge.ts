import db from "./db";
import { getSetting } from "./appSettings";
import { ensureBookExtras } from "./bookExtras";

// Dealer names that differ only by spaces, punctuation or capitals ("ABC MOTORS, LLC" / "abc motors llc") count as
// one dealer while Settings > Book Rules "Merge dealer names that differ only by spaces, punctuation or capitals" is
// on (titles-dealers-reps package, 2026-12-04). A mapping only: no stored SOLD TO is ever rewritten.
//
//   - Dealers > a name with no link of its own takes the link of a linked spelling with the same letters and digits
//     (vehicle.dealer_link "alias_auto"), when only one dealer has such a spelling.
//   - Cars with no dealer group under the most used spelling of their letters and digits.
//   - A person can keep a spelling apart (dealer_name_merge kind "keep_apart", with a reason) and undo that later.
//
// Names that differ in any other way (a city, a group name) stay apart until a person links them, as before.

export const squashName = (name: unknown): string => String(name ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "");
const fold = (name: unknown): string => String(name ?? "").trim().replace(/\s+/g, " ").toUpperCase();

export interface NameMerger {
  on: boolean;
  keptApart: Set<string>; // folded spellings a person kept apart
  /** the spelling a name is counted under (itself when off, kept apart or alone) */
  canonical: (name: unknown) => string;
}

export async function nameMerger(names: unknown[]): Promise<NameMerger> {
  await ensureBookExtras();
  const on = !!(await getSetting("dealerNameAutoMerge"));
  const kept = await db("dealer_name_merge").where({ kind: "keep_apart" }).whereNull("undone_at").select("name");
  const keptApart = new Set<string>(kept.map((k) => fold(k.name)));
  if (!on) return { on, keptApart, canonical: (n) => fold(n) };
  // the most used spelling of each squashed name (ties: alphabetical), leaving out the kept-apart spellings
  const counts = new Map<string, Map<string, number>>();
  for (const n of names) {
    const f = fold(n);
    if (!f || keptApart.has(f)) continue;
    const sq = squashName(f);
    if (!sq) continue;
    const m = counts.get(sq) || new Map<string, number>();
    m.set(f, (m.get(f) || 0) + 1);
    counts.set(sq, m);
  }
  const best = new Map<string, string>();
  for (const [sq, m] of counts) best.set(sq, Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]);
  return {
    on,
    keptApart,
    canonical: (n) => {
      const f = fold(n);
      if (!f || keptApart.has(f)) return f;
      return best.get(squashName(f)) ?? f;
    },
  };
}

/** alias -> dealer for the spellings with no link of their own (only where one dealer owns that squashed name) */
export function autoAliasLookup(aliases: { alias: string; dealer_id: string }[], merger: NameMerger): (name: unknown) => string | null {
  if (!merger.on) return () => null;
  const bySq = new Map<string, Set<string>>();
  for (const a of aliases) {
    if (merger.keptApart.has(fold(a.alias))) continue;
    const sq = squashName(a.alias);
    if (!sq) continue;
    bySq.set(sq, (bySq.get(sq) || new Set<string>()).add(a.dealer_id));
  }
  return (name) => {
    const f = fold(name);
    if (!f || merger.keptApart.has(f)) return null;
    const ids = bySq.get(squashName(f));
    return ids && ids.size === 1 ? Array.from(ids)[0] : null;
  };
}

// ---- keeping a spelling apart (and undoing it); every change also goes in the Activity change log by its route

export async function keptApartList() {
  await ensureBookExtras();
  return db("dealer_name_merge").where({ kind: "keep_apart" }).orderBy("created_at", "desc").select("*");
}

export async function keepApart(name: string, reason: string, by: string) {
  await ensureBookExtras();
  const f = fold(name);
  const live = await db("dealer_name_merge").where({ name: f }).whereNull("undone_at").first("id");
  if (live) return { id: live.id as string, already: true };
  const [row] = await db("dealer_name_merge").insert({ name: f, kind: "keep_apart", reason, created_by: by }).returning("id");
  return { id: (typeof row === "object" ? row.id : row) as string, already: false };
}

export async function undoKeepApart(id: string, reason: string, by: string) {
  await ensureBookExtras();
  const n = await db("dealer_name_merge").where({ id }).whereNull("undone_at").update({ undone_at: db.fn.now(), undone_by: by, undo_reason: reason });
  return n > 0;
}
