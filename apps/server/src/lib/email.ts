import { isLiveSite } from "./site";

// Email through SendGrid (the service the CRM and the Auction use). The forgotten-password link, and the welcome and password emails sent from Settings > Users.
//   SENDGRID_API_KEY, SENDGRID_FROM_EMAIL   both needed; without them nothing is sent and the sign-in page has no link
//   SENDGRID_FROM_NAME                      "Stock Data" unless set
//   EMAIL_ONLY_TO                           anywhere but the live site, mail goes only to these addresses (comma separated)
const config = () => {
  const key = (process.env.SENDGRID_API_KEY || "").trim();
  const from = (process.env.SENDGRID_FROM_EMAIL || "").trim();
  return key && from ? { key, from, name: (process.env.SENDGRID_FROM_NAME || "").trim() || "Stock Data" } : null;
};

export const emailReady = () => !!config();

/** Anywhere but the live site, only the addresses in EMAIL_ONLY_TO are emailed. */
export function mayEmail(to: string): boolean {
  if (isLiveSite()) return true;
  return (process.env.EMAIL_ONLY_TO || "")
    .toLowerCase()
    .split(",")
    .map((x) => x.trim())
    .includes(to.trim().toLowerCase());
}

export async function sendEmail(to: string, subject: string, html: string, text: string): Promise<boolean> {
  const c = config();
  if (!c) return false;
  if (!mayEmail(to)) {
    console.info(`[email] not sent (not the live site, and the address is not in EMAIL_ONLY_TO): "${subject}"`);
    return false;
  }
  try {
    const r = await fetch("https://api.sendgrid.com/v3/mail/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${c.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from: { email: c.from, name: c.name },
        subject,
        content: [{ type: "text/plain", value: text }, { type: "text/html", value: html }],
        // links go out as written: a tracked link would pass the reset code through SendGrid's address
        tracking_settings: { click_tracking: { enable: false, enable_text: false }, open_tracking: { enable: false } },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) console.error(`[email] SendGrid answered ${r.status} for "${subject}"`);
    return r.ok;
  } catch (e) {
    console.error(`[email] could not send "${subject}":`, e instanceof Error ? e.message : e);
    return false;
  }
}
