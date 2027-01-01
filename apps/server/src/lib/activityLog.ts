import type { NextFunction, Request, Response } from "express";
import type { Knex } from "knex";
import geoip from "geoip-lite";
import db from "./db";

// Activity (VB-811, Darren 2026-11-18: "who is logged in etc like the CRM and Auction have, as well as a detailed
// change log"). Modelled on the CRM's and the Auction's Activity Log (user_activity_events + login events), plus a
// change log of everything people do in Stock Data. Three tables:
//
//   user_activity_event  a person was using Stock Data around then (one row per person per 15 minutes at most:
//                        the throttle the CRM and Auction use), with IP address, browser and rough location.
//   sign_in_event        every sign-in, failed sign-in, sign-out and password change (never a password).
//   change_event         every change a person made: one row per request that changed something (a save, an
//                        upload, a Pull now, a setting), with the tab, the record and, where the route knows it,
//                        each field's value before and after. Written by changeLogMiddleware for every write route,
//                        so a new route is logged without anyone remembering to add it; routes add the field
//                        detail with noteChange(). Kept for good: it is the audit trail.
//
// Changes the feeds make to cars on their own (a scheduled pull) are already in vehicle_change; the Change log
// page shows those beside these when asked (routes/activity.route.ts).

export const ACTIVITY_THROTTLE_MS = 15 * 60 * 1000;
// "On now": used Stock Data in the last 5 minutes and has not signed out since
export const ON_NOW_MS = 5 * 60 * 1000;
// sign-ins and site activity are troubleshooting trails, kept two years (like the CRM's default); changes are kept
const ACTIVITY_RETENTION_DAYS = 730;

let ensured: Promise<void> | null = null;
export function ensureActivityTables(): Promise<void> {
  if (!ensured) {
    ensured = db
      .raw(
        `
      ALTER TABLE app_user ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
      ALTER TABLE app_user ADD COLUMN IF NOT EXISTS last_page text;
      CREATE TABLE IF NOT EXISTS user_activity_event (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
        occurred_at timestamptz NOT NULL DEFAULT now(),
        ip_address text,
        user_agent text,
        city text,
        region text,
        country text,
        page text
      );
      CREATE INDEX IF NOT EXISTS user_activity_event_user_idx ON user_activity_event (user_id, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS user_activity_event_occurred_idx ON user_activity_event (occurred_at DESC);
      CREATE TABLE IF NOT EXISTS sign_in_event (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid REFERENCES app_user(id) ON DELETE SET NULL,
        email text,
        kind text NOT NULL,
        reason text,
        occurred_at timestamptz NOT NULL DEFAULT now(),
        ip_address text,
        user_agent text,
        city text,
        region text,
        country text
      );
      CREATE INDEX IF NOT EXISTS sign_in_event_occurred_idx ON sign_in_event (occurred_at DESC);
      CREATE INDEX IF NOT EXISTS sign_in_event_email_idx ON sign_in_event (email, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS sign_in_event_user_idx ON sign_in_event (user_id, occurred_at DESC);
      CREATE TABLE IF NOT EXISTS change_event (
        id bigserial PRIMARY KEY,
        occurred_at timestamptz NOT NULL DEFAULT now(),
        user_id uuid,
        user_name text,
        user_email text,
        area text NOT NULL,
        action text NOT NULL,
        method text NOT NULL,
        path text NOT NULL,
        record_type text,
        record_id text,
        record_label text,
        summary text,
        reason text,
        changes jsonb NOT NULL DEFAULT '[]'::jsonb,
        detail jsonb NOT NULL DEFAULT '{}'::jsonb,
        ip_address text
      );
      CREATE INDEX IF NOT EXISTS change_event_occurred_idx ON change_event (occurred_at DESC);
      CREATE INDEX IF NOT EXISTS change_event_user_idx ON change_event (user_id, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS change_event_record_idx ON change_event (record_type, record_id);
    `,
      )
      .then(() => undefined)
      .catch((e) => {
        ensured = null;
        throw e;
      });
  }
  return ensured;
}

// The caller's own address. CloudFront adds it to X-Forwarded-For, then the load balancer adds CloudFront's, so through
// the website it is the last but one; anything before that is whatever the caller sent, and is not trusted.
export function requestIp(req: Request): string | null {
  const chain = String(req.headers["x-forwarded-for"] || "").split(",").map((x) => x.trim()).filter(Boolean);
  const fwd = chain[chain.length - 2] ?? chain[0];
  const ip = fwd || req.socket?.remoteAddress || null;
  return ip ? ip.replace(/^::ffff:/, "") : null;
}

