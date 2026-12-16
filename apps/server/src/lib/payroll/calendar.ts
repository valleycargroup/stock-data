import type { Lane } from "./schema";
import { bankHoliday } from "./holidays";
import { DEFAULT_PAYDAY_RULE, type PayDayRule } from "./settings";

// THE PAY CALENDAR: wholesale on the 1st and the 15th; Buy Center and retail biweekly,
// Wednesday to Tuesday, paid the Friday (anchor: Friday 2 Jan 2026, his BW_ANCHOR).
// His semiOnOrAfter() never moved a payday off a weekend and nobody has decided the rule
// (CLAUDE.md "Still open"). WORKING ASSUMPTION, switchable in Settings > Book Rules (Payroll) (lib/payroll/settings.ts):
// a payday on a Saturday or Sunday is paid the Monday after (or the Friday before); a payday on a US bank
// holiday is not moved unless "Move paydays off bank holidays" is on, then it moves the same way.
// Every function takes the rule; left out, it is the rule the calendar had before the settings existed.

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

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Why a date is not a day pay goes out: "Saturday", "Sunday", a holiday's name (when holidays move), or null. */
export function notAPayday(s: string, rule: PayDayRule = DEFAULT_PAYDAY_RULE): string | null {
  const dow = s2d(s).getUTCDay();
  if (dow === 6 || dow === 0) return WEEKDAY[dow];
  if (rule.holidays) return bankHoliday(s);
  return null;
}

// The weekend (and holiday) rule: step off the day in the rule's direction until pay can go out.
export function shiftOffWeekend(s: string, rule: PayDayRule = DEFAULT_PAYDAY_RULE): string {
  const step = rule.weekend === "before" ? -1 : 1;
  let d = s;
  for (let i = 0; i < 10 && notAPayday(d, rule); i++) d = addDays(d, step);
  return d;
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

// A pay date moved off a weekend (or holiday) still belongs to its scheduled payday: look a few days back (paid
// after) or forward (paid before) for the payday it was moved from.
export function scheduledFor(payDate: string, lane: Lane, rule: PayDayRule = DEFAULT_PAYDAY_RULE): string {
  const dir = rule.weekend === "before" ? 1 : -1;
  for (let n = 0; n <= 5; n++) {
    const cand = addDays(payDate, dir * n);
    if (scheduledOnOrBefore(cand, lane) === cand && shiftOffWeekend(cand, rule) === payDate) return cand;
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

// The next payday: the first scheduled payday whose pay date (after the rule) is on or after `from`. With the
// Friday-before rule a payday on Sunday the 15th is paid Friday the 13th, so on Saturday the 14th the next one
// is the 1st.
export function nextPayDate(lane: Lane, from: string, rule: PayDayRule = DEFAULT_PAYDAY_RULE): string {
  let s = scheduledOnOrAfter(from, lane);
  for (let i = 0; i < 4 && shiftOffWeekend(s, rule) < from; i++) s = scheduledOnOrAfter(addDays(s, 1), lane);
  return shiftOffWeekend(s, rule);
}

export function upcomingPaydays(lane: Lane, from: string, count = 6, rule: PayDayRule = DEFAULT_PAYDAY_RULE): { scheduled: string; pay_date: string; moved: string | null }[] {
  const out: { scheduled: string; pay_date: string; moved: string | null }[] = [];
  let s = scheduledOnOrAfter(from, lane);
  while (out.length < count) {
    const pay = shiftOffWeekend(s, rule);
    if (pay >= from) out.push({ scheduled: s, pay_date: pay, moved: notAPayday(s, rule) });
    s = scheduledOnOrAfter(addDays(s, 1), lane);
  }
  return out;
}
