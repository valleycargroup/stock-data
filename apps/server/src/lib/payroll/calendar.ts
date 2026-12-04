import type { Lane } from "./schema";

// THE PAY CALENDAR: wholesale on the 1st and the 15th; Buy Center and retail biweekly,
// Wednesday to Tuesday, paid the Friday (anchor: Friday 2 Jan 2026, his BW_ANCHOR).
// His semiOnOrAfter() never moved a payday off a weekend and nobody has decided the rule
// (CLAUDE.md "Still open"). WORKING ASSUMPTION, shown on the page: a payday on a Saturday or
// Sunday is paid the Monday after. Holidays are not moved (no holiday calendar was agreed).

// ---------------------------------------------------------------------------------------------
// dates: plain YYYY-MM-DD strings, worked in UTC so a date never slides a day

export const d2s = (d: Date) => d.toISOString().slice(0, 10);
export const s2d = (s: string) => new Date(`${s}T00:00:00Z`);
export const addDays = (s: string, n: number) => {
  const d = s2d(s);
  d.setUTCDate(d.getUTCDate() + n);
  return d2s(d);
};
export const isIsoDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(s2d(s).getTime());

const BW_ANCHOR = "2026-01-02"; // a known Friday payday (his BW_ANCHOR)
export const isBiweekly = (lane: Lane) => lane !== "wholesale";

// The weekend rule (working assumption): Saturday or Sunday moves to the Monday after.
export function shiftOffWeekend(s: string): string {
  const dow = s2d(s).getUTCDay();
  if (dow === 6) return addDays(s, 2);
  if (dow === 0) return addDays(s, 1);
  return s;
}

// The scheduled payday on or before a date (semi-monthly: the 1st or 15th; biweekly: anchor + 14n).
export function scheduledOnOrBefore(s: string, lane: Lane): string {
  if (!isBiweekly(lane)) {
    const d = s2d(s);
    const day = d.getUTCDate() >= 15 ? 15 : 1;
    return d2s(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day)));
  }
  const diff = Math.floor((s2d(s).getTime() - s2d(BW_ANCHOR).getTime()) / 86400000);
  return addDays(BW_ANCHOR, Math.floor(diff / 14) * 14);
}

export function scheduledOnOrAfter(s: string, lane: Lane): string {
  const before = scheduledOnOrBefore(s, lane);
  if (before === s) return s;
  if (isBiweekly(lane)) return addDays(before, 14);
  const d = s2d(before);
  return d.getUTCDate() === 1
    ? d2s(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 15)))
    : d2s(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)));
}

// A pay date moved off a weekend still belongs to its scheduled payday: look back up to two days.
export function scheduledFor(payDate: string, lane: Lane): string {
  for (let back = 0; back <= 2; back++) {
    const cand = addDays(payDate, -back);
    if (scheduledOnOrBefore(cand, lane) === cand && shiftOffWeekend(cand) === payDate) return cand;
  }
  return scheduledOnOrBefore(payDate, lane);
}

// The window a payday covers (his periodOf): biweekly closes the Tuesday before the Friday and
// opens the Wednesday 13 days earlier; semi-monthly runs from the previous scheduled payday.
export function windowOf(scheduled: string, lane: Lane): { start: string; end: string } {
  if (isBiweekly(lane)) {
    const end = addDays(scheduled, -3);
    return { start: addDays(end, -13), end };
  }
  return { start: scheduledOnOrBefore(addDays(scheduled, -1), lane), end: scheduled };
}

export function nextPayDate(lane: Lane, from: string): string {
  return shiftOffWeekend(scheduledOnOrAfter(from, lane));
}

export function upcomingPaydays(lane: Lane, from: string, count = 6): { scheduled: string; pay_date: string }[] {
  const out: { scheduled: string; pay_date: string }[] = [];
  let s = scheduledOnOrAfter(from, lane);
  for (let i = 0; i < count; i++) {
    out.push({ scheduled: s, pay_date: shiftOffWeekend(s) });
    s = scheduledOnOrAfter(addDays(s, 1), lane);
  }
  return out;
}