// geoip-lite is an offline lookup (the package the CRM and Auction use): no API calls. Private and local addresses
// have no location, which is expected.
export function geo(ip: string | null): { city: string | null; region: string | null; country: string | null } {
  const g = ip ? geoip.lookup(ip) : null;
  return { city: g?.city || null, region: g?.region || null, country: g?.country || null };
}

// ------------------------------------------------------------------------------------------- site activity

const lastRecorded = new Map<string, number>();
const lastSeenWritten = new Map<string, number>();
const lastPageWritten = new Map<string, string>();
const pendingPage = new Map<string, string>();
// a move to another page is written this long after it (the burst of calls as a page opens is one write, and quick
// clicks through several tabs write only the last one)
const PAGE_WRITE_DELAY_MS = 2_000;

function writePageSoon(userId: string, page: string): void {
  const waiting = pendingPage.has(userId);
  pendingPage.set(userId, page);
  if (waiting) return;
  setTimeout(() => {
    const p = pendingPage.get(userId);
    pendingPage.delete(userId);
    if (!p || p === lastPageWritten.get(userId)) return;
    lastPageWritten.set(userId, p);
    lastSeenWritten.set(userId, Date.now());
    ensureActivityTables()
      .then(() => db("app_user").where({ id: userId }).update({ last_seen_at: db.fn.now(), last_page: p }))
      .catch((e) => console.error(`[activity] could not record the page for ${userId}`, e));
  }, PAGE_WRITE_DELAY_MS).unref?.();
}

// Called by requireAuth on every signed-in request. Never awaited and never throws: logging must not slow or break
// the request. last_seen_at (for "On now") is written at most once a minute per person, and last_page (On now's
// "On page") with it; a move to another page is written on its own two seconds later (one small update, no visit
// row); an activity row (the visit list) at most once per 15 minutes.
export function recordUserActivity(req: Request, userId: string): void {
  const now = Date.now();
  const page = String(req.headers["x-stock-data-page"] || "").slice(0, 200) || null;
  const seen = lastSeenWritten.get(userId);
  const writeSeen = seen === undefined || now - seen >= 60_000;
  const last = lastRecorded.get(userId);
  const writeEvent = last === undefined || now - last >= ACTIVITY_THROTTLE_MS;
  if (!writeSeen && page && (pendingPage.has(userId) || page !== lastPageWritten.get(userId))) writePageSoon(userId, page);
  if (!writeSeen && !writeEvent) return;
  if (writeSeen) {
    lastSeenWritten.set(userId, now);
    if (page) lastPageWritten.set(userId, page);
    pendingPage.delete(userId); // this write has the newest page
  }
  if (writeEvent) lastRecorded.set(userId, now);
  const ip = requestIp(req);
  const ua = String(req.headers["user-agent"] || "").slice(0, 500) || null;
  (async () => {
    await ensureActivityTables();
    if (writeSeen) {
      await db("app_user")
        .where({ id: userId })
        .update(page ? { last_seen_at: db.fn.now(), last_page: page } : { last_seen_at: db.fn.now() });
    }
    if (writeEvent) await db("user_activity_event").insert({ user_id: userId, ip_address: ip, user_agent: ua, page, ...geo(ip) });
  })().catch((e) => console.error(`[activity] could not record activity for ${userId}`, e));
}

// A sign-out or a password change starts the throttle again, so the next request is recorded at once.
export function resetActivityThrottle(userId: string): void {
  lastRecorded.delete(userId);
  lastSeenWritten.delete(userId);
  lastPageWritten.delete(userId);
  pendingPage.delete(userId);
}

// ------------------------------------------------------------------------------------------- sign-ins

export type SignInKind = "signed_in" | "failed" | "signed_out" | "password_changed" | "dev_sign_in";

export async function recordSignIn(
  req: Request,
  e: { kind: SignInKind; userId?: string | null; email?: string | null; reason?: string | null },
): Promise<void> {
  try {
    await ensureActivityTables();
    const ip = requestIp(req);
    await db("sign_in_event").insert({
      user_id: e.userId ?? null,
      email: e.email ? e.email.trim().toLowerCase().slice(0, 200) : null,
      kind: e.kind,
      reason: e.reason ?? null,
      ip_address: ip,
      user_agent: String(req.headers["user-agent"] || "").slice(0, 500) || null,
      ...geo(ip),
    });
    if (e.userId) resetActivityThrottle(e.userId);
  } catch (err) {
    console.error("[activity] could not record a sign-in event", err);
  }
}

// ------------------------------------------------------------------------------------------- change log

export interface FieldChange {
  field: string;
  label: string;
  from: string | null;
  to: string | null;
}

export interface NotedChange {
  recordType: string;
  recordId?: string | null;
  recordLabel?: string | null;
  action?: string; // overrides the catalogue's action, e.g. "Added" / "Removed"
  summary?: string | null;
  changes?: FieldChange[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      changeLog?: NotedChange[];
      skipChangeLog?: boolean;
    }
  }
}

