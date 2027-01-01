import { createHash, randomBytes } from "node:crypto";
import type { Request } from "express";
import db from "./db";
import { clearAccessCache, ensureAccessTables } from "./access";
import { recordSignIn, requestIp } from "./activityLog";
import { getSetting } from "./appSettings";
import { hashPassword, passwordProblem } from "./auth";
import { emailReady, mayEmail, sendEmail } from "./email";
import { clientBaseUrl } from "./quickbooks/config";
import { oneAtATime } from "./signInLimit";

// "Forgot your password?" on the sign-in page (Settings > Access can turn it off). The person gets an email with a link
// that works once, for an hour. Only a hash of the link's code is kept. A link stops working when it is used, when the
// password is changed or reset any other way, when the person's email changes, or when they are turned off.
// Tech Support can also send a link from Settings > Users (sendLink below): a welcome for someone new (good for a week)
// or a password reset (an hour). Their password keeps working until they choose a new one. Those links work even when
// the sign-in page's own link is turned off.
// The sign-in page answers the same whether or not the email has a login, and does not wait for the work, so neither the words
// nor the time taken tell a stranger who has one.
export const LINK_MINUTES = 60;
export const WELCOME_DAYS = 7;
export type LinkKind = "forgot" | "welcome" | "reset"; // asked for on the sign-in page | the two sent by Tech Support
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
        ALTER TABLE password_reset ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'forgot';
        ALTER TABLE password_reset ADD COLUMN IF NOT EXISTS sent_at timestamptz;
        ALTER TABLE password_reset ADD COLUMN IF NOT EXISTS sent_by text;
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

const html = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const body = (paragraphs: string[]) => `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2937;line-height:1.5">${paragraphs.map((p) => `<p>${p}</p>`).join("")}</div>`;
const button = (link: string, label: string) => `<a href="${link}" style="display:inline-block;background:#1d4ed8;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none">${label}</a>`;
const plainLink = (link: string) => `If the button does not work, copy this address into your browser:<br><span style="word-break:break-all">${link}</span>`;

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
      .where({ kind: "forgot" })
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

export interface SendResult {
  id: string;
  name: string;
  sent: boolean;
  why?: string;
}

/** Settings > Users: emails one person a welcome or a password reset, and says whether it went. */
export async function sendLink(userId: string, kind: "welcome" | "reset", by: string | null): Promise<SendResult> {
  await ensurePasswordResetTable();
  const user = await db("app_user").where({ id: userId }).first("id", "email", "full_name", "active");
  if (!user) return { id: userId, name: "Someone", sent: false, why: "no longer in the list" };
  const name = (user.full_name || user.email) as string;
  const no = (why: string): SendResult => ({ id: userId, name, sent: false, why });
  if (!user.active) return no("turned off, so they cannot sign in");
  if (!emailReady()) return no("email is not set up on this site");
  if (!mayEmail(user.email)) return no("this is not the live site, and their address is not one it may email");
  const code = randomBytes(32).toString("base64url");
  // one at a time per person, so a double press sends one email
  const row = await oneAtATime(`send-link:${userId}`, async () => {
    const recent = await db("password_reset").where({ user_id: userId, kind }).whereRaw("created_at > now() - interval '1 minute'").first("id");
    if (recent) return null;
    const [r] = await db("password_reset")
      .insert({
        user_id: userId,
        email: user.email.toLowerCase(),
        code_hash: hash(code),
        kind,
        sent_by: by,
        expires_at: db.raw("now() + make_interval(mins => ?)", [kind === "welcome" ? WELCOME_DAYS * 24 * 60 : LINK_MINUTES]),
      })
      .returning("id");
    return r.id as string;
  });
  if (!row) return no("one was sent less than a minute ago");
  const site = clientBaseUrl();
  const link = `${site}/reset-password${kind === "welcome" ? "?welcome" : ""}#${code}`;
  const hello = user.full_name ? `Hello ${user.full_name},` : "Hello,";
  const ok =
    kind === "welcome"
      ? await sendEmail(
          user.email,
          "Your Stock Data access",
          body([
            html(hello),
            "You now have access to Stock Data. Choose your password to get started:",
            button(link, "Choose your password"),
            `After that, sign in at <a href="${site}">${site}</a> with this email address: <b>${html(user.email)}</b>`,
            `The link works once, for ${WELCOME_DAYS} days. If it has run out, use "Forgot your password?" on the sign-in page or ask Tech Support for a new one.`,
            plainLink(link),
          ]),
          `${hello}\n\nYou now have access to Stock Data. To get started, open this link and choose your password:\n\n${link}\n\nAfter that, sign in at ${site} with this email address: ${user.email}\n\nThe link works once, for ${WELCOME_DAYS} days. If it has run out, use "Forgot your password?" on the sign-in page or ask Tech Support for a new one.\n`,
        )
      : await sendEmail(
          user.email,
          "Choose a new Stock Data password",
          body([
            html(hello),
            "Tech Support sent you this link to choose a new password for Stock Data:",
            button(link, "Choose a new password"),
            "The link works once, for one hour. Until you use it, your current password stays the same.",
            plainLink(link),
          ]),
          `${hello}\n\nTech Support sent you this link to choose a new password for Stock Data:\n\n${link}\n\nThe link works once, for one hour. Until you use it, your current password stays the same.\n`,
        );
  if (!ok) {
    await db("password_reset").where({ id: row }).del(); // so it can be tried again at once
    return no("the email could not be sent");
  }
  await db("password_reset").where({ id: row }).update({ sent_at: db.fn.now() });
  await db("app_setting_change").insert({
    key: "access_user_email",
    old_value: null,
    new_value: JSON.stringify(`${kind === "welcome" ? "welcome email" : "password reset email"} sent to ${name} <${user.email}>`),
    changed_by: by,
  });
  return { id: userId, name, sent: true };
}

