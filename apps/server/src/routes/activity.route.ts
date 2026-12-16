import { Router } from "express";
import db from "../lib/db";
import { ACTIVITY_THROTTLE_MS, FEED_SOURCE, KEPT_FEED_CHANGE, ON_NOW_MS, ensureActivityTables, feedChangeColumns, fieldLabel } from "../lib/activityLog";
import { ensureVehicleChangeTables } from "../lib/schema";
import { loadUserAccess } from "../lib/access";
import type { Request } from "express";

// Activity (lib/activityLog.ts): who is using Stock Data now, each person's use and sign-ins, and the change log.
// Mounted behind the "activity.view" permission (app.ts). Read-only.
const router = Router();

const PAGE = 50;
const page = (q: unknown) => Math.max(1, parseInt(String(q || "1"), 10) || 1);
const text = (q: unknown) => String(q ?? "").trim();
// date boxes send YYYY-MM-DD; "to" includes the whole day
const fromDate = (q: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(text(q)) ? `${text(q)}T00:00:00` : null);
const toDate = (q: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(text(q)) ? `${text(q)}T23:59:59.999` : null);
// Settings changes (rates, access, sign-ins, feeds...) are for Tech Support only, whoever else may open Activity
// (Michael, 2026-12-15: "regardless of role only tech support can see entries like this in the change log").
const TECH_ONLY_AREAS = ["Settings"];
async function hiddenAreas(req: Request): Promise<string[]> {
  const sub = (req as { user?: { sub?: string } }).user?.sub;
  if (!sub) return TECH_ONLY_AREAS;
  return (await loadUserAccess(sub)).isTechSupport ? [] : TECH_ONLY_AREAS;
}
const like = (s: string) => `%${s.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

router.use(async (_req, _res, next) => {
  try {
    await ensureActivityTables();
    await ensureVehicleChangeTables();
    next();
  } catch (e) {
    next(e);
  }
});

// The tiles and the "On now" list.
router.get("/summary", async (req, res) => {
  try {
    const hide = await hiddenAreas(req);
    const onNowCutoff = new Date(Date.now() - ON_NOW_MS).toISOString();
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const day = startOfDay.toISOString();
    const [onNow, signIns, failed, changes, people] = await Promise.all([
      db("app_user as u")
        .leftJoin("access_group as g", "g.key", "u.role")
        .where("u.active", true)
        .where("u.last_seen_at", ">=", onNowCutoff)
        .select(
          "u.id",
          "u.full_name",
          "u.email",
          "g.label as group_label",
          "u.last_seen_at",
          "u.last_page",
          db.raw(
            `(select row_to_json(e) from (select occurred_at, ip_address, user_agent, city, region, country, page
               from user_activity_event a where a.user_id = u.id order by occurred_at desc limit 1) e) as last_event`,
          ),
        )
        .orderBy("u.last_seen_at", "desc"),
      // the same people as the "of ... who can sign in" beside it: logins turned on now
      db("sign_in_event as s")
        .join("app_user as u", "u.id", "s.user_id")
        .where("u.active", true)
        .whereIn("s.kind", ["signed_in", "dev_sign_in"])
        .where("s.occurred_at", ">=", day)
        .countDistinct({ n: "s.user_id" })
        .first(),
      db("sign_in_event").where({ kind: "failed" }).where("occurred_at", ">=", day).count({ n: "*" }).first(),
      db("change_event").where("occurred_at", ">=", day).whereNotIn("area", hide).count({ n: "*" }).first(),
      db("app_user").where({ active: true }).count({ n: "*" }).first(),
    ]);
    return res.json({
      success: true,
      data: {
        onNowMinutes: ON_NOW_MS / 60000,
        // "On page" is the page they are on now (app_user.last_page, kept up to date as they move), not the first
        // page of their latest 15-minute visit row
        onNow: onNow.map(({ last_page, ...r }: { last_page: string | null; last_event: Record<string, unknown> | null }) => ({
          ...r,
          last_event: r.last_event ? { ...r.last_event, page: last_page ?? r.last_event.page ?? null } : last_page ? { page: last_page } : null,
        })),
        signedInToday: Number(signIns?.n || 0),
        failedToday: Number(failed?.n || 0),
        changesToday: Number(changes?.n || 0),
        people: Number(people?.n || 0),
      },
    });
  } catch (error) {
    console.error("Failed to load the activity summary", error);
    return res.status(500).json({ success: false, message: "Failed to load activity" });
  }
});

// One row per person who can sign in (and anyone turned off who was seen in the period): when they were last on,
// how often they used Stock Data, signed in and changed something in the period. ?search=&from=&to=
router.get("/people", async (req, res) => {
  try {
    const from = fromDate(req.query.from);
    const to = toDate(req.query.to);
    const search = text(req.query.search);
    const hide = await hiddenAreas(req);
    const range = (col: string) => {
      const parts: string[] = [];
      const binds: string[] = [];
      if (from) (parts.push(`${col} >= ?`), binds.push(from));
      if (to) (parts.push(`${col} <= ?`), binds.push(to));
      return { sql: parts.length ? ` and ${parts.join(" and ")}` : "", binds };
    };
    const a = range("a.occurred_at");
    const s = range("s.occurred_at");
    const c = range("c.occurred_at");
    let q = db("app_user as u")
      .leftJoin("access_group as g", "g.key", "u.role")
      .select(
        "u.id",
        "u.full_name",
        "u.email",
        "u.active",
        "g.label as group_label",
        "u.last_seen_at",
        "u.last_login_at",
        db.raw(`(select count(*) from user_activity_event a where a.user_id = u.id${a.sql})::int as activity_count`, a.binds),
        db.raw(`(select count(*) from sign_in_event s where s.user_id = u.id and s.kind in ('signed_in','dev_sign_in')${s.sql})::int as sign_in_count`, s.binds),
        db.raw(`(select count(*) from sign_in_event s where s.user_id = u.id and s.kind = 'failed'${s.sql})::int as failed_count`, s.binds),
        db.raw(`(select count(*) from change_event c where c.user_id = u.id${c.sql}${hide.length ? ` and c.area not in (${hide.map(() => "?").join(",")})` : ""})::int as change_count`, [...c.binds, ...hide]),
      )
      .orderByRaw("u.last_seen_at desc nulls last, u.full_name");
    if (search) q = q.where((b) => b.whereILike("u.full_name", like(search)).orWhereILike("u.email", like(search)).orWhereILike("g.label", like(search)));
    const rows = await q;
    const onNowCutoff = Date.now() - ON_NOW_MS;
    // a person turned off is listed only if they did something in the period
    const data = rows
      .filter((r) => r.active || r.activity_count || r.sign_in_count || r.failed_count || r.change_count)
      .map((r) => ({ ...r, on_now: !!r.last_seen_at && new Date(r.last_seen_at).getTime() >= onNowCutoff }));
    return res.json({ success: true, data: { people: data, throttleMinutes: ACTIVITY_THROTTLE_MS / 60000 } });
  } catch (error) {
    console.error("Failed to list people's activity", error);
    return res.status(500).json({ success: false, message: "Failed to load activity" });
  }
});

// One person's use of Stock Data, newest first (at most one row per 15 minutes): when, from where, which browser.
router.get("/people/:id/events", async (req, res) => {
  try {
    const rows = await db("user_activity_event")
      .where({ user_id: req.params.id })
      .orderBy("occurred_at", "desc")
      .limit(200)
      .select("id", "occurred_at", "ip_address", "user_agent", "city", "region", "country", "page");
    return res.json({ success: true, data: rows });
  } catch (error) {
    console.error("Failed to list a person's activity", error);
    return res.status(500).json({ success: false, message: "Failed to load activity" });
  }
});

// Every sign-in, failed sign-in, sign-out and password change. ?search=&kind=&from=&to=&userId=&page=
router.get("/sign-ins", async (req, res) => {
  try {
    const p = page(req.query.page);
    const search = text(req.query.search);
    const kind = text(req.query.kind);
    const from = fromDate(req.query.from);
    const to = toDate(req.query.to);
    const userId = text(req.query.userId);
    let q = db("sign_in_event as s").leftJoin("app_user as u", "u.id", "s.user_id");
    if (kind === "signed_in") q = q.whereIn("s.kind", ["signed_in", "dev_sign_in"]);
    else if (kind) q = q.where("s.kind", kind);
    if (from) q = q.where("s.occurred_at", ">=", from);
    if (to) q = q.where("s.occurred_at", "<=", to);
    if (userId) q = q.where("s.user_id", userId);
    if (search) {
      q = q.where((b) =>
        b
          .whereILike("u.full_name", like(search))
          .orWhereILike("s.email", like(search))
          .orWhereILike("s.ip_address", like(search))
          .orWhereILike("s.reason", like(search))
          .orWhereILike("s.city", like(search)),
      );
    }
    const [{ n }] = await q.clone().count({ n: "*" });
    const rows = await q
      .clone()
      .orderBy("s.occurred_at", "desc")
      .limit(PAGE)
      .offset((p - 1) * PAGE)
      .select("s.id", "s.occurred_at", "s.kind", "s.reason", "s.email", "s.user_id", "u.full_name", "s.ip_address", "s.user_agent", "s.city", "s.region", "s.country");
    return res.json({ success: true, data: { rows, total: Number(n), page: p, pageSize: PAGE } });
  } catch (error) {
    console.error("Failed to list sign-ins", error);
    return res.status(500).json({ success: false, message: "Failed to load sign-ins" });
  }
});

// The change log, newest first. People's changes (change_event); with feeds=1 also what the feeds and the sheet
// upload wrote onto cars (vehicle_change, one row per car per pull), and car edits made by hand before the change
// log began. ?search=&area=&userId=&recordType=&recordId=&from=&to=&feeds=1&page=
router.get("/changes", async (req, res) => {
  try {
    const p = page(req.query.page);
    const search = text(req.query.search);
    const area = text(req.query.area);
    const userId = text(req.query.userId);
    const recordType = text(req.query.recordType);
    const recordId = text(req.query.recordId);
    const from = fromDate(req.query.from);
    const to = toDate(req.query.to);
    const feeds = req.query.feeds === "1" || req.query.feeds === "true";
    const hide = await hiddenAreas(req);

    // change_event also holds what the feeds wrote onto cars removed since (Testing: Clear; detail.kept_from): those
    // are feed rows, shown only with "What the feeds wrote"
    const kept = `e.detail->>'kept_from' = '${KEPT_FEED_CHANGE}'`;
    const people = db("change_event as e").select(
      db.raw(`case when ${kept} then 'feed' else 'person' end as kind`),
      db.raw("e.id::text as id"),
      "e.occurred_at",
      "e.user_id",
      "e.user_name",
      "e.user_email",
      "e.area",
      "e.action",
      "e.record_type",
      "e.record_id",
      "e.record_label",
      "e.summary",
      "e.reason",
      "e.changes",
      "e.detail",
      "e.ip_address",
    );
    let union = people;
    if (!feeds) union = people.whereRaw(`not coalesce(${kept}, false)`);
    if (feeds) {
      // one row per car per pull (feed_run_id), or per car per minute for the sheet upload and hand edits
      const fc = feedChangeColumns();
      const feedRows = db("vehicle_change as c")
        .join("vehicle as v", "v.id", "c.vehicle_id")
        .whereRaw(fc.where)
        .groupByRaw(fc.groupBy)
        .select(
          db.raw("'feed' as kind"),
          db.raw("'vc:' || min(c.id::text) as id"),
          db.raw("max(c.changed_at) as occurred_at"),
          db.raw("null::uuid as user_id"),
          db.raw(`${fc.who} as user_name`),
          db.raw(`${fc.email} as user_email`),
          db.raw(`${fc.area} as area`),
          db.raw(`${fc.action} as action`),
          db.raw("'vehicle' as record_type"),
          db.raw("c.vehicle_id::text as record_id"),
          db.raw(`${fc.label} as record_label`),
          db.raw("null as summary"),
          db.raw("null as reason"),
          db.raw(`${fc.changes} as changes`),
          db.raw("jsonb_build_object('source', c.source) as detail"),
          db.raw("null as ip_address"),
        );
      union = db.select("*").from(db.raw("(? union all ?) as u", [people, feedRows])) as typeof people;
    }
    let q = db.select("*").from(union.as("x"));
    if (hide.length) q = q.whereNotIn("x.area", hide);
    if (area) q = q.where("x.area", area);
    if (userId === "feeds") q = q.where("x.kind", "feed");
    else if (userId) q = q.where("x.user_id", userId);
    if (recordType) q = q.where("x.record_type", recordType);
    if (recordId) q = q.where("x.record_id", recordId);
    if (from) q = q.where("x.occurred_at", ">=", from);
    if (to) q = q.where("x.occurred_at", "<=", to);
    if (search) {
      q = q.where((b) =>
        b
          .whereILike("x.user_name", like(search))
          .orWhereILike("x.user_email", like(search))
          .orWhereILike("x.action", like(search))
          .orWhereILike("x.area", like(search))
          .orWhereILike("x.record_label", like(search))
          .orWhereILike("x.summary", like(search))
          .orWhereILike("x.reason", like(search))
          .orWhereRaw("x.changes::text ilike ?", [like(search)])
          .orWhereRaw("x.detail::text ilike ?", [like(search)]),
      );
    }
    const [{ n }] = await q.clone().clearSelect().count({ n: "*" });
    const rows = await q.clone().orderBy("x.occurred_at", "desc").limit(PAGE).offset((p - 1) * PAGE);
    // feed rows carry the column name; give them the same plain labels as people's changes
    for (const r of rows) {
      if (Array.isArray(r.changes)) r.changes = r.changes.map((c: { field: string; label?: string }) => ({ ...c, label: fieldLabel(c.field) }));
    }
    const [areas, who] = await Promise.all([
      db("change_event").distinct("area").whereNotIn("area", hide).orderBy("area").pluck("area"),
      db("change_event as e")
        .leftJoin("app_user as u", "u.id", "e.user_id")
        .whereNotNull("e.user_id")
        .whereNotIn("e.area", hide)
        .groupBy("e.user_id", "u.full_name", "u.email")
        .select("e.user_id as id", db.raw("coalesce(u.full_name, u.email) as name"))
        .orderBy("name"),
    ]);
    const allAreas = feeds ? Array.from(new Set([...areas, ...Object.values(FEED_SOURCE).map((f) => f.area)])).sort() : areas;
    return res.json({ success: true, data: { rows, total: Number(n), page: p, pageSize: PAGE, areas: allAreas, people: who } });
  } catch (error) {
    console.error("Failed to list changes", error);
    return res.status(500).json({ success: false, message: "Failed to load the change log" });
  }
});

export default router;
