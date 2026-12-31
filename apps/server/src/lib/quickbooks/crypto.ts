// QuickBooks tokens are stored encrypted (AES-256-GCM), so a copy of the database alone can't reach the company's
// books. The key is QBO_TOKEN_KEY if set, otherwise derived from the app's client secret (not in the database). If the
// secret changes, stored tokens can no longer be read: QuickBooks then shows as needing to be connected again.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

function key(secret: string): Buffer {
  return createHash("sha256").update("stock-data/quickbooks-tokens:" + (process.env.QBO_TOKEN_KEY || secret)).digest();
}

export function encrypt(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(secret), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(":");
}

export function decrypt(stored: string, secret: string): string {
  const [v, iv, tag, body] = String(stored).split(":");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("Unreadable QuickBooks token");
  const d = createDecipheriv("aes-256-gcm", key(secret), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
}
