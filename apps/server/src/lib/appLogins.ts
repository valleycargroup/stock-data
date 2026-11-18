import type { Knex } from "knex";
import db from "./db";

// The Auction's and Fleet Command's staff logins, for the People directory (lib/people.ts), kept the way crm_user keeps
// the CRM's: every login each app lists on a pull (GET /api/integrations/stock-data/users there), by that app's own
// user id, with its name, email, role and whether it is turned off / deleted. A login no longer listed is kept with
// gone_at, so a person's link still says who it was.
export type LoginSystem = "auction" | "fleet_command";

export interface AppLogin {
  userId: string;
  name: string | null;
  email: string | null;
  role?: string | null;
  deleted: boolean;
}

let ensured = false;
export async function ensureAppLoginTable(q: Knex | Knex.Transaction = db): Promise<void> {
  if (ensured) return;
  await q.raw(`
    CREATE TABLE IF NOT EXISTS app_login (
      system text NOT NULL CHECK (system IN ('auction', 'fleet_command')),
      external_id text NOT NULL,
      name text,
      email text,
      role text,
      deleted boolean NOT NULL DEFAULT false,
      gone_at timestamptz,
      pulled_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (system, external_id)
    );
  `);
  ensured = true;
}

// Fetch an app's logins. An app from before this list (404) sends none: returns null and nothing is changed.
export async function fetchAppLogins(baseUrl: string, apiKey: string): Promise<AppLogin[] | null> {
  const response = await fetch(`${baseUrl}/api/integrations/stock-data/users`, {
    headers: { "x-stock-data-api-key": apiKey },
    signal: AbortSignal.timeout(60000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`answered ${response.status} for its users`);
  const body = (await response.json()) as { users?: AppLogin[] };
  return Array.isArray(body.users) ? body.users : null;
}

export async function saveAppLogins(q: Knex | Knex.Transaction, system: LoginSystem, logins: AppLogin[]): Promise<number> {
  await ensureAppLoginTable(q);
  const rows = logins
    .filter((l) => l.userId)
    .map((l) => ({ system, external_id: String(l.userId), name: l.name ?? null, email: l.email ?? null, role: l.role ?? null, deleted: !!l.deleted, gone_at: null, pulled_at: q.fn.now() }));
  for (let i = 0; i < rows.length; i += 200) {
    await q("app_login").insert(rows.slice(i, i + 200)).onConflict(["system", "external_id"]).merge(["name", "email", "role", "deleted", "gone_at", "pulled_at"]);
  }
  await q("app_login")
    .where({ system })
    .whereNotIn("external_id", rows.map((r) => r.external_id))
    .whereNull("gone_at")
    .update({ gone_at: q.fn.now() });
  return rows.length;
}