export interface LinkStatus {
  sent_at: string;
  sent_by: string | null;
  state: "used" | "waiting" | "ended"; // ended: ran out, or replaced by another way of setting the password
}
/** The last welcome and the last password reset Tech Support sent each person. */
export async function linkStatuses(): Promise<Map<string, { welcome?: LinkStatus; reset?: LinkStatus }>> {
  await ensurePasswordResetTable();
  const rows = await db("password_reset as r")
    .join("app_user as u", "u.id", "r.user_id")
    .whereNot("r.kind", "forgot")
    .whereNotNull("r.sent_at")
    .distinctOn("r.user_id", "r.kind")
    .orderBy(["r.user_id", "r.kind", { column: "r.created_at", order: "desc" }])
    .select(
      "r.user_id",
      "r.kind",
      "r.sent_at",
      "r.sent_by",
      db.raw(`case when r.used_at is not null then 'used'
        when r.expires_at <= now() or lower(u.email) <> r.email or u.password_changed_at >= r.created_at then 'ended' else 'waiting' end as state`),
    );
  const out = new Map<string, { welcome?: LinkStatus; reset?: LinkStatus }>();
  for (const r of rows) out.set(r.user_id, { ...out.get(r.user_id), [r.kind]: { sent_at: r.sent_at, sent_by: r.sent_by, state: r.state } });
  return out;
}

export class ResetRefused extends Error {}
const REASON: Record<LinkKind, string> = { forgot: "Forgot password", welcome: "Welcome email", reset: "Password reset email from Tech Support" };
const ENDED = "This link has expired or was already used. Ask for a new one.";

/** Sets the new password, ends every session the person had, and uses the link up. */
export async function useReset(req: Request, code: string, next: string): Promise<void> {
  await ensurePasswordResetTable();
  const on = await getSetting("forgotPassword");
  const { user, kind } = await db.transaction(async (trx) => {
    const row = await trx("password_reset").where({ code_hash: hash(code) }).whereNull("used_at").whereRaw("expires_at > now()").forUpdate().first();
    if (!row) throw new ResetRefused(ENDED);
    if (row.kind === "forgot" && !on) throw new ResetRefused("Password links are turned off. Ask Tech Support to reset your password.");
    const u = await trx("app_user").where({ id: row.user_id, active: true }).forUpdate().first();
    if (!u || u.email.toLowerCase() !== row.email || (u.password_changed_at && new Date(u.password_changed_at) >= new Date(row.created_at))) throw new ResetRefused(ENDED);
    const problem = passwordProblem(next, u.email); // before the link is used up: it can be tried again
    if (problem) throw new ResetRefused(problem);
    // the person's other links end by themselves: password_changed_at is now later than they are
    await trx("password_reset").where({ id: row.id }).update({ used_at: trx.fn.now() });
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
      reason: REASON[row.kind as LinkKind],
    });
    return { user: u, kind: row.kind as LinkKind };
  });
  clearAccessCache();
  await recordSignIn(req, { kind: "password_changed", userId: user.id, email: user.email, reason: `From an emailed link (${REASON[kind]})` });
}
