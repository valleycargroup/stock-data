import type { Knex } from "knex";
import { BUSINESS_TZ, businessToday } from "./businessDay";

// Changing or clearing a value a person typed asks why when someone else typed it, or it was typed before today. Putting
// your own entry right the same day asks nothing (the change is in History either way).
export interface TypedValue {
  by: string | null; // their email
  at: Date | string | null;
}
const same = (a: string | null, b: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
export const typedNeedsWhy = (t: TypedValue, me: string | null): boolean => !same(t.by, me) || !t.at || businessToday(new Date(t.at)) < businessToday();

const on = (at: TypedValue["at"]) => (at ? ` on ${new Intl.DateTimeFormat("en-US", { timeZone: BUSINESS_TZ, month: "numeric", day: "numeric", year: "numeric" }).format(new Date(at))}` : "");

/** Names for the people behind these emails: { email in lower case: "Pam Smith" }. */
export async function namesOf(q: Knex | Knex.Transaction, emails: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(emails.filter((e): e is string => !!e).map((e) => e.toLowerCase()))];
  if (!wanted.length) return new Map();
  const rows: { email: string; full_name: string | null }[] = await q("app_user").whereRaw("lower(email) = any(?)", [wanted]).select("email", "full_name");
  return new Map(rows.map((r) => [r.email.toLowerCase(), r.full_name?.trim() || r.email]));
}
/** "typed by Pam Smith on 12/28/2026" */
export const typedWords = (t: TypedValue, me: string | null, names: Map<string, string>): string =>
  `typed by ${same(t.by, me) ? "you" : t.by ? (names.get(t.by.toLowerCase()) ?? t.by) : "someone"}${on(t.at)}`;

/** One sentence on the values a payment page is about to change, or null when none needs a reason. `car` is the stock number. */
export async function typedSentence(q: Knex | Knex.Transaction, items: (TypedValue & { car: string })[], me: string | null, what: string): Promise<string | null> {
  const ask = items.filter((i) => typedNeedsWhy(i, me));
  if (!ask.length) return null;
  const words = [...new Set(await namesOf(q, ask.map((i) => i.by)).then((names) => ask.map((i) => typedWords(i, me, names))))];
  const cars = [...new Set(ask.map((i) => i.car))];
  const which = cars.slice(0, 3).join(", ") + (cars.length > 3 ? ` and ${cars.length - 3} more` : "");
  return words.length === 1 ? `${what} on ${which} was ${words[0]}.` : `${what} on ${which} was typed by other people or before today.`;
}