// Plain names for the fields people change most. Anything else is shown from its column name.
export const FIELD_LABELS: Record<string, string> = {
  cost_line: "Cost line",
  commission_line: "Commission line",
  vin: "VIN",
  stock_number: "Stock #",
  year: "Year",
  make: "Make",
  model: "Model",
  channel: "Channel",
  location: "Market",
  purchase_price: "Purchase price",
  purchase_date: "Purchase date",
  pack_amount: "Pack",
  pack_override: "Pack override",
  sale_price: "Sale price",
  sale_date: "Sale date",
  sold_to: "Sold to",
  buy_fee: "Buy fee",
  auction_fee: "Auction fee paid", // titles-dealers-reps package (2026-12-04)
  bought_from: "Bought from",
  buyer: "Buyer",
  seller: "Seller",
  delivered_at: "Delivered",
  dealer_paid_at: "Dealer paid",
  paid_for_at: "Paid for",
  funded_at: "Funded", // payroll package (2026-12-04): the retail gate
  title_status: "Title status",
  title_shipped_at: "Title shipped",
  title_present_at: "Title in house",
  title_number: "Title number",
  title_state: "Title state",
  title_notes: "Title notes",
  title_sent_at: "Title sent",
  notes: "Notes",
  from_dealer: "From dealer",
  vehicle_price: "Vehicle price",
  sale_fee: "Sale fee",
  goodwill: "Goodwill",
  sale_paid_at: "Sale paid",
  buyer_comm: "Buyer commission",
  seller_comm: "Seller commission",
  amount: "Amount",
  reason: "Reason",
  // the rest of the STOCK DATA sheet's columns (2026-12-22)
  trim: "Trim",
  color: "Color",
  miles: "Miles",
  weblead: "Web lead",
  paid_for_how: "Paid for by (check / wire)",
  buyer_rep: "Buyer",
  seller_rep: "Seller",
  grounded_at: "On the ground (D.O.G.)",
  sold_through: "Sold through",
  kicked_at: "Kicked",
  back_on_ground_at: "Back on the ground",
  title_in_house: "Title in house (YES / NO)",
  title_clear: "Title clear (YES / NO)",
  origin: "Origin",
  from_raw: "Bought from",
  fleet_bc_raw: "Fleet BC",
  cfas_flag: "CFAS",
  cfas_funded_at: "CFAS paid",
  cfas_how: "CFAS check / wire",
  enabled: "Switched on",
  from_date: "From date",
  minutes: "Minutes",
  paused: "Paused",
};
export const fieldLabel = (f: string) => FIELD_LABELS[f] ?? f.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function valueText(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "object") return JSON.stringify(v).slice(0, 500);
  const s = String(v);
  // a timestamp at midnight UTC is a date
  if (/^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(s)) return s.slice(0, 10);
  return s.slice(0, 500);
}

function same(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const na = Number(a);
  const nb = Number(b);
  if (/^-?[\d.]+$/.test(a) && /^-?[\d.]+$/.test(b) && Number.isFinite(na) && Number.isFinite(nb)) return Math.abs(na - nb) < 0.005;
  return a.trim() === b.trim();
}

// The fields that differ between two versions of a record. `fields` limits it to those keys (default: every key of
// `after`). before = null means the record was created; after = null means it was removed.
export function diffFields(before: Record<string, unknown> | null, after: Record<string, unknown> | null, fields?: string[]): FieldChange[] {
  const keys = fields ?? Object.keys(after ?? before ?? {});
  const skip = new Set(["id", "created_at", "updated_at", "password_hash", "token_version"]);
  const out: FieldChange[] = [];
  for (const k of keys) {
    if (skip.has(k)) continue;
    const from = before ? valueText(before[k]) : null;
    const to = after ? valueText(after[k]) : null;
    if (before && after && same(from, to)) continue;
    if (!before && to === null) continue;
    if (!after && from === null) continue;
    out.push({ field: k, label: fieldLabel(k), from, to });
  }
  return out;
}

// "TESTAOWN000000001 · TAOWN001 · 2019 Ford Escape"
export function carLabel(v: { vin?: string | null; stock_number?: string | null; year?: unknown; make?: string | null; model?: string | null } | null | undefined): string | null {
  if (!v) return null;
  const car = [v.year, v.make, v.model].filter(Boolean).join(" ");
  return [v.vin, v.stock_number, car].filter(Boolean).join(" · ") || null;
}

// For a route to add what it changed (its record and each field's before / after) to the request's change log.
export function noteChange(req: Request, change: NotedChange): void {
  (req.changeLog ??= []).push(change);
}

