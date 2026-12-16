// QuickBooks Online (read-only): the app's keys and addresses.
//
// Stock Data uses the same Intuit developer app as Fleet Command ("Vehicle Buyers"), with its own connection: each app
// signs in to the company by itself and keeps its own tokens, so one never disturbs the other.
//   QBO_CLIENT_ID / QBO_CLIENT_SECRET   the Intuit app's keys (.env; the deploy writes them from GitHub secrets)
//   QBO_ENVIRONMENT                     sandbox | production; sandbox unless set (a test company until someone says)
//   QBO_REDIRECT_URI                    the callback address entered on the Intuit app; locally
//                                       http://localhost:<PORT>/api/quickbooks/callback
//   CLIENT_BASE_URL                     where the browser is sent back to after connecting (the Stock Data site)
export type QboEnvironment = "sandbox" | "production";

export const AUTH_URL = "https://appcenter.intuit.com/connect/oauth2";
export const TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
export const REVOKE_URL = "https://developer.api.intuit.com/v2/oauth2/tokens/revoke";
// QuickBooks has no read-only scope; Stock Data only ever reads (lib/quickbooks/client.ts has no write call).
export const SCOPE = "com.intuit.quickbooks.accounting";
export const MINOR_VERSION = "75";

export function qboEnvironment(): QboEnvironment {
  return String(process.env.QBO_ENVIRONMENT || "").toLowerCase() === "production" ? "production" : "sandbox";
}

export function apiBase(env: QboEnvironment): string {
  return env === "production" ? "https://quickbooks.api.intuit.com" : "https://sandbox-quickbooks.api.intuit.com";
}

export function redirectUri(): string {
  if (process.env.QBO_REDIRECT_URI) return process.env.QBO_REDIRECT_URI;
  return `http://localhost:${process.env.PORT || process.env.SERVER_PORT || 3002}/api/quickbooks/callback`;
}

export function clientBaseUrl(): string {
  return (process.env.CLIENT_BASE_URL || `http://localhost:${process.env.CLIENT_PORT || 8083}`).replace(/\/+$/, "");
}

export interface QboCredentials {
  clientId: string;
  clientSecret: string;
}

// null = not set up on this server (the Settings card says so; nothing else breaks).
export function getCredentials(): QboCredentials | null {
  const clientId = (process.env.QBO_CLIENT_ID || "").trim();
  const clientSecret = (process.env.QBO_CLIENT_SECRET || "").trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}
