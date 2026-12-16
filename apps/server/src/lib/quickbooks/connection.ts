// The QuickBooks connection: OAuth (connect, refresh, disconnect) and the stored tokens.
// Intuit's access tokens last an hour; the refresh token is replaced on refresh, so the newest one is always saved. A
// refresh is done under a row lock so two requests never refresh at once (the loser would hold a retired token).
import { randomBytes } from "crypto";
import db from "../db";
import { AUTH_URL, REVOKE_URL, SCOPE, TOKEN_URL, getCredentials, qboEnvironment, redirectUri, type QboCredentials, type QboEnvironment } from "./config";
import { decrypt, encrypt } from "./crypto";
import { ensureQuickBooksTables } from "./schema";

export type FetchFn = typeof fetch;
let fetchImpl: FetchFn = (...a) => fetch(...a);
export function setFetchForTests(f: FetchFn) {
  fetchImpl = f;
}
export const qboFetch: FetchFn = (...a) => fetchImpl(...a);

export interface ConnectionRow {
  realm_id: string;
  company_name: string | null;
  environment: QboEnvironment;
  access_token_enc: string;
  refresh_token_enc: string;
  access_expires_at: Date;
  refresh_expires_at: Date | null;
  connected_by: string | null;
  connected_at: Date;
  last_refresh_at: Date | null;
  last_error: string | null;
}

export class QuickBooksNotReady extends Error {}

export async function getConnection(): Promise<ConnectionRow | null> {
  await ensureQuickBooksTables();
  return (await db.raw("SELECT * FROM qb_connection WHERE id = 1")).rows[0] || null;
}

export async function startConnect(userName: string): Promise<string> {
  const creds = getCredentials();
  if (!creds) throw new QuickBooksNotReady("The QuickBooks app keys are not set on this server.");
  await ensureQuickBooksTables();
  const state = randomBytes(24).toString("hex");
  await db.raw(`DELETE FROM qb_oauth_state WHERE created_at < NOW() - INTERVAL '1 hour'`);
  await db.raw("INSERT INTO qb_oauth_state (state, user_name) VALUES (?, ?)", [state, userName]);
  const q = new URLSearchParams({ client_id: creds.clientId, response_type: "code", scope: SCOPE, redirect_uri: redirectUri(), state });
  return `${AUTH_URL}?${q.toString()}`;
}

interface TokenAnswer {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  x_refresh_token_expires_in?: number;
}

async function tokenRequest(creds: QboCredentials, form: Record<string, string>): Promise<TokenAnswer> {
  const r = await qboFetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams(form).toString(),
  });
  const body = (await r.json().catch(() => ({}))) as Partial<TokenAnswer> & { error?: string };
  if (!r.ok || !body.access_token || !body.refresh_token) {
    throw new Error(`QuickBooks sign-in failed (${r.status}${body.error ? ": " + body.error : ""})`);
  }
  return body as TokenAnswer;
}

const inSeconds = (s: number | undefined) => (s ? new Date(Date.now() + s * 1000) : null);

// Intuit sends the browser back with ?code&state&realmId. Returns who started it, for the log.
export async function finishConnect(params: { code?: string; state?: string; realmId?: string; error?: string }): Promise<{ realmId: string; by: string }> {
  if (params.error) throw new Error(params.error === "access_denied" ? "Connecting was cancelled in QuickBooks." : "QuickBooks refused: " + params.error);
  if (!params.code || !params.state || !params.realmId) throw new Error("QuickBooks sent back an incomplete answer.");
  await ensureQuickBooksTables();
  const st = (
    await db.raw(`DELETE FROM qb_oauth_state WHERE state = ? AND created_at > NOW() - INTERVAL '1 hour' RETURNING user_name`, [params.state])
  ).rows[0];
  if (!st) throw new Error("This QuickBooks sign-in link has expired. Press Connect again.");
  const creds = getCredentials();
  if (!creds) throw new QuickBooksNotReady("The QuickBooks app keys are not set on this server.");
  const t = await tokenRequest(creds, { grant_type: "authorization_code", code: params.code, redirect_uri: redirectUri() });
  await db.raw(
    `INSERT INTO qb_connection (id, realm_id, environment, access_token_enc, refresh_token_enc, access_expires_at,
       refresh_expires_at, connected_by, connected_at, last_refresh_at, last_error)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW(), NULL)
     ON CONFLICT (id) DO UPDATE SET realm_id = EXCLUDED.realm_id, environment = EXCLUDED.environment,
       access_token_enc = EXCLUDED.access_token_enc, refresh_token_enc = EXCLUDED.refresh_token_enc,
       access_expires_at = EXCLUDED.access_expires_at, refresh_expires_at = EXCLUDED.refresh_expires_at,
       connected_by = EXCLUDED.connected_by, connected_at = NOW(), last_refresh_at = NOW(), last_error = NULL,
       company_name = CASE WHEN qb_connection.realm_id = EXCLUDED.realm_id THEN qb_connection.company_name ELSE NULL END`,
    [
      params.realmId,
      qboEnvironment(),
      encrypt(t.access_token, creds.clientSecret),
      encrypt(t.refresh_token, creds.clientSecret),
      inSeconds(t.expires_in),
      inSeconds(t.x_refresh_token_expires_in),
      st.user_name,
    ],
  );
  return { realmId: params.realmId, by: st.user_name };
}