// The catalogue: every write route, as the tab it belongs to and what the person did. Keyed by method + the
// route's full pattern (mount path + router path). A route missing here is still logged, under its path.
const CATALOGUE: Record<string, { area: string; action: string }> = {
  "POST /api/auth/password": { area: "Account", action: "Changed their password" },
  "POST /api/vehicles": { area: "Vehicles", action: "Added a car" },
  "PUT /api/vehicles/:id": { area: "Vehicles", action: "Edited a car" },
  "POST /api/vehicles/:id/cost-lines": { area: "Vehicles", action: "Added a cost line" },
  "PUT /api/vehicles/:id/cost-lines/:lineId": { area: "Vehicles", action: "Changed a cost line" },
  "DELETE /api/vehicles/:id/cost-lines/:lineId": { area: "Vehicles", action: "Removed a cost line" },
  "POST /api/vehicles/import": { area: "Vehicles", action: "Uploaded STOCK_DATA" },
  "POST /api/payment-review/confirm": { area: "Payment Review", action: "Confirmed clear matches" },
  "POST /api/payment-review/send": { area: "Payment Review", action: "Sent jobs to Needs a look" },
  "POST /api/payment-review/settle": { area: "Payment Review", action: "Answered several jobs" },
  "POST /api/payment-review/answer": { area: "Payment Review", action: "Answered a job" },
  "POST /api/payment-review/undo": { area: "Payment Review", action: "Undid an answer" },
  "POST /api/payment-review/costs/answer": { area: "Payment Review", action: "Answered costs to check" },
  "POST /api/payment-review/costs/undo": { area: "Payment Review", action: "Undid a cost answer" },
  "POST /api/payment-review/fleet": { area: "Payment Review", action: "Sent payments to Fleet Command" },
  "PUT /api/payroll/sheet/payment": { area: "Payroll", action: "Typed in a commission payment" },
  "POST /api/payroll/sheet/:id/still-owed": { area: "Payroll", action: "Said a commission is still owed" },
  "PUT /api/dealers/payments": { area: "Dealers", action: "Set the day the dealer paid us" },
  "POST /api/paid-for/many": { area: "Seller Payments", action: "Set the date we paid for several cars" },
  "PUT /api/recon/lines/payment": { area: "Recon", action: "Typed in a recon payment" },
  "PUT /api/transport/lines/payment": { area: "Transport", action: "Typed in a transport payment" },
  "POST /api/exports/:key": { area: "Exports", action: "Exported a sheet" },
  "POST /api/reps/import": { area: "Buyers & Sellers", action: "Uploaded the wholesale commission sheet" },
  "POST /api/buy-center/import": { area: "Buy Center", action: "Uploaded the Buy Center commission sheet" },
  "POST /api/buy-center/entry": { area: "Buy Center", action: "Typed in a Buy Center commission" },
  "DELETE /api/buy-center/entry/:id": { area: "Buy Center", action: "Removed a typed-in Buy Center commission" },
  "PUT /api/payroll/access/users/:id": { area: "Payroll", action: "Changed who can run payroll" },
  "POST /api/payroll/adjustments": { area: "Payroll", action: "Added a bonus or chargeback" },
  "DELETE /api/payroll/adjustments/:id": { area: "Payroll", action: "Removed a bonus or chargeback" },
  "POST /api/payroll/buybacks/apply": { area: "Payroll", action: "Applied a buyback chargeback" },
  "POST /api/payroll/buybacks/waive": { area: "Payroll", action: "Waived a buyback chargeback" },
  "DELETE /api/payroll/buybacks/waive/:id": { area: "Payroll", action: "Undid a buyback waiver" },
  "PUT /api/payroll/sheet-detail": { area: "Payroll", action: "Entered payment details" },
  "POST /api/payroll/run/close": { area: "Payroll", action: "Closed a pay run" },
  "POST /api/payroll/import/:sheet": { area: "Payroll", action: "Uploaded a payroll packet sheet" }, // payroll package (2026-12-04)
  "POST /api/recon/import/:feed": { area: "Recon", action: "Uploaded a recon sheet" },
  "POST /api/transport/import/:feed": { area: "Transport", action: "Uploaded a transport sheet" },
  "POST /api/dealers/import/check-status": { area: "Dealers", action: "Uploaded the check status sheet" },
  "POST /api/dealers/names/link": { area: "Dealers", action: "Linked a dealer name" },
  "POST /api/dealers/names/local": { area: "Dealers", action: "Kept a name as a local dealer" },
  "POST /api/dealers/names/skip": { area: "Dealers", action: "Skipped a dealer name" },
  "POST /api/dealers/names/aliases/:id/unlink": { area: "Dealers", action: "Unlinked a dealer name" },
  "DELETE /api/dealers/names/aliases/:id": { area: "Dealers", action: "Removed a dealer name link" },
  "POST /api/dealers/names/aliases/:id/restore": { area: "Dealers", action: "Put a dealer name link back" },
  "POST /api/d2d/import": { area: "Dealer to Dealer", action: "Uploaded the D2D sheet" },
  "POST /api/d2d": { area: "Dealer to Dealer", action: "Added a D2D deal" },
  "PUT /api/d2d/:id": { area: "Dealer to Dealer", action: "Edited a D2D deal" },
  "POST /api/titles/import/shipped": { area: "Titles", action: "Uploaded the titles shipped sheet" },
  "POST /api/titles/import/present": { area: "Titles", action: "Uploaded the titles present sheet" },
  "POST /api/titles/import/in-house": { area: "Titles", action: "Uploaded the titles in-house sheet" },
  "PUT /api/titles/:id": { area: "Titles", action: "Edited a title" },
  "POST /api/driveway/import": { area: "Titles", action: "Uploaded the Driveway sheet" },
  "POST /api/accounts/import/bank-accounts": { area: "Accounts", action: "Uploaded the bank accounts sheet" },
  "POST /api/accounts/import/cfas-balances": { area: "Accounts", action: "Uploaded the CFAS balances sheet" },
  "POST /api/rules/lead-source/import": { area: "Rules & Data Check", action: "Uploaded the lead source sheet" },
  "POST /api/fleet-command/pull": { area: "Fleet Command", action: "Pulled Fleet Command now" },
  "POST /api/fleet-command/buybacks": { area: "Fleet Command", action: "Created buyback records" },
  "POST /api/crm-feed/pull": { area: "CRM", action: "Pulled the CRM now" },
  "POST /api/crm-feed/auto-add": { area: "CRM", action: "Switched adding new CRM purchases" },
  "POST /api/auction-feed/pull": { area: "Auction", action: "Pulled the Auction now" },
  "POST /api/connections/:feed/pause": { area: "Settings", action: "Paused or resumed a feed" },
  "PUT /api/settings": { area: "Settings", action: "Changed a setting" },
  "POST /api/settings/access/change": { area: "Settings", action: "Changed access" },
  "PUT /api/settings/access/switches": { area: "Settings", action: "Changed an access switch" },
  "POST /api/settings/access/restore/:id": { area: "Settings", action: "Restored an access change" },
  "POST /api/settings/users/change": { area: "Settings", action: "Changed a person's sign-in" },
  "POST /api/settings/users/email": { area: "Settings", action: "Emailed people a password link" },
  "POST /api/settings/book/channels/order": { area: "Settings", action: "Reordered channels" },
  "POST /api/settings/book/channels": { area: "Settings", action: "Added a channel" },
  "PUT /api/settings/book/channels/:id": { area: "Settings", action: "Changed a channel" },
  "DELETE /api/settings/book/channels/:id": { area: "Settings", action: "Deleted a channel" },
  "POST /api/settings/book/markets/order": { area: "Settings", action: "Reordered markets" },
  "POST /api/settings/book/markets": { area: "Settings", action: "Added a market" },
  "PUT /api/settings/book/markets/:id": { area: "Settings", action: "Changed a market" },
  "DELETE /api/settings/book/markets/:id": { area: "Settings", action: "Deleted a market" },
  "PUT /api/settings/book/pack": { area: "Settings", action: "Changed the pack" },
  "PUT /api/settings/book/rules": { area: "Settings", action: "Changed the upload channel rules" },
  "PUT /api/settings/book/fleet": { area: "Settings", action: "Changed the fleet accounts" },
  "PUT /api/settings/book/apps": { area: "Settings", action: "Changed the apps' channel" },
  "POST /api/settings/book/reset/:section": { area: "Settings", action: "Reset part of Book setup" },
  "POST /api/settings/book/restore/:id": { area: "Settings", action: "Restored a Book setup change" },
  "POST /api/people/names/link": { area: "People", action: "Linked a name to a person" },
  "POST /api/people/names/new": { area: "People", action: "Made a new person from a name" },
  "POST /api/people/add": { area: "People", action: "Added a person by hand" },
  "POST /api/people/names/skip": { area: "People", action: "Skipped a name" },
  "POST /api/people/names/unskip": { area: "People", action: "Brought a skipped name back" },
  "POST /api/people/aliases/:id/unlink": { area: "People", action: "Unlinked a name from a person" },
  "POST /api/people/:id/rename": { area: "People", action: "Renamed a person" },
  "POST /api/people/apps/link": { area: "People", action: "Linked an app user to a person" },
  "POST /api/people/apps/new": { area: "People", action: "Made a new person from an app user" },
  "POST /api/people/apps/skip": { area: "People", action: "Skipped an app user" },
  "POST /api/people/apps/unskip": { area: "People", action: "Brought a skipped app user back" },
  "POST /api/people/links/:id/unlink": { area: "People", action: "Unlinked an app user from a person" },
  "POST /api/people/:id/status": { area: "People", action: "Archived or restored a person" },
  "POST /api/testing/scenarios/:id/create": { area: "Testing", action: "Created test data" },
  "POST /api/testing/scenarios/:id/clear": { area: "Testing", action: "Cleared test data" },
  "POST /api/testing/clear-all": { area: "Testing", action: "Cleared all test data" },
  "POST /api/testing/pull/:feed": { area: "Testing", action: "Pulled a feed from Testing" },
  // dashboard-d2d package (2026-12-04)
  "POST /api/adjustments/rules/import": { area: "Rules & Data Check", action: "Uploaded the standing adjustments sheet" },
  "POST /api/adjustments/goodwill/import": { area: "Dealer to Dealer", action: "Uploaded the goodwill and assistance sheet" },
  "POST /api/adjustments/d2d-costs/:kind/import": { area: "Dealer to Dealer", action: "Uploaded a D2D transport or PDI sheet" },
  // titles-dealers-reps package (2026-12-04)
  "POST /api/titles/import/notes": { area: "Titles", action: "Uploaded the title notes sheet" },
  "POST /api/rules/delivered/import": { area: "Rules & Data Check", action: "Uploaded the delivered sheet" },
  "POST /api/dealers/names/keep-apart": { area: "Dealers", action: "Kept a dealer name apart" },
  "POST /api/dealers/names/merges/:id/undo": { area: "Dealers", action: "Merged a kept-apart dealer name again" },
  "POST /api/crm-feed/channel/:id/confirm": { area: "CRM", action: "Confirmed a car's channel" },
  "POST /api/paid-for/:id": { area: "Seller Payments", action: "Set the date we paid for a car" },
  "POST /api/import-reports/:id/lines/:lineId": { area: "Upload History", action: "Marked an upload report line fixed or not" },
  "POST /api/crm-feed/no-longer-purchased/:id/keep": { area: "CRM", action: "Kept a car no longer Purchased in the CRM" },
  "POST /api/proposals/:id/approve": { area: "Proposed changes", action: "Approved a proposed change" },
  "POST /api/proposals/:id/reject": { area: "Proposed changes", action: "Rejected a proposed change" },
  "POST /api/quickbooks/pull": { area: "QuickBooks", action: "Pulled QuickBooks now" },
  "POST /api/quickbooks/payments/:key/use": { area: "QuickBooks", action: "Used a QuickBooks payment for a car" },
  "POST /api/quickbooks/payments/:key/ignore": { area: "QuickBooks", action: "Ignored a QuickBooks payment" },
  "POST /api/quickbooks/payments/:key/reset": { area: "QuickBooks", action: "Put a QuickBooks payment back to the rules" },
  "POST /api/quickbooks/connect": { area: "Settings", action: "Started connecting QuickBooks" },
  "POST /api/quickbooks/disconnect": { area: "Settings", action: "Disconnected QuickBooks" },
  "PUT /api/quickbooks/settings": { area: "Settings", action: "Changed the QuickBooks settings" },
  "POST /api/crm-feed/no-longer-purchased/:id/remove": { area: "CRM", action: "Removed a car no longer Purchased in the CRM" },
  "PUT /api/settings/bc-rates": { area: "Settings", action: "Changed the Buy Center commission rates" },
  "POST /api/settings/bc-rates/not-paid": { area: "Settings", action: "Marked people as not paid Buy Center commission" },
  "PUT /api/settings/ws-rates": { area: "Settings", action: "Changed the wholesale commission rates" },
  "POST /api/people/:id/bc-commission": { area: "People", action: "Changed whether a person is paid Buy Center commission" },
  "POST /api/fleet-command/waiting/add": { area: "Fleet Command", action: "Added a waiting car to the book" },
};

