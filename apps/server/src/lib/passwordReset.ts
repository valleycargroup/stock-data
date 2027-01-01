import { createHash, randomBytes } from "node:crypto";
import type { Request } from "express";
import db from "./db";
import { clearAccessCache, ensureAccessTables } from "./access";
import { recordSignIn, requestIp } from "./activityLog";
import { getSetting } from "./appSettings";
import { hashPassword, passwordProblem } from "./auth";
import { emailReady, sendEmail } from "./email";
import { clientBaseUrl } from "./quickbooks/config";
import { oneAtATime } from "./signInLimit";

// "Forgot your password?" on the sign-in page (Settings > Access can turn it off). The person gets an email with a link
// that works once, for an hour. Only a hash of the link's code is kept. A link stops working when it is used, when the
// password is changed or reset any other way, when the person's email changes, or when they are turned off.
// The page answers the same whether or not the email has a login, and does not wait for the work, so neither the words
// nor the time taken tell a stranger who has one.
export const LINK_MINUTES = 60;
export const LIMITS = { perPerson: 3, perAddress: 10 }; // links an hour

let ready: Promise<void> | null = null;
export function ensurePasswordResetTable(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await ensureAccessTables();
      await db.raw(`
        CREATE TABLE IF NOT EXISTS password_reset (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
          email text NOT NULL,
          code_hash text NOT NULL UNIQUE,
          ip_address text,
          created_at timestamptz NOT NULL DEFAULT now(),
          expires_at timestamptz NOT NULL,
          used_at timestamptz
        );
        CREATE INDEX IF NOT EXISTS password_reset_user_idx ON password_reset (user_id, created_at DESC);
      `);
    })().catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

const hash = (code: string) => createHash("sha256").update(code).digest("hex");

export const forgotPasswordOn = async () => emailReady() && !!(await getSetting("forgotPassword"));

/** Makes a link for this email if it has a login that is on, and emails it. Answers the link's code only to tests. */
export async function requestReset(req: Request, typed: string): Promise<string | null> {
  const email = typed.trim().toLowerCase();
  const ip = requestIp(req);
  if (!(await forgotPasswordOn())) return null;
  await ensurePasswordResetTable();
  // one at a time, so a burst cannot all pass the count before the first is kept
  const made = await oneAtATime("password-reset", async () => {
    const user = await db("app_user").whereRaw("lower(email) = ?", [email]).where({ active: true }).first("id", "email", "full_name");
    if (!user) return null;
    const recent = await db("password_reset")
      .whereRaw("created_at > now() - interval '1 hour'")
      .first(db.raw("count(*) filter (where user_id = ?)::int as person", [user.id]), db.raw("count(*) filter (where ip_address = ?)::int as address", [ip ?? ""]));
    if (recent.person >= LIMITS.perPerson || recent.address >= LIMITS.perAddress) return null;
    const code = randomBytes(32).toString("base64url");
    await db("password_reset").insert({
      user_id: user.id,
      email: user.email.toLowerCase(),
      code_hash: hash(code),
      ip_address: ip,
      expires_at: db.raw("now() + make_interval(mins => ?)", [LINK_MINUTES]),
    });
    return { code, to: user.email as string };
  });
  if (!made) return null;
  // after the #, so the code is never sent to a server when the page opens (and stays out of its logs)
  const link = `${clientBaseUrl()}/reset-password#${made.code}`;
  await sendEmail(
    made.to,
    "Reset your Stock Data password",
    `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2937;line-height:1.5"><p>Hello,</p><p>Someone asked to reset the password for your Stock Data sign-in. To choose a new one:</p><p><a href="${link}" style="display:inline-block;background:#1d4ed8;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none">Choose a new password</a></p><p>The link works once, for one hour. If the button does not work, copy this address into your browser:<br><span style="word-break:break-all">${link}</span></p><p>If you did not ask for this, ignore this email. Your password stays the same.</p></div>`,
    `Hello,\n\nSomeone asked to reset the password for your Stock Data sign-in. To choose a new one, open this link:\n\n${link}\n\nThe link works once, for one hour. If you did not ask for this, ignore this email. Your password stays the same.\n`,
  );
  return made.code;
}

export class ResetRefused extends Error {}
const ENDED = "This link has expired or was already used. Ask for a new one.";

/** Sets the new password, ends every session the person had, and uses the link up. */
export async function useReset(req: Request, code: string, next: string): Promise<void> {
  if (!(await getSetting("forgotPassword"))) throw new ResetRefused("Password links are turned off. Ask Tech Support to reset your password.");
  await ensurePasswordResetTable();
  const user = await db.transaction(async (trx) => {
    const row = await trx("password_reset").where({ code_hash: hash(code) }).whereNull("used_at").whereRaw("expires_at > now()").forUpdate().first();
    if (!row) throw new ResetRefused(ENDED);
    const u = await trx("app_user").where({ id: row.user_id, active: true }).forUpdate().first();
    if (!u || u.email.toLowerCase() !== row.email || (u.password_changed_at && new Date(u.password_changed_at) >= new Date(row.created_at))) throw new ResetRefused(ENDED);
    const problem = passwordProblem(next, u.email); // before the link is used up: it can be tried again
    if (problem) throw new ResetRefused(problem);
    await trx("password_reset").where({ user_id: u.id }).whereNull("used_at").update({ used_at: trx.fn.now() });
    await trx("app_user").where({ id: u.id }).update({
      password_hash: await hashPassword(next),
      must_change_password: false,
      password_changed_at: trx.fn.now(),
      token_version: trx.raw("token_version + 1"),
    });
    await trx("app_setting_change").insert({
      key: "access_user_own_password",
      old_value: JSON.stringify(`${u.full_name || u.email}`),
      new_value: JSON.stringify("chose a new password from an emailed link"),
      changed_by: u.email,
      reason: "Forgot password",
    });
    return u;
  });
  clearAccessCache();
  await recordSignIn(req, { kind: "password_changed", userId: user.id, email: user.email, reason: "From a forgot password link" });
}
