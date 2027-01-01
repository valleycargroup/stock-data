// The look of every Stock Data email: a blue bar with the name, a white card, one button, small print below.
// Tables and inline styles on purpose: Outlook ignores most other CSS.
const BLUE = "#004BAD";
const FONT = "font-family:'Segoe UI',Arial,Helvetica,sans-serif";

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface EmailContent {
  preview: string; // the line an inbox shows after the subject
  title: string;
  greeting: string;
  intro: string;
  button: string;
  link: string;
  facts?: [label: string, value: string, href?: string][]; // a small box, e.g. where to sign in
  notes: string[];
}

/** All of the content is plain text: it is escaped here. */
export function emailHtml(c: EmailContent): string {
  const e = escapeHtml;
  const facts = c.facts?.length
    ? `<tr><td style="padding:0 32px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F4F7FB" style="background:#F4F7FB;border:1px solid #DCE5F0;border-radius:6px">${c.facts
        .map(
          ([label, value, href], i) =>
            `<tr><td style="${FONT};padding:${i ? "0" : "14px"} 18px 14px"><div style="font-size:12px;line-height:18px;color:#5B6777">${e(label)}</div><div style="font-size:15px;line-height:22px;color:#1B2430;font-weight:600;word-break:break-all">${
              // an address nobody asked to be a link: kept plain, or mail apps turn it blue
              href ? `<a href="${e(href)}" style="color:${BLUE};text-decoration:none">${e(value)}</a>` : `<span style="color:#1B2430;text-decoration:none">${e(value)}</span>`
            }</div></td></tr>`,
        )
        .join("")}</table></td></tr>`
    : "";
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${e(c.title)}</title></head>
<body style="margin:0;padding:0;background:#EEF2F7"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${e(c.preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#EEF2F7" style="background:#EEF2F7"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="width:100%;max-width:560px;background:#FFFFFF;border:1px solid #DCE5F0;border-radius:8px;overflow:hidden">
<tr><td bgcolor="${BLUE}" style="background:${BLUE};${FONT};padding:20px 32px;font-size:20px;line-height:26px;font-weight:700;color:#FFFFFF">Stock Data</td></tr>
<tr><td style="${FONT};padding:32px 32px 8px;font-size:24px;line-height:31px;font-weight:700;color:#1B2430">${e(c.title)}</td></tr>
<tr><td style="${FONT};padding:8px 32px 24px;font-size:16px;line-height:25px;color:#3A4655">${e(c.greeting)}<br><br>${e(c.intro)}</td></tr>
<tr><td style="padding:0 32px 28px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${BLUE}" style="background:${BLUE};border-radius:6px"><a href="${e(c.link)}" style="display:inline-block;${FONT};padding:13px 28px;font-size:16px;line-height:20px;font-weight:600;color:#FFFFFF;text-decoration:none">${e(c.button)}</a></td></tr></table></td></tr>
${facts}<tr><td style="${FONT};padding:0 32px 28px;font-size:14px;line-height:22px;color:#5B6777">${c.notes.map(e).join("<br><br>")}</td></tr>
<tr><td style="${FONT};padding:18px 32px 22px;border-top:1px solid #E3E9F1;font-size:12px;line-height:19px;color:#5B6777">Button not working? Copy this address into your browser:<br><a href="${e(c.link)}" style="color:${BLUE};word-break:break-all">${e(c.link)}</a></td></tr>
</table>
<div style="${FONT};padding:18px 12px 0;font-size:12px;line-height:19px;color:#5B6777">This is an automatic email from Stock Data. Replies to it are not read.</div>
</td></tr></table></body></html>`;
}

/** The same email for anyone whose mail app shows plain text. */
export function emailText(c: EmailContent): string {
  return [c.greeting, c.intro, `${c.button}:\n${c.link}`, ...(c.facts?.length ? [c.facts.map(([l, v]) => `${l}: ${v}`).join("\n")] : []), ...c.notes, "This is an automatic email from Stock Data. Replies to it are not read."].join("\n\n") + "\n";
}