const FIVE_MIN = 5 * 60 * 1000;

// A live access token, refreshed first if it has under 5 minutes left (or force).
export async function accessToken(force = false): Promise<{ token: string; realmId: string; environment: QboEnvironment }> {
  const creds = getCredentials();
  if (!creds) throw new QuickBooksNotReady("The QuickBooks app keys are not set on this server.");
  const conn = await getConnection();
  if (!conn) throw new QuickBooksNotReady("QuickBooks is not connected.");
  if (!force && new Date(conn.access_expires_at).getTime() - Date.now() > FIVE_MIN) {
    try {
      return { token: decrypt(conn.access_token_enc, creds.clientSecret), realmId: conn.realm_id, environment: conn.environment };
    } catch {
      /* unreadable (secret changed): a refresh below, which also fails cleanly */
    }
  }
  let failure = "";
  const result = await db.transaction(async (trx) => {
    const row: ConnectionRow | undefined = (await trx.raw("SELECT * FROM qb_connection WHERE id = 1 FOR UPDATE")).rows[0];
    if (!row) throw new QuickBooksNotReady("QuickBooks is not connected.");
    // someone else refreshed while this waited for the lock
    if (!force && new Date(row.access_expires_at).getTime() - Date.now() > FIVE_MIN && row.access_token_enc !== conn.access_token_enc) {
      return { token: decrypt(row.access_token_enc, creds.clientSecret), realmId: row.realm_id, environment: row.environment };
    }
    let refresh: string;
    try {
      refresh = decrypt(row.refresh_token_enc, creds.clientSecret);
    } catch {
      failure = "stored token unreadable";
      return null;
    }
    try {
      const t = await tokenRequest(creds, { grant_type: "refresh_token", refresh_token: refresh });
      await trx.raw(
        `UPDATE qb_connection SET access_token_enc = ?, refresh_token_enc = ?, access_expires_at = ?, refresh_expires_at = ?,
           last_refresh_at = NOW(), last_error = NULL WHERE id = 1`,
        [encrypt(t.access_token, creds.clientSecret), encrypt(t.refresh_token, creds.clientSecret), inSeconds(t.expires_in), inSeconds(t.x_refresh_token_expires_in)],
      );
      return { token: t.access_token, realmId: row.realm_id, environment: row.environment };
    } catch (e) {
      failure = e instanceof Error ? e.message : "refresh failed";
      return null;
    }
  });
  if (result) return result;
  await db.raw("UPDATE qb_connection SET last_error = ? WHERE id = 1", ["Refresh failed: " + failure]);
  throw new QuickBooksNotReady("QuickBooks needs to be connected again (" + failure + ").");
}

export async function setCompanyName(name: string) {
  await db.raw("UPDATE qb_connection SET company_name = ? WHERE id = 1", [name]);
}

// Disconnect: tell Intuit to retire the token (best effort) and forget it here. The payments read so far and the
// account choices are kept, so reconnecting the same company carries on where it was.
export async function disconnect(): Promise<void> {
  const conn = await getConnection();
  const creds = getCredentials();
  if (conn && creds) {
    try {
      await qboFetch(REVOKE_URL, {
        method: "POST",
        headers: {
          Authorization: "Basic " + Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString("base64"),
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ token: decrypt(conn.refresh_token_enc, creds.clientSecret) }),
      });
    } catch {
      /* forgetting it here is what matters */
    }
  }
  await db.raw("DELETE FROM qb_connection WHERE id = 1");
}
