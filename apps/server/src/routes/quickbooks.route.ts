import { Router, type Request, type Response } from "express";
import db from "../lib/db";
import { carLabel, noteChange } from "../lib/activityLog";
import { getSetting, logSettingChange, setSetting } from "../lib/appSettings";
import { can } from "../middleware/requireAuth";
import { clientBaseUrl, getCredentials, qboEnvironment, redirectUri } from "../lib/quickbooks/config";
import { disconnect, finishConnect, getConnection, startConnect } from "../lib/quickbooks/connection";
import { query } from "../lib/quickbooks/client";
import { evaluateAndWrite, isRunning, lastRuns, pullQuickBooks } from "../lib/quickbooks/payments";
import { ensureQuickBooksTables } from "../lib/quickbooks/schema";
import { baseVin } from "../lib/vin";

// QuickBooks (read-only): the connection, the payments it found and what they mean for the book
// (lib/quickbooks/payments.ts). The page and its decisions need "Open the QuickBooks page"; connecting, the switches
// and the account choices are Settings (Tech Support).

// Intuit sends the browser here after Connect. No session (it is a redirect from Intuit); the one-time state ties it
// to the Connect a signed-in person started. Mounted ahead of the signed-in routes (app.ts).
export const quickBooksCallbackRouter = Router();
quickBooksCallbackRouter.get("/callback", async (req, res) => {
  const back = `${clientBaseUrl()}/settings?tab=connections`;
  try {
    const { by } = await finishConnect({
      code: req.query.code as string | undefined,
      state: req.query.state as string | undefined,
      realmId: req.query.realmId as string | undefined,
      error: req.query.error as string | undefined,
    });
    await logSettingChange("qb_connection", null, "connected", by);
    // read the company's payments straight away (nothing is written while the switch is off)
    void pullQuickBooks(`connected by ${by}`).catch((e) => console.error("[quickbooks] first pull failed:", e instanceof Error ? e.message : e));
    res.redirect(`${back}&qb=connected`);
  } catch (e) {
    res.redirect(`${back}&qb=error&message=${encodeURIComponent(e instanceof Error ? e.message : "Connecting failed")}`);
  }
});

const router = Router();

const me = async (req: Request) => {
  const u = await db("app_user").where({ id: req.user!.sub }).first("full_name", "email");
  return u?.full_name || u?.email || req.user!.email;
};

const fail = (res: Response, error: unknown, what: string) => {
  console.error(what, error);
  return res.status(500).json({ success: false, message: error instanceof Error ? error.message : what });
};

const needs = (key: string) => (req: Request, res: Response, next: () => void) =>
  can(req, key) ? next() : res.status(403).json({ success: false, message: "Not permitted" });

const VIEW = needs("quickbooks.view");
const SETTINGS = (req: Request, res: Response, next: () => void) =>
  can(req, "settings.view") && can(req, "quickbooks.view") ? next() : res.status(403).json({ success: false, message: "Not permitted" });

router.get("/status", needs("quickbooks.view"), async (_req, res) => {
  try {
    await ensureQuickBooksTables();
    const conn = await getConnection();
    const counts: { status: string; n: string }[] = (await db("qb_payment").select("status").count({ n: "*" }).groupBy("status")) as any;
    const sellerAccounts = await db("qb_account_choice").where({ kind: "seller" }).orderBy("name").select("account_id as id", "name");
    return res.json({
      success: true,
      data: {
        keysSet: !!getCredentials(),
        environment: qboEnvironment(),
        redirectUri: redirectUri(),
        connection: conn
          ? {
              company: conn.company_name,
              realmId: conn.realm_id,
              environment: conn.environment,
              connectedBy: conn.connected_by,
              connectedAt: conn.connected_at,
              lastError: conn.last_error,
              refreshExpiresAt: conn.refresh_expires_at,
            }
          : null,
        writeDates: !!(await getSetting("qbWriteDates")),
        pullMinutes: Number(await getSetting("qbPullMinutes")),
        lookbackDays: Number(await getSetting("qbLookbackDays")),
        sellerAccounts,
        counts: Object.fromEntries(counts.map((c) => [c.status, Number(c.n)])),
        runs: await lastRuns(10),
        running: isRunning(),
      },
    });
  } catch (error) {
    return fail(res, error, "Failed to load QuickBooks");
  }
});

const STATUSES = ["counts", "check", "not_matched", "skipped", "ignored", "gone"];

