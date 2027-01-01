import type { Knex } from "knex";
import db from "./db";
import { feedMayWrite, recordChanges, type Change, type ChangeSource } from "./vehicleChanges";
import { channelName, expectedPack, loadBookConfig, marketContaining } from "./bookConfig";
import { getSetting, logSettingChange, whoWinsOrder } from "./appSettings";
import { ensureBookExtras } from "./bookExtras";

// New CRM purchases into the book by themselves (VB-811, Michael 2026-11-10: "a setting to auto pull new
// purchased vehicles from the CRM with the status purchased, but also keep the spreadsheet option").
//
// Off until a full admin turns it on (CRM feed page). Turning it on records the day: only cars the CRM
// marks Purchased on or after that day are added, so the ~1,500 old CRM purchases the book never had
// (May 2025 - Jan 2026, unexplained) are not dumped in; they stay listed on the CRM page.
//
// What an added car gets: VIN, stock number, purchase price and date from the CRM (owned by the CRM
// from then on, so the CRM keeps them current and a hand edit or the sheet still wins), channel
// "BC regular" by default, Settings > Book setup (the CRM only buys from private sellers; fleet or driveway is set by hand when it is
// one), origin from the car's city, FROM from the buy center. created_by "crm feed" marks it for the
// review list. Never a buyback, never a VIN the CRM has as purchased twice, never a VIN already in the
// book (any row, BB included). The spreadsheet upload still works: it matches on the VIN, so a car
// added here is updated by the sheet, not duplicated.