// Writes that change nothing in the book: not logged. (A preview, the Testing tab's own run bookkeeping, and the
// lists behind a tile that are fetched with POST because they send many ids.)
const NOT_CHANGES = [
  /^POST \/api\/settings\/book\/preview$/,
  /^POST \/api\/titles\/cars$/,
  /^(POST|PUT|DELETE) \/api\/testing\/(runs|screenshots)/,
  /^POST \/api\/auth\/(login|logout)$/,
  /^POST \/api\/auth\/dev\//,
  /^POST \/api\/feeds\//,
  /\/cars$/,
  /\/list$/,
];

const SENSITIVE = /pass(word)?|token|secret|hash|key$/i;

// What was sent, kept small and safe: plain values only, nothing that looks like a password or key, long lists
// counted instead of copied.
function bodySummary(body: unknown, depth = 0): unknown {
  if (body === null || body === undefined) return null;
  if (typeof body === "string") return body.length > 200 ? body.slice(0, 200) + "…" : body;
  if (typeof body === "number" || typeof body === "boolean") return body;
  if (Array.isArray(body)) {
    if (body.length > 10 || depth >= 2) return `${body.length} item${body.length === 1 ? "" : "s"}`;
    return body.map((x) => bodySummary(x, depth + 1));
  }
  if (typeof body === "object") {
    if (depth >= 3) return "…";
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (SENSITIVE.test(k)) continue;
      out[k] = bodySummary(v, depth + 1);
    }
    return out;
  }
  return null;
}

