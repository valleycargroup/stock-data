// US bank holidays, as the Federal Reserve observes them, worked out for any year (no list of dates to keep
// up to date). Used by the pay calendar when Settings > Book Rules (Payroll) has "Move paydays off bank holidays" on.
//
// The Federal Reserve's rule for a fixed-date holiday: on a Sunday it is observed the Monday after; on a
// Saturday it is NOT moved (banks are open the Friday before), so there is no weekday holiday that year.
//
//   New Year's Day             1 January
//   Martin Luther King Jr. Day third Monday of January
//   Washington's Birthday      third Monday of February
//   Memorial Day               last Monday of May
//   Juneteenth                 19 June
//   Independence Day           4 July
//   Labor Day                  first Monday of September
//   Columbus Day               second Monday of October
//   Veterans Day               11 November
//   Thanksgiving Day           fourth Thursday of November
//   Christmas Day              25 December

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const dow = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

// the n-th given weekday of a month (n = -1: the last one)
function nthWeekday(y: number, m: number, weekday: number, n: number): string {
  if (n > 0) {
    const first = dow(y, m, 1);
    return iso(y, m, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
  }
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = dow(y, m, days);
  return iso(y, m, days - ((last - weekday + 7) % 7));
}

// a fixed date: Sunday -> the Monday after; Saturday -> not observed
function fixed(y: number, m: number, d: number): string | null {
  const w = dow(y, m, d);
  if (w === 0) return iso(y, m, d + 1);
  if (w === 6) return null;
  return iso(y, m, d);
}

const cache = new Map<number, Map<string, string>>();

/** date (YYYY-MM-DD) -> holiday name, for one year */
export function bankHolidays(year: number): Map<string, string> {
  const hit = cache.get(year);
  if (hit) return hit;
  const list: [string | null, string][] = [
    [fixed(year, 1, 1), "New Year's Day"],
    [nthWeekday(year, 1, 1, 3), "Martin Luther King Jr. Day"],
    [nthWeekday(year, 2, 1, 3), "Washington's Birthday"],
    [nthWeekday(year, 5, 1, -1), "Memorial Day"],
    [fixed(year, 6, 19), "Juneteenth"],
    [fixed(year, 7, 4), "Independence Day"],
    [nthWeekday(year, 9, 1, 1), "Labor Day"],
    [nthWeekday(year, 10, 1, 2), "Columbus Day"],
    [fixed(year, 11, 11), "Veterans Day"],
    [nthWeekday(year, 11, 4, 4), "Thanksgiving Day"],
    [fixed(year, 12, 25), "Christmas Day"],
  ];
  const out = new Map<string, string>();
  for (const [d, name] of list) if (d) out.set(d, name);
  cache.set(year, out);
  return out;
}

/** the bank holiday on this date, or null */
export function bankHoliday(date: string): string | null {
  return bankHolidays(Number(date.slice(0, 4))).get(date) ?? null;
}