let ensured = false;
async function ensureTable(q: Knex | Knex.Transaction = db): Promise<void> {
  if (ensured) return;
  await q.raw(`
    CREATE TABLE IF NOT EXISTS crm_auto_add (
      id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      enabled boolean NOT NULL DEFAULT false,
      from_date date,
      changed_by text,
      changed_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  await q.raw(`INSERT INTO crm_auto_add (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
  ensured = true;
}

export interface CrmAutoAdd {
  enabled: boolean;
  fromDate: string | null;
  changedBy: string | null;
  changedAt: string | null;
}

export async function crmAutoAddState(q: Knex | Knex.Transaction = db): Promise<CrmAutoAdd> {
  await ensureTable(q);
  const row = await q("crm_auto_add").where({ id: 1 }).first();
  return {
    enabled: !!row?.enabled,
    fromDate: row?.from_date ? new Date(row.from_date).toISOString().slice(0, 10) : null,
    changedBy: row?.changed_by ?? null,
    changedAt: row?.changed_at ? new Date(row.changed_at).toISOString() : null,
  };
}

/** On: from today (or the day given, YYYY-MM-DD). Off: stops adding; cars already added stay. */
export async function setCrmAutoAdd(enabled: boolean, by: string, fromDate?: string | null): Promise<CrmAutoAdd> {
  await ensureTable();
  const was = await crmAutoAddState();
  const update: Record<string, unknown> = { enabled, changed_by: by, changed_at: db.fn.now() };
  if (enabled && fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate)) update.from_date = fromDate;
  else if (enabled && !was.enabled) update.from_date = new Date().toISOString().slice(0, 10);
  await db("crm_auto_add").where({ id: 1 }).update(update);
  const now = await crmAutoAddState();
  // Settings > Change log (as "off" or "on from <day>"), like the settings kept in app_setting
  const word = (s: CrmAutoAdd) => (s.enabled ? `on from ${s.fromDate ?? "today"}` : false);
  if (word(was) !== word(now)) await logSettingChange("crm_auto_add", word(was), word(now), by);
  return now;
}

// ---- "Bought from" for a car the CRM adds: the book's own name for that buy center
// The CRM names its buy centers "DDB Phoenix, AZ"; the book (and every rule that spots a Buy Center car by the words
// BUY CENTER) calls the same place "AZ BUY CENTER". Settings > "Adding cars to the book" keeps one row per CRM buy
// center; one with no row yet uses the state's name (CA -> SOCAL BUY CENTER). The name is copied onto each car when it
// is added, so changing a row, or a buy center closing and a new one opening, never changes cars already in the book.

let fromTable: Promise<void> | null = null;
function ensureBuyCenterFromTable(): Promise<void> {
  if (!fromTable) {
    fromTable = db
      .raw(
        `CREATE TABLE IF NOT EXISTS crm_buy_center_from (
           crm_name text PRIMARY KEY,
           book_name text NOT NULL,
           changed_by text,
           changed_at timestamptz NOT NULL DEFAULT now()
         )`,
      )
      .then(() => undefined)
      .catch((e) => {
        fromTable = null;
        throw e;
      });
  }
  return fromTable;
}

export function defaultBookFrom(crmName: string): string {
  const st = /,\s*([A-Za-z]{2})\s*$/.exec(crmName)?.[1]?.toUpperCase();
  if (st === "CA") return "SOCAL BUY CENTER";
  if (st) return `${st} BUY CENTER`;
  return `${crmName.trim().toUpperCase()} BUY CENTER`;
}

export async function savedBookFrom(q: Knex | Knex.Transaction = db): Promise<Map<string, string>> {
  await ensureBuyCenterFromTable();
  const rows: { crm_name: string; book_name: string }[] = await q("crm_buy_center_from").select("crm_name", "book_name");
  return new Map(rows.map((r) => [r.crm_name, r.book_name]));
}

export interface BuyCenterFrom {
  crmName: string;
  bookName: string;
  saved: boolean; // false = the state's name, nobody has set it yet
  changedBy: string | null;
  changedAt: string | null;
  cars: number; // CRM purchases from this buy center (the CRM copy)
}

/** Every buy center the CRM's purchases name, plus any set before, with the book name each gets. */
export async function buyCenterFromList(): Promise<BuyCenterFrom[]> {
  await ensureBuyCenterFromTable();
  const saved: { crm_name: string; book_name: string; changed_by: string | null; changed_at: Date | null }[] = await db("crm_buy_center_from").select("*");
  const seen: { buy_center: string; cars: number }[] = await db("crm_vehicle")
    .whereNotNull("buy_center")
    .andWhereRaw("trim(buy_center) <> ''")
    .groupBy("buy_center")
    .select("buy_center", db.raw("count(*)::int as cars"))
    .catch(() => []);
  const cars = new Map(seen.map((s) => [s.buy_center, s.cars]));
  const names = [...new Set([...seen.map((s) => s.buy_center), ...saved.map((s) => s.crm_name)])].sort();
  return names.map((n) => {
    const row = saved.find((s) => s.crm_name === n);
    return {
      crmName: n,
      bookName: row?.book_name ?? defaultBookFrom(n),
      saved: !!row,
      changedBy: row?.changed_by ?? null,
      changedAt: row?.changed_at ? new Date(row.changed_at).toISOString() : null,
      cars: cars.get(n) ?? 0,
    };
  });
}

/** Sets the book name for one CRM buy center. Only cars added from now on get it. */
export async function setBuyCenterFrom(crmName: string, bookName: string, by: string): Promise<void> {
  await ensureBuyCenterFromTable();
  const name = bookName.trim().toUpperCase();
  if (!name) throw new Error("Type the name the book uses");
  const before = (await savedBookFrom()).get(crmName) ?? defaultBookFrom(crmName);
  await db("crm_buy_center_from")
    .insert({ crm_name: crmName, book_name: name, changed_by: by, changed_at: db.fn.now() })
    .onConflict("crm_name")
    .merge(["book_name", "changed_by", "changed_at"]);
  if (before !== name) await logSettingChange(`crm_buy_center_from:${crmName}`, before, name, by);
}

interface CrmCopyRow {
  vin: string;
  base_vin: string;
  stock_number: string | null;
  purchase_date: string | Date | null;
  purchase_price: string | number | null;
  buy_center: string | null;
  city: string | null;
  state: string | null;
  make: string | null;
  model: string | null;
  year: string | null;
  driveway_purchase: boolean | null; // the buyer's "Driveway purchase?" answer in the CRM; null = not answered
}

const dateOnly = (d: string | Date | null): string | null => (d ? new Date(d).toISOString().slice(0, 10) : null);

// ---- Is a CRM car a driveway car? (Settings > Book Rules, Michael 2026-12-15)
// "Where a CRM car's driveway answer comes from": 1 the CRM buyer's answer (as it always was), 2 the Auction's Driveway
// Vehicles location, 3 either (CRM first). Neither says: the DRIVEWAY register. "A car Fleet Command transported in":
// on = an inbound transport from Fleet Command makes it not driveway, over everything else.
export interface DrivewaySignals {
  crm: boolean | null; // the buyer's "Driveway purchase?" answer
  auction: boolean | null; // the Auction lists it at Driveway Vehicles (null: no sale there, or an older Auction)
  fcInbound: boolean; // Fleet Command sent an inbound transport for it
  register: boolean; // on the DRIVEWAY register
}
export interface DrivewayRule {
  source: number;
  fcInbound: boolean;
}
export async function drivewayRule(): Promise<DrivewayRule> {
  return { source: Number(await getSetting("drivewaySource")) || 1, fcInbound: !!(await getSetting("drivewayFcInbound")) };
}
export function decideDriveway(s: DrivewaySignals, rule: DrivewayRule): { driveway: boolean; why: string } {
  if (rule.fcInbound && s.fcInbound) return { driveway: false, why: "Fleet Command transported it in" };
  const useCrm = rule.source === 1 || rule.source === 3;
  const useAuction = rule.source === 2 || rule.source === 3;
  if (useCrm && s.crm !== null) return { driveway: s.crm, why: `the buyer answered ${s.crm ? "Yes" : "No"} to "Driveway purchase?" in the CRM` };
  if (useAuction && s.auction !== null)
    return { driveway: s.auction, why: s.auction ? "the Auction lists it at Driveway Vehicles" : "the Auction does not list it at Driveway Vehicles" };
  return { driveway: s.register, why: s.register ? "the VIN is on the DRIVEWAY register" : "not on the DRIVEWAY register" };
}

async function auctionDriveway(q: Knex | Knex.Transaction): Promise<Map<string, boolean>> {
  // the newest sale per car that says (the copy keeps one current PO per Auction vehicle)
  const rows: { base_vin: string; driveway: boolean }[] = await q("auction_sale")
    .whereNotNull("driveway")
    .whereNotNull("base_vin")
    .orderBy("po_date", "asc")
    .select("base_vin", "driveway")
    .catch(() => []);
  return new Map(rows.map((r) => [r.base_vin, r.driveway]));
}

async function fcInboundCars(q: Knex | Knex.Transaction): Promise<Set<string>> {
  const rows: { base: string }[] = await q("vehicle_cost_line as l")
    .join("vehicle as v", "v.id", "l.vehicle_id")
    .where("l.cost_type", "transport_in")
    .where("l.source_event_id", "like", "fc:%")
    .distinct(q.raw("regexp_replace(upper(trim(v.vin)), '(BB[2-9]{0,1})+$', '') as base"))
    .catch(() => []);
  return new Set(rows.map((r) => r.base));
}

/** Adds the CRM's new purchases (since the switch was turned on) that the book has no row for. */
export async function addNewCrmPurchases(trx: Knex.Transaction, runId: string, by: string): Promise<{ carsAdded: number; added: string[] }> {
  const state = await crmAutoAddState(trx);
  if (!state.enabled || !state.fromDate) return { carsAdded: 0, added: [] };
  // Settings > Book setup > "Channel the apps add cars on" (set up as BC regular)
  const cfg = await loadBookConfig();
  const crmChannel = channelName(cfg, cfg.crmChannelId, "BC regular");
  // titles-dealers-reps package (2026-12-04): Settings > Book Rules "Work out the channel of cars the CRM adds" (on):
  // a VIN on the DRIVEWAY register is BC driveway. Either way every added car is marked "check channel" until a
  // person confirms it on the CRM page (vehicle.channel_check).
  await ensureBookExtras();
  const workOut = !!(await getSetting("crmAutoChannel"));
  const askToCheck = !!(await getSetting("crmChannelCheck")); // Settings > Book Rules: list each new car for a person to confirm
  const drivewayChannel = cfg.channels.find((c) => c.active && c.counts_as === "buy_center" && c.bc_kind === "driveway")?.name ?? null;
  // Settings > Book Rules "What \"BC fleet\" means" (asked Darren 2026-12-09): standard inventory = a car the CRM adds
  // (not on the DRIVEWAY register) comes in as BC fleet instead of the apps' channel
  const fleetChannel = cfg.channels.find((c) => c.active && c.counts_as === "buy_center" && c.bc_kind === "fleet")?.name ?? null;
  const fleetIsStandard = Number(await getSetting("fleetMeaning")) === 2 && !!fleetChannel;
  const baseChannel = fleetIsStandard ? (fleetChannel as string) : crmChannel;
  const onRegister = new Set<string>(
    workOut && drivewayChannel
      ? (await trx("driveway_register").select(trx.raw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') as base")).catch(() => [])).map((r: { base: string }) => r.base)
      : [],
  );
  const crm: CrmCopyRow[] = await trx("crm_vehicle").select(
    "vin", "base_vin", "stock_number", "purchase_date", "purchase_price", "buy_center", "city", "state", "make", "model", "year",
    "driveway_purchase",
  );
  const times = new Map<string, number>();
  for (const r of crm) times.set(r.base_vin, (times.get(r.base_vin) ?? 0) + 1);
  const inBook = new Set<string>(
    (await trx("vehicle").select(trx.raw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') as base"))).map((r: { base: string }) => r.base),
  );
  const rule = await drivewayRule();
  const atAuction = rule.source === 1 ? new Map<string, boolean>() : await auctionDriveway(trx);
  const transportedIn = rule.fcInbound ? await fcInboundCars(trx) : new Set<string>();
  const bookFrom = await savedBookFrom(trx); // Settings: CRM buy center -> the book's "Bought from"
  const added: string[] = [];
  const changes: Change[] = [];
  for (const r of crm) {
    const date = dateOnly(r.purchase_date);
    if (!date || date < state.fromDate) continue; // bought before the switch was turned on
    if ((times.get(r.base_vin) ?? 0) > 1) continue; // purchased twice in the CRM: listed on the CRM page, not added
    if (inBook.has(r.base_vin)) continue;
    const price = r.purchase_price === null || r.purchase_price === "" ? null : Number(r.purchase_price);
    const where = [r.city, r.state].filter(Boolean).join(", ").toUpperCase() || null;
    // Worked out: decideDriveway (the CRM buyer's answer and / or the Auction's location, per Book Rules; Fleet
    // Command's inbound transport when that setting is on); with no answer, the DRIVEWAY register
    const decided =
      workOut && drivewayChannel
        ? decideDriveway(
            {
              crm: r.driveway_purchase === true || r.driveway_purchase === false ? r.driveway_purchase : null,
              auction: atAuction.get(r.base_vin) ?? null,
              fcInbound: transportedIn.has(r.base_vin),
              register: onRegister.has(r.base_vin),
            },
            rule,
          )
        : null;
    const answered = !!decided && !/DRIVEWAY register/.test(decided.why);
    const driveway = decided ? decided.driveway : false;
    const channel = driveway ? (drivewayChannel as string) : baseChannel;
    const check = answered
      ? `${channel}: ${decided!.why}`
      : driveway
      ? `${channel}: the VIN is on the DRIVEWAY register`
      : fleetIsStandard
        ? `${channel}: standard inventory (Settings > Book Rules, what BC fleet means); check it is not driveway`
        : workOut
        ? `${channel}: not on the DRIVEWAY register; check it is not fleet or driveway`
        : `${channel}: the channel the apps add cars on`;
    // Location: the market of the buy center that bought it ("DDB Phoenix, AZ" -> PHOENIX), blank when none matches.
    // Pack: the amount Settings > Book setup > Pack gives that channel and market, so a new car doesn't open as a
    // "Pack mismatch". A person can still change either on the car.
    const market = r.buy_center ? marketContaining(cfg, r.buy_center) : undefined;
    const location = market ? market.name : null;
    const pack = expectedPack(cfg, location, channel);
    const [row] = await trx("vehicle")
      .insert({
        vin: r.base_vin,
        stock_number: r.stock_number?.trim() || null,
        purchase_price: Number.isFinite(price) ? price : null,
        purchase_date: date,
        location,
        pack_amount: pack,
        channel,
        channel_check: askToCheck ? check : null,
        origin: where,
        from_raw: r.buy_center ? bookFrom.get(r.buy_center) ?? defaultBookFrom(r.buy_center) : "CRM",
        created_by: "crm feed",
      })
      .returning("id");
    const id: string = typeof row === "object" ? row.id : row;
    inBook.add(r.base_vin);
    added.push(r.base_vin);
    for (const field of ["purchase_price", "stock_number", "purchase_date"] as const) {
      const value = field === "purchase_price" ? (Number.isFinite(price) ? price : null) : field === "stock_number" ? r.stock_number?.trim() || null : date;
      if (value !== null) changes.push({ vehicleId: id, field, oldValue: null, newValue: value, source: "crm", by: `crm feed, new purchase (${by})`, runId });
    }
    if (r.buy_center) changes.push({ vehicleId: id, field: "from_raw", oldValue: null, newValue: bookFrom.get(r.buy_center) ?? defaultBookFrom(r.buy_center), source: "crm", by: `crm feed, from buy center ${r.buy_center} (${by})`, runId });
    if (location) changes.push({ vehicleId: id, field: "location", oldValue: null, newValue: location, source: "crm", by: `crm feed, from the buy center (${by})`, runId });
    changes.push({ vehicleId: id, field: "pack_amount", oldValue: null, newValue: pack, source: "crm", by: `crm feed, pack for ${channel}${location ? ` in ${location}` : ""} (${by})`, runId });
    changes.push({ vehicleId: id, field: "created", oldValue: null, newValue: `added from the CRM (${[r.year, r.make, r.model].filter(Boolean).join(" ")})`, source: "crm", by: `crm feed (${by})`, runId });
  }
  await recordChanges(trx, changes);
  return { carsAdded: added.length, added };
}

/**
 * The Auction and Fleet Command often learn about a car after the CRM added it, so while the driveway rule uses either
 * (Book Rules, not "the CRM buyer's answer" alone, or "A car Fleet Command transported in" on), every CRM, Auction and
 * Fleet Command pull checks the CRM-added cars again and moves one between BC driveway and the channel it came in on.
 * Only while its buyer is not paid (no pay run line or Buy Center cheque), and a channel a person set (on the car, or
 * confirmed on the CRM page) or the sheet set is replaced only as Book Rules "Who wins when they disagree" says, the
 * same as every other field. Its pack follows when it was still the old channel's pack. Each move is in the car's
 * history. With the starting settings it does nothing, as before.
 */
export async function recheckCrmChannels(trx: Knex.Transaction, runId: string | null, by: string): Promise<number> {
  const rule = await drivewayRule();
  if (rule.source === 1 && !rule.fcInbound) return 0;
  if (!(await getSetting("crmAutoChannel"))) return 0;
  // no ensureBookExtras() here: it alters "vehicle" on its own connection, which would wait forever on this
  // transaction's writes; each pull calls ensureCrmRecheckReady() before opening its transaction
  const cfg = await loadBookConfig();
  const drivewayChannel = cfg.channels.find((c) => c.active && c.counts_as === "buy_center" && c.bc_kind === "driveway")?.name ?? null;
  if (!drivewayChannel) return 0;
  const fleetChannel = cfg.channels.find((c) => c.active && c.counts_as === "buy_center" && c.bc_kind === "fleet")?.name ?? null;
  const fleetIsStandard = Number(await getSetting("fleetMeaning")) === 2 && !!fleetChannel;
  const baseChannel = fleetIsStandard ? (fleetChannel as string) : channelName(cfg, cfg.crmChannelId, "BC regular");

  const cars: { id: string; base: string; channel: string | null; location: string | null; pack_amount: string | null; channel_check: string | null; checked_by: string | null; owner: string | null }[] = await trx("vehicle as v")
    .leftJoin("vehicle_field_source as s", function () {
      this.on("s.vehicle_id", "=", "v.id").andOn("s.field", "=", trx.raw("?", ["channel"]));
    })
    .where("v.created_by", "crm feed")
    .whereIn("v.channel", [drivewayChannel, baseChannel])
    .whereNotExists(trx("pay_run_line as p").whereRaw("p.vehicle_id = v.id"))
    .whereNotExists(trx("bc_paid_row as b").whereRaw("b.vehicle_id = v.id"))
    .select("v.id", "v.channel", "v.location", "v.pack_amount", "v.channel_check", "v.channel_checked_by as checked_by", "s.source as owner", trx.raw("regexp_replace(upper(trim(v.vin)), '(BB[2-9]{0,1})+$', '') as base"));
  if (!cars.length) return 0;

  const crmRows: { base_vin: string; driveway_purchase: boolean | null }[] = await trx("crm_vehicle").select("base_vin", "driveway_purchase");
  const crmAnswer = new Map(crmRows.map((r) => [r.base_vin, r.driveway_purchase]));
  const onRegister = new Set<string>(
    (await trx("driveway_register").select(trx.raw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') as base")).catch(() => [])).map((r: { base: string }) => r.base),
  );
  const atAuction = rule.source === 1 ? new Map<string, boolean>() : await auctionDriveway(trx);
  const transportedIn = rule.fcInbound ? await fcInboundCars(trx) : new Set<string>();
  const order = await whoWinsOrder(); // Settings > Book Rules "Who wins when they disagree"
  // "Whichever changed last": the channel the apps last gave each car (any app; the rule speaks for all three)
  const lastByApps = new Map<string, string | null>();
  if (order.last) {
    const rows: { vehicle_id: string; new_value: string | null }[] = await trx
      .select(trx.raw("DISTINCT ON (vehicle_id) vehicle_id, new_value"))
      .from("vehicle_change")
      .where("field", "channel")
      .whereIn("source", ["crm", "auction", "fleet_command"])
      .orderByRaw("vehicle_id, changed_at DESC");
    for (const r of rows) lastByApps.set(r.vehicle_id, r.new_value);
  }

  const changes: Change[] = [];
  for (const car of cars) {
    const answer = crmAnswer.get(car.base);
    const decided = decideDriveway(
      { crm: answer === true || answer === false ? answer : null, auction: atAuction.get(car.base) ?? null, fcInbound: transportedIn.has(car.base), register: onRegister.has(car.base) },
      rule,
    );
    const channel = decided.driveway ? drivewayChannel : baseChannel;
    if (channel === car.channel) continue;
    // a person's channel (typed, or confirmed on the CRM page) or the sheet's: only as the order says
    if (car.owner === "override") continue; // an override stays
    const owner = car.checked_by && car.owner !== "csv" ? "hand" : car.owner ?? undefined;
    if (owner === "hand" || owner === "csv") {
      const ok = feedMayWrite(car.channel, channel, owner, "crm", { order, lastSent: lastByApps.has(car.id) ? lastByApps.get(car.id) : undefined });
      if (!ok) continue;
    }
    const update: Record<string, unknown> = { channel, updated_at: trx.fn.now() };
    const oldPack = expectedPack(cfg, car.location, car.channel ?? "");
    const newPack = expectedPack(cfg, car.location, channel);
    const packFollows = car.pack_amount !== null && oldPack !== null && Number(car.pack_amount) === Number(oldPack) && newPack !== oldPack;
    if (packFollows) update.pack_amount = newPack;
    if (car.channel_check) update.channel_check = `${channel}: ${decided.why}`;
    const source: ChangeSource = /Fleet Command/.test(decided.why) ? "fleet_command" : /Auction/.test(decided.why) ? "auction" : "crm";
    await trx("vehicle").where({ id: car.id }).update(update);
    changes.push({ vehicleId: car.id, field: "channel", oldValue: car.channel, newValue: channel, source, by: `driveway rule: ${decided.why} (${by})`, runId: runId ?? undefined });
    if (packFollows) changes.push({ vehicleId: car.id, field: "pack_amount", oldValue: car.pack_amount, newValue: newPack, source, by: `driveway rule: pack for ${channel} (${by})`, runId: runId ?? undefined });
  }
  await recordChanges(trx, changes);
  return changes.filter((c) => c.field === "channel").length;
}

/** Call before a pull opens the transaction it will run recheckCrmChannels in (the columns it reads). */
/** Every table this file makes, for the start-up list (lib/ensureAllSchema.ts). */
export async function ensureCrmAutoAddTables(): Promise<void> {
  await ensureTable();
  await ensureBuyCenterFromTable();
  await ensureGoneTables();
}

export async function ensureCrmRecheckReady(): Promise<void> {
  await ensureBookExtras();
}

/** Cars the CRM feed added, newest first, for the review list on the CRM page. */
export async function recentlyAddedFromCrm(limit = 100) {
  return db("vehicle")
    .where({ created_by: "crm feed" })
    .orderBy("created_at", "desc")
    .limit(limit)
    .select("id", "vin", "stock_number", "purchase_price", "purchase_date", "channel", "origin", "from_raw", "created_at");
}

// titles-dealers-reps package (2026-12-04): cars an app added whose channel a person has not confirmed yet
export async function channelsToCheck(limit = 200) {
  await ensureBookExtras();
  // Settings > Book Rules "Check the channel of each car the CRM adds" off: no list (cars already marked stay marked,
  // and come back on the list if the setting is turned on again)
  if (!(await getSetting("crmChannelCheck"))) return [];
  return db("vehicle")
    .whereNotNull("channel_check")
    .orderBy("created_at", "desc")
    .limit(limit)
    .select("id", "vin", "stock_number", "channel", "channel_check", "from_raw", "origin", "created_at");
}

/** Confirm (or correct) the channel of a car an app added. The channel becomes the person's (a hand edit). */
export async function confirmChannel(id: string, channel: string, by: string): Promise<boolean> {
  await ensureBookExtras();
  return db.transaction(async (trx) => {
    const before = await trx("vehicle").where({ id }).first("id", "channel", "channel_check");
    if (!before) return false;
    await trx("vehicle").where({ id }).update({ channel, channel_check: null, channel_checked_by: by, channel_checked_at: trx.fn.now(), updated_at: trx.fn.now() });
    if (before.channel !== channel) await recordChanges(trx, [{ vehicleId: id, field: "channel", oldValue: before.channel, newValue: channel, source: "hand", by }]);
    return true;
  });
}

// ---- Cars the CRM added that the CRM no longer has as Purchased
// The CRM feed only sends purchase-status cars, so a car whose status was undone or moved on simply drops out of the
// CRM copy; the book's car stays as it was and the CRM stops updating it. These are listed on the CRM page to
// Remove (only while nothing hangs on the car: no sale, costs, commissions or pay lines) or Keep. Nothing is removed
// by itself. A removed car is kept in crm_gone_removed (with the car as it was), a kept one in crm_gone_kept; a kept
// car that comes back to Purchased and drops out again is listed again.

let goneTables: Promise<void> | null = null;
function ensureGoneTables(): Promise<void> {
  if (!goneTables) {
    goneTables = db
      .raw(
        `CREATE TABLE IF NOT EXISTS crm_gone_kept (
           vehicle_id uuid PRIMARY KEY REFERENCES vehicle(id) ON DELETE CASCADE,
           kept_by text,
           kept_at timestamptz NOT NULL DEFAULT now()
         );
         CREATE TABLE IF NOT EXISTS crm_gone_removed (
           id bigserial PRIMARY KEY,
           vin text NOT NULL,
           stock_number text,
           car jsonb NOT NULL,
           removed_by text,
           removed_at timestamptz NOT NULL DEFAULT now()
         );`,
      )
      .then(() => undefined)
      .catch((e) => {
        goneTables = null;
        throw e;
      });
  }
  return goneTables;
}

// What still hangs on a car; any of these blocks Remove.
const HANGS_ON = [
  ["vehicle_cost_line", "cost lines"],
  ["vehicle_commission", "commissions"],
  ["pay_run_line", "pay run lines"],
  ["pay_adjustment", "pay adjustments"],
  ["bc_paid_row", "Buy Center cheques"],
  ["chg_collected_row", "chargebacks collected"],
  ["vehicle_cost_line_set_aside", "set-aside cost lines"],
] as const;

async function whatHangsOn(q: Knex | Knex.Transaction, ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  for (const [table, word] of HANGS_ON) {
    const rows: { vehicle_id: string }[] = await q(table).whereIn("vehicle_id", ids).distinct("vehicle_id").catch(() => []);
    for (const r of rows) out.get(r.vehicle_id)?.push(word);
  }
  return out;
}

export interface CrmGoneCar {
  id: string;
  vin: string;
  stock_number: string | null;
  purchase_price: string | null;
  purchase_date: string | null;
  from_raw: string | null;
  sale_date: string | null;
  sale_price: string | null;
  created_at: string;
  blockers: string[]; // why it can't be removed (empty = it can)
}

/** Cars the CRM feed added whose VIN is no longer among the CRM's Purchased cars, not yet kept. */
export async function crmGoneCars(): Promise<CrmGoneCar[]> {
  await ensureGoneTables();
  // never pulled (or the copy is empty): nothing to compare with, so nothing is listed
  const copy = await db("crm_vehicle").first(db.raw("count(*)::int as n")).catch(() => ({ n: 0 }));
  if (!copy || !Number(copy.n)) return [];
  // a kept car that is Purchased in the CRM again starts fresh
  await db.raw(
    `DELETE FROM crm_gone_kept k USING vehicle v
      WHERE k.vehicle_id = v.id
        AND regexp_replace(upper(trim(v.vin)), '(BB[2-9]{0,1})+$', '') IN (SELECT base_vin FROM crm_vehicle)`,
  );
  const cars: Omit<CrmGoneCar, "blockers">[] = await db("vehicle as v")
    .where("v.created_by", "crm feed")
    .whereNotExists(db("crm_vehicle as c").whereRaw("c.base_vin = regexp_replace(upper(trim(v.vin)), '(BB[2-9]{0,1})+$', '')"))
    .whereNotExists(db("crm_gone_kept as k").whereRaw("k.vehicle_id = v.id"))
    .orderBy("v.created_at", "desc")
    .select(
      "v.id", "v.vin", "v.stock_number", "v.purchase_price", "v.from_raw", "v.sale_price", "v.created_at",
      db.raw("to_char(v.purchase_date, 'YYYY-MM-DD') as purchase_date"),
      db.raw("to_char(v.sale_date, 'YYYY-MM-DD') as sale_date"),
    );
  const hangs = await whatHangsOn(db, cars.map((c) => c.id));
  return cars.map((c) => ({
    ...c,
    blockers: [...(c.sale_date || c.sale_price ? ["a sale"] : []), ...(hangs.get(c.id) ?? [])],
  }));
}

/** Keep the car in the book: it really was bought, the CRM status just moved on. */
export async function keepGoneCar(id: string, by: string): Promise<void> {
  await ensureGoneTables();
  await db("crm_gone_kept").insert({ vehicle_id: id, kept_by: by }).onConflict("vehicle_id").merge(["kept_by", "kept_at"]);
}

/** Remove a car the CRM added and no longer has as Purchased, if nothing hangs on it. Returns why not, or null. */
export async function removeGoneCar(id: string, by: string): Promise<string | null> {
  await ensureGoneTables();
  const gone = (await crmGoneCars()).find((c) => c.id === id);
  if (!gone) return "This car is not on the list (it is Purchased in the CRM again, was kept, or was not added by the CRM)";
  if (gone.blockers.length) return `It has ${gone.blockers.join(", ")}, so it stays in the book`;
  return db.transaction(async (trx) => {
    const car = await trx("vehicle").where({ id }).first();
    if (!car) return "Vehicle not found";
    const changes = await trx("vehicle_change").where({ vehicle_id: id }).orderBy("changed_at").select("field", "old_value", "new_value", "source", "changed_by", "changed_at");
    await trx("crm_gone_removed").insert({ vin: car.vin, stock_number: car.stock_number, car: JSON.stringify({ car, changes }), removed_by: by });
    await trx("delivered_register").where({ vehicle_id: id }).update({ vehicle_id: null });
    await trx("vehicle").where({ id }).del();
    return null;
  });
}