router.get("/payments", VIEW, async (req, res) => {
  try {
    await ensureQuickBooksTables();
    const status = STATUSES.includes(String(req.query.status)) ? String(req.query.status) : "check";
    const rows = await db("qb_payment as p")
      .leftJoin("vehicle as v", "v.id", "p.vehicle_id")
      .where("p.status", status)
      .orderBy("p.txn_date", "desc")
      .limit(2000)
      .select(
        "p.key", "p.entity", "p.txn_id", "p.kind", "p.direction", "p.doc_number", "p.amount", "p.party", "p.memo", "p.accounts",
        "p.on_chosen_account", "p.vehicle_id", "p.matched_by", "p.picked_by_hand", "p.field", "p.status", "p.reason", "p.decided_by", "p.decided_at",
        db.raw("to_char(p.txn_date, 'YYYY-MM-DD') as txn_date"),
        "v.vin", "v.stock_number",
        db.raw("to_char(v.paid_for_at, 'YYYY-MM-DD') as car_paid_for_at"),
        db.raw("to_char(v.dealer_paid_at, 'YYYY-MM-DD') as car_dealer_paid_at"),
        db.raw("(select s.source from vehicle_field_source s where s.vehicle_id = p.vehicle_id and s.field = p.field) as field_owner"),
      );
    return res.json({ success: true, data: rows });
  } catch (error) {
    return fail(res, error, "Failed to load QuickBooks payments");
  }
});

router.post("/pull", VIEW, needs("feeds.pull"), async (req, res) => {
  try {
    const result = await pullQuickBooks(await me(req));
    return res.json({ success: true, data: result });
  } catch (error) {
    return fail(res, error, "QuickBooks pull failed");
  }
});

async function partOr404(req: Request, res: Response) {
  await ensureQuickBooksTables();
  const row = await db("qb_payment").where({ key: req.params.key }).first();
  if (!row) res.status(404).json({ success: false, message: "That payment is no longer listed" });
  return row;
}

const partLabel = (p: any) => [p.kind, p.doc_number ? `#${p.doc_number}` : null, p.party, p.amount ? `$${Number(p.amount).toLocaleString("en-US")}` : null].filter(Boolean).join(" ");

// Use it: this payment counts for this car (the one it names, or one picked by VIN / stock number), whatever the checks
// said; with "Write payment dates" on, the date is written straight away, even over a date set another way.
router.post("/payments/:key/use", VIEW, async (req, res) => {
  try {
    const p = await partOr404(req, res);
    if (!p) return;
    let vehicleId: string | null = p.vehicle_id;
    const asked = String(req.body?.car || "").trim().toUpperCase();
    if (asked) {
      const rows = await db("vehicle")
        .where((w) => w.whereRaw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') = ?", [baseVin(asked)]).orWhereRaw("upper(trim(stock_number)) = ?", [asked]))
        .select("id", "vin", "stock_number", db.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"), db.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"));
      if (!rows.length) return res.status(400).json({ success: false, message: `No car in the book with VIN or stock number ${asked}.` });
      const bases = new Set(rows.map((r) => baseVin(r.vin)));
      if (bases.size > 1) return res.status(400).json({ success: false, message: `${asked} is on more than one car; use the VIN.` });
      // a VIN with a buyback row: the latest row (the one most likely being paid now)
      const key = p.direction === "out" ? "purchase_date" : "sale_date";
      rows.sort((a, b) => String(a[key] || "").localeCompare(String(b[key] || "")));
      vehicleId = rows[rows.length - 1].id;
    }
    if (!vehicleId) return res.status(400).json({ success: false, message: "Type the car's VIN or stock number." });
    const by = await me(req);
    await db("qb_payment").where({ key: p.key }).update({ picked_by_hand: true, vehicle_id: vehicleId, status: "counts", decided_by: by, decided_at: db.fn.now() });
    const result = await evaluateAndWrite(null, null, by, null);
    const car = await db("vehicle").where({ id: vehicleId }).first("vin", "stock_number");
    noteChange(req, { recordType: "Vehicle", recordId: vehicleId, recordLabel: carLabel(car), summary: `Used QuickBooks ${partLabel(p)} for this car` });
    return res.json({ success: true, data: { written: result.written, writing: result.writing } });
  } catch (error) {
    return fail(res, error, "Could not use that payment");
  }
});

router.post("/payments/:key/ignore", VIEW, async (req, res) => {
  try {
    const p = await partOr404(req, res);
    if (!p) return;
    const by = await me(req);
    await db("qb_payment").where({ key: p.key }).update({ status: "ignored", picked_by_hand: false, decided_by: by, decided_at: db.fn.now(), reason: `Ignored by ${by}.` });
    const result = await evaluateAndWrite(null, null, by, null);
    noteChange(req, { recordType: "QuickBooks payment", recordId: p.key, recordLabel: partLabel(p), summary: `Ignored QuickBooks ${partLabel(p)}` });
    return res.json({ success: true, data: { written: result.written, writing: result.writing } });
  } catch (error) {
    return fail(res, error, "Could not ignore that payment");
  }
});

