// Today's date where the business is (Phoenix), as YYYY-MM-DD.
// The server's clock is UTC, so `new Date().toISOString().slice(0, 10)` rolls over to tomorrow at
// 5 PM Phoenix time; month-to-date, year-to-date and pay dates must not.
export const BUSINESS_TZ = "America/Phoenix";

export function businessToday(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