// The numbers a route answered with (rows added, cars updated...): counts only, never text, so nothing private (a
// temporary password, a token) is ever copied into the log.
function resultCounts(payload: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  const data = (payload as { data?: unknown })?.data;
  const walk = (o: unknown, prefix: string, depth: number) => {
    if (!o || typeof o !== "object" || Array.isArray(o) || depth > 1) return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (SENSITIVE.test(k)) continue;
      if (typeof v === "number" && Number.isFinite(v)) out[prefix + k] = v;
      else if (Array.isArray(v)) out[prefix + k] = v.length;
      else if (v && typeof v === "object") walk(v, `${prefix}${k}.`, depth + 1);
    }
  };
  walk(data, "", 0);
  return Object.fromEntries(Object.entries(out).slice(0, 25));
}

function routeKey(req: Request): string | null {
  const routePath = (req.route as { path?: string } | undefined)?.path;
  if (routePath === undefined) return null;
  const full = `${req.baseUrl}${routePath === "/" ? "" : routePath}`;
  return `${req.method} ${full}`;
}

function areaFromPath(path: string): string {
  const seg = path.split("/")[2] || "Other";
  return seg.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
}

// Every POST / PUT / PATCH / DELETE under /api that succeeds (status below 400) and was made by a signed-in person
// becomes a change_event, after the response has gone (it never slows the request down).
export function changeLogMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method) || !req.originalUrl.startsWith("/api/")) return next();
  let payload: unknown = null;
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    payload = body;
    return json(body);
  };
  res.on("finish", () => {
    if (res.statusCode >= 400 || !req.user || req.skipChangeLog) return;
    // a preview (what a change would do, shown before it is confirmed: Settings > Access, Users) changes nothing
    if ((req.body as { preview?: unknown } | undefined)?.preview === true) return;
    const key = routeKey(req) ?? `${req.method} ${req.originalUrl.split("?")[0]}`;
    if (NOT_CHANGES.some((re) => re.test(key))) return;
    void writeChangeEvents(req, key, payload).catch((e) => console.error("[activity] could not write the change log", e));
  });
  return next();
}