// Undo an Ignore or a Use it: the payment is decided by the rules again
router.post("/payments/:key/reset", VIEW, async (req, res) => {
  try {
    const p = await partOr404(req, res);
    if (!p) return;
    const by = await me(req);
    await db("qb_payment").where({ key: p.key }).update({ status: "skipped", picked_by_hand: false, decided_by: null, decided_at: null });
    const result = await evaluateAndWrite(null, null, by, null);
    noteChange(req, { recordType: "QuickBooks payment", recordId: p.key, recordLabel: partLabel(p), summary: `Put QuickBooks ${partLabel(p)} back to the rules` });
    return res.json({ success: true, data: { written: result.written, writing: result.writing } });
  } catch (error) {
    return fail(res, error, "Could not put that payment back");
  }
});

// ── Settings (Tech Support) ──────────────────────────────────────────────────

router.post("/connect", SETTINGS, async (req, res) => {
  try {
    return res.json({ success: true, data: { url: await startConnect(await me(req)) } });
  } catch (error) {
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : "Could not start connecting" });
  }
});

router.post("/disconnect", SETTINGS, async (req, res) => {
  try {
    const conn = await getConnection();
    await disconnect();
    await logSettingChange("qb_connection", conn ? `connected (${conn.company_name || conn.realm_id})` : null, "disconnected", await me(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "Could not disconnect QuickBooks");
  }
});

// The company's accounts, for the "paying a seller" choice. Only accounts a payment's lines can post the car to: the
// bank / card account it is paid FROM, A/P, A/R, equity and income never say what a payment was for, so they are not offered.
const NOT_WHAT_IT_PAID_FOR = new Set(["Bank", "Credit Card", "Accounts Payable", "Accounts Receivable", "Equity", "Income", "Other Income"]);
router.get("/accounts", SETTINGS, async (_req, res) => {
  try {
    const rows = await query("Account", "Active = true");
    return res.json({
      success: true,
      data: rows
        .filter((a: any) => !NOT_WHAT_IT_PAID_FOR.has(String(a.AccountType || "")))
        .map((a: any) => ({ id: String(a.Id), name: String(a.FullyQualifiedName || a.Name), type: String(a.AccountType || "") }))
        .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)),
    });
  } catch (error) {
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : "Could not read the accounts" });
  }
});

router.put("/settings", SETTINGS, async (req, res) => {
  try {
    await ensureQuickBooksTables();
    const by = await me(req);
    const b = req.body || {};
    if (typeof b.writeDates === "boolean") await setSetting("qbWriteDates", b.writeDates, by);
    if (b.pullMinutes !== undefined) {
      const m = Number(b.pullMinutes);
      if (!Number.isFinite(m) || m < 0) return res.status(400).json({ success: false, message: "Minutes must be 0 or more" });
      await setSetting("qbPullMinutes", m === 0 ? 0 : Math.max(5, Math.round(m)), by);
    }
    if (b.lookbackDays !== undefined) {
      const d = Number(b.lookbackDays);
      if (!Number.isFinite(d) || d < 7 || d > 730) return res.status(400).json({ success: false, message: "Look back between 7 and 730 days" });
      await setSetting("qbLookbackDays", Math.round(d), by);
    }
    if (Array.isArray(b.sellerAccounts)) {
      const list: { id: string; name: string }[] = b.sellerAccounts
        .filter((a: any) => a && a.id)
        .map((a: any) => ({ id: String(a.id), name: String(a.name || a.id) }));
      const before = await db("qb_account_choice").where({ kind: "seller" }).orderBy("name").pluck("name");
      await db.transaction(async (trx) => {
        await trx("qb_account_choice").where({ kind: "seller" }).del();
        if (list.length) await trx("qb_account_choice").insert(list.map((a) => ({ account_id: a.id, kind: "seller", name: a.name })));
      });
      await logSettingChange("qb_seller_accounts", before.join(", ") || "none", list.map((a) => a.name).sort().join(", ") || "none", by);
    }
    // the payments already read are decided again with the new settings (and written, if that is now on)
    const result = await evaluateAndWrite(null, null, by, null);
    return res.json({ success: true, data: { written: result.written } });
  } catch (error) {
    return fail(res, error, "Could not save the QuickBooks settings");
  }
});

export default router;

// ── Timer ────────────────────────────────────────────────────────────────────

// Checked every minute: pulls when connected and the minutes (Settings) have passed. A failed pull is in qb_run and
// tried again next time; it never stops the server.
export function startQuickBooksSchedule(): void {
  let lastStarted = Date.now();
  const tick = async () => {
    if (isRunning() || !getCredentials()) return;
    const minutes = Number(await getSetting("qbPullMinutes").catch(() => 30));
    if (!minutes || Date.now() - lastStarted < minutes * 60 * 1000) return;
    const conn = await getConnection().catch(() => null);
    if (!conn) return;
    lastStarted = Date.now();
    try {
      await pullQuickBooks("schedule");
    } catch (error) {
      console.error("[quickbooks] pull failed:", error instanceof Error ? error.message : error);
    }
  };
  if (getCredentials()) console.log("[quickbooks] scheduled pulls on (checked every minute, timing from Settings)");
  setInterval(() => void tick(), 60 * 1000).unref();
}
