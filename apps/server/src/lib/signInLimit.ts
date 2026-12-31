import type { Request } from "express";
import db from "./db";
import { ensureActivityTables, requestIp } from "./activityLog";

// A limit on wrong passwords (2026-12-31). Counted from the failed sign-ins Activity already keeps, so a restart does
// not clear it. Within 15 minutes:
//   5 for one email from one address     the ordinary case: someone guessing, or a person who forgot
//   20 for one email from anywhere       guessing one person's password from many addresses
//   40 from one address, any emails      trying many people from one place (an office shares one address)
// Over a limit, the password is not even checked, and an email nobody has is treated the same, so the answer never
// tells a stranger which emails exist. Attempts made while blocked are recorded but do not lengthen the wait.
// Signing in clears the first count; a password reset or change (Settings > Users) clears both counts for that person.
export const WINDOW_MINUTES = 15;
export const LIMITS = { emailAndAddress: 5, email: 20, address: 40 };
export const BLOCKED_REASON = "Too many wrong passwords (not checked)";
const COUNTED = ["Wrong password", "No one has this email"];

/** Whole minutes until this sign-in may be tried again, or 0 when it may go ahead. */
export async function minutesBlocked(req: Request, email: string): Promise<number> {
  await ensureActivityTables();
  const typed = email.trim().toLowerCase().slice(0, 200);
  const ip = requestIp(req);
  // For each limit: the oldest failure that still keeps the count at the limit. It is blocked until that one is 15
  // minutes old.
  const { rows } = await db.raw(
    `WITH failed AS (
       SELECT e.occurred_at, e.email, e.ip_address
       FROM sign_in_event e
       WHERE e.kind = 'failed' AND e.reason = ANY(:counted)
         AND e.occurred_at > now() - make_interval(mins => :window)
         AND (e.email = :email OR e.ip_address = :ip)
     ),
     mine AS (
       SELECT * FROM failed
       WHERE email = :email
         AND occurred_at > COALESCE((SELECT max(password_changed_at) FROM app_user WHERE lower(email) = :email), '-infinity')
     ),
     at_limit AS (
       (SELECT occurred_at FROM mine
         WHERE ip_address IS NOT DISTINCT FROM :ip
           AND occurred_at > COALESCE((SELECT max(s.occurred_at) FROM sign_in_event s
                                        WHERE s.kind = 'signed_in' AND s.email = :email AND s.ip_address IS NOT DISTINCT FROM :ip), '-infinity')
         ORDER BY occurred_at DESC OFFSET :perBoth LIMIT 1)
       UNION ALL
       (SELECT occurred_at FROM mine ORDER BY occurred_at DESC OFFSET :perEmail LIMIT 1)
       UNION ALL
       (SELECT occurred_at FROM failed WHERE ip_address = :ip ORDER BY occurred_at DESC OFFSET :perAddress LIMIT 1)
     )
     SELECT CEIL(EXTRACT(EPOCH FROM max(occurred_at) + make_interval(mins => :window) - now()) / 60)::int AS minutes FROM at_limit`,
    {
      counted: COUNTED,
      window: WINDOW_MINUTES,
      email: typed,
      ip,
      perBoth: LIMITS.emailAndAddress - 1,
      perEmail: LIMITS.email - 1,
      perAddress: LIMITS.address - 1,
    },
  );
  return Math.max(0, Number(rows[0]?.minutes ?? 0));
}

// One sign-in at a time per email, so a burst sent at the same moment cannot all pass before the first is counted.
const queues = new Map<string, Promise<unknown>>();
export async function oneAtATime<T>(email: string, work: () => Promise<T>): Promise<T> {
  const key = email.trim().toLowerCase();
  const run = (queues.get(key) ?? Promise.resolve()).then(work, work);
  const settled = run.catch(() => undefined);
  queues.set(key, settled);
  try {
    return await run;
  } finally {
    if (queues.get(key) === settled) queues.delete(key);
  }
}