async function writeChangeEvents(req: Request, key: string, payload: unknown): Promise<void> {
  await ensureActivityTables();
  const path = req.originalUrl.split("?")[0];
  const cat = CATALOGUE[key] ?? { area: areaFromPath(path), action: `${req.method} ${path}` };
  const user = await db("app_user").where({ id: req.user!.sub }).first("full_name", "email");
  const sent = bodySummary(req.body) as Record<string, unknown> | null;
  const file = (req as Request & { file?: { originalname?: string; size?: number } }).file;
  const detail: Record<string, unknown> = {};
  if (sent && typeof sent === "object" && Object.keys(sent).length) detail.sent = sent;
  if (file) detail.file = { name: file.originalname ?? null, bytes: file.size ?? null };
  const counts = resultCounts(payload);
  if (Object.keys(counts).length) detail.result = counts;
  if (Object.keys(req.params || {}).length) detail.params = req.params;
  const reason = typeof (req.body as { reason?: unknown })?.reason === "string" ? String((req.body as { reason: string }).reason).slice(0, 500) : null;
  const base = {
    user_id: req.user!.sub,
    user_name: user?.full_name ?? null,
    user_email: user?.email ?? req.user!.email ?? null,
    area: cat.area,
    method: req.method,
    path,
    reason,
    ip_address: requestIp(req),
  };
  const noted = req.changeLog?.length ? req.changeLog : [null];
  await db("change_event").insert(
    noted.map((n) => ({
      ...base,
      action: n?.action ?? cat.action,
      record_type: n?.recordType ?? null,
      record_id: n?.recordId ?? null,
      record_label: n?.recordLabel ?? null,
      summary: n?.summary ?? (file?.originalname ? `File ${file.originalname}` : null),
      changes: JSON.stringify(n?.changes ?? []),
      detail: JSON.stringify(detail),
    })),
  );
}

// ------------------------------------------------------------------------------------------- what the feeds wrote

// What the feeds and the sheet upload are called on the change log (routes/activity.route.ts)
export const FEED_SOURCE: Record<string, { area: string; action: string; who: string }> = {
  auction: { area: "Auction", action: "The Auction feed changed a car", who: "Auction feed" },
  crm: { area: "CRM", action: "The CRM feed changed a car", who: "CRM feed" },
  fleet_command: { area: "Fleet Command", action: "The Fleet Command feed changed a car", who: "Fleet Command feed" },
  csv: { area: "Vehicles", action: "The STOCK_DATA upload changed a car", who: "STOCK_DATA upload" },
  hand: { area: "Vehicles", action: "Edited a car", who: "" },
};

// change_event rows copied from vehicle_change when the car itself was removed (detail.kept_from): shown with the
// feed rows, only when "What the feeds wrote" is ticked
export const KEPT_FEED_CHANGE = "vehicle_change";

const sqlText = (s: string) => `'${s.replace(/'/g, "''")}'`;
const bySource = (pick: (f: { area: string; action: string; who: string }) => string, otherwise: string) =>
  `case c.source ${Object.entries(FEED_SOURCE)
    .map(([k, v]) => `when ${sqlText(k)} then ${sqlText(pick(v))}`)
    .join(" ")} else ${otherwise} end`;

// The change log's columns for vehicle_change rows (c) joined to their car (v): which rows are shown (hand edits
// only from before the change log began; they are in change_event after that), one row per car per pull (or per
// car per minute for the sheet upload and hand edits), and the who / tab / what of each.
export function feedChangeColumns() {
  return {
    where: `(c.source <> 'hand' or c.changed_at < coalesce((select min(occurred_at) from change_event where detail->>'kept_from' is distinct from '${KEPT_FEED_CHANGE}'), 'infinity'::timestamptz))`,
    groupBy: "c.source, c.vehicle_id, v.vin, v.stock_number, c.changed_by, coalesce(c.feed_run_id::text, to_char(date_trunc('minute', c.changed_at), 'YYYY-MM-DD HH24:MI'))",
    who: bySource((f) => f.who, "c.source"),
    email: "case when c.source = 'hand' then c.changed_by else null end",
    area: bySource((f) => f.area, "'Vehicles'"),
    action: bySource((f) => f.action, "'Changed a car'"),
    label: "concat_ws(' · ', v.vin, v.stock_number)",
    changes: "jsonb_agg(jsonb_build_object('field', c.field, 'label', c.field, 'from', c.old_value, 'to', c.new_value) order by c.field)",
  };
}

// Before cars are removed (Testing: Clear), what the feeds wrote onto them is copied into change_event, so the change
// log keeps those rows (vehicle_change goes with the car: ON DELETE CASCADE). The copy says why the car is gone.
export async function keepFeedChangesOfRemovedCars(trx: Knex.Transaction, vehicleIds: string[], summary: string): Promise<number> {
  if (!vehicleIds.length) return 0;
  // (no ensureActivityTables here: its DDL runs on another connection and could wait on this transaction's locks)
  const exists = (await trx.raw("SELECT to_regclass('public.change_event') AS a, to_regclass('public.vehicle_change') AS b")).rows[0];
  if (!exists?.a || !exists?.b) return 0;
  const f = feedChangeColumns();
  const r = await trx.raw(
    `INSERT INTO change_event (occurred_at, user_id, user_name, user_email, area, action, method, path, record_type, record_id, record_label, summary, changes, detail)
     SELECT max(c.changed_at), null, ${f.who}, ${f.email}, ${f.area}, ${f.action}, 'FEED', 'vehicle_change', 'vehicle', null, ${f.label}, ?, ${f.changes},
            jsonb_build_object('source', c.source, 'kept_from', '${KEPT_FEED_CHANGE}', 'car_removed', true)
       FROM vehicle_change c JOIN vehicle v ON v.id = c.vehicle_id
      WHERE c.vehicle_id = ANY(?::uuid[]) AND ${f.where}
      GROUP BY ${f.groupBy}`,
    [summary, vehicleIds],
  );
  return Number(r.rowCount || 0);
}

// Daily: sign-ins and site activity older than two years go (the change log is kept).
export async function pruneActivity(): Promise<void> {
  await ensureActivityTables();
  const cutoff = new Date(Date.now() - ACTIVITY_RETENTION_DAYS * 86_400_000).toISOString();
  const [a, s] = await Promise.all([
    db("user_activity_event").where("occurred_at", "<", cutoff).del(),
    db("sign_in_event").where("occurred_at", "<", cutoff).del(),
  ]);
  if (a || s) console.log(`[activity] removed ${a} activity rows and ${s} sign-in rows older than ${ACTIVITY_RETENTION_DAYS} days`);
}

export function startActivityRetention(): void {
  const run = () => pruneActivity().catch((e) => console.error("[activity] retention failed", e));
  setTimeout(run, 60_000);
  setInterval(run, 24 * 60 * 60 * 1000);
}
