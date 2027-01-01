import db from "./db";
import { foldName, BC_EXCLUDE } from "./nameFold";
import { agg, loadCars, soldIn, type Car } from "./reps";
import { BC_KINDS, bcKindOf, isBuyCenter, isFleet, loadBookConfig, type BcKind, type BookConfig } from "./bookConfig";

// Buy Center (VB-811, rebuilt 2026-11-10 from Darren's 17 Sept face, source/part4_faces.js renderBC).
//
// Darren's rules, kept:
//   - Driven by the Buy Center commission lines, the only person <-> car join there is. JAMES ONKEN is
//     left off (an override, not a buyer).
//   - One year: cars SOLD that year. A person's cars are the cars with a line in their name; the
//     commission is the sum of those lines.
//   - The board shows people with 3 or more cars, most cars first.
//   - Columns: Cars, GPU, GPU with pack, Pack, Regular / Fleet / Driveway (cars @ GPU), Commission;
//     the total counts each car once even when two people are named on it.
//   - Coverage: "Named on X of Y BC cars" (BC channel cars sold that year).
//   - Person page: Cars, Gross, GPU, GPU with pack, Commission, month to date; by month; the bonus
//     ladder (15 cars = $500, 21 = $1,500 in a calendar month, fleet excluded), reference only.
// Gross is the book's (sale - total cost - buy fee), not the sheet's GROSS column.
//
// Hand entry (VB-817): a single Buy Center commission typed in by a full admin is saved as an ordinary
// bc_buyer commission line (so Payroll counts it) and recorded in bc_commission_entry with who added it.
// The BUY_CENTER_COMM upload leaves those lines alone (lib/ingestBuyCenterComm.ts).

export const BC_MIN_CARS = 3;
const LADDER = [
  { cars: 21, pays: 1500 },
  { cars: 15, pays: 500 },
];

let ensured: Promise<void> | null = null;
export function ensureBcEntryTable(): Promise<void> {
  if (!ensured) {
    ensured = db
      .raw(
        `CREATE TABLE IF NOT EXISTS bc_commission_entry (
           commission_id uuid PRIMARY KEY REFERENCES vehicle_commission(id) ON DELETE CASCADE,
           added_by text NOT NULL,
           added_by_email text,
           note text,
           created_at timestamptz NOT NULL DEFAULT now()
         )`,
      )
      .then(() => undefined)
      .catch((e) => {
        ensured = null;
        throw e;
      });
  }
  return ensured;
}

interface BcLine {
  id: string;
  vehicle_id: string;
  who: string;
  amount: number;
  paid_at: string | null;
}

async function loadBcLines(): Promise<{ lines: BcLine[]; excluded: number }> {
  const rows = await db("vehicle_commission").where({ commission_type: "bc_buyer" }).select("id", "vehicle_id", "staff_id", "amount", "paid_at");
  const lines: BcLine[] = [];
  let excluded = 0;
  for (const r of rows) {
    const who = foldName(r.staff_id);
    if (BC_EXCLUDE.has(who)) {
      excluded++;
      continue;
    }
    lines.push({ id: r.id, vehicle_id: r.vehicle_id, who, amount: Number(r.amount) || 0, paid_at: r.paid_at ? new Date(r.paid_at).toISOString().slice(0, 10) : null });
  }
  return { lines, excluded };
}

interface Person {
  name: string;
  cars: Car[];
  amount: number;
}

async function people(year: number) {
  const [cars, { lines, excluded }, cfg] = await Promise.all([loadCars(), loadBcLines(), loadBookConfig()]);
  const byId = new Map(cars.map((c) => [c.id, c]));
  const map = new Map<string, { name: string; cars: Map<string, Car>; amount: number }>();
  let otherYear = 0;
  for (const l of lines) {
    const v = byId.get(l.vehicle_id);
    if (!v) continue;
    if (!soldIn(v, year)) {
      otherYear++;
      continue;
    }
    const p = map.get(l.who) || { name: l.who, cars: new Map<string, Car>(), amount: 0 };
    p.cars.set(v.id, v);
    p.amount += l.amount;
    map.set(l.who, p);
  }
  const all: Person[] = Array.from(map.values()).map((p) => ({ name: p.name, cars: Array.from(p.cars.values()), amount: p.amount }));
  return { cars, lines, excluded, otherYear, all, cfg };
}

// the Regular / Fleet / Driveway columns: every channel set up as that Buy Center column (Settings > Book setup)
const chCell = (cfg: BookConfig, cars: Car[], kind: BcKind) => {
  const l = cars.filter((c) => bcKindOf(cfg, c.channel) === kind);
  return { cars: l.length, gpu: l.length ? agg(l).gpu : null };
};

export async function bcBoard(year: number) {
  const { cars, lines, excluded, otherYear, all, cfg } = await people(year);
  const list = all.filter((p) => p.cars.length >= BC_MIN_CARS).sort((x, y) => y.cars.length - x.cars.length);
  const under = all.filter((p) => p.cars.length < BC_MIN_CARS);

  const rowOf = (name: string, l: Car[], amount: number) => {
    const g = agg(l);
    return {
      name,
      cars: l.length,
      gross: g.gross,
      gpu: g.gpu,
      gpuPack: g.gpuPack,
      pack: g.pack,
      regular: chCell(cfg, l, "regular"),
      fleet: chCell(cfg, l, "fleet"),
      driveway: chCell(cfg, l, "driveway"),
      commission: amount,
    };
  };
  const rows = list.map((p) => rowOf(p.name, p.cars, p.amount));
  const allCars = new Map<string, Car>();
  list.forEach((p) => p.cars.forEach((c) => allCars.set(c.id, c)));
  const total = rowOf(`All ${list.length} on the board`, Array.from(allCars.values()), list.reduce((s, p) => s + p.amount, 0));

  const bcCars = cars.filter((c) => soldIn(c, year) && isBuyCenter(cfg, c.channel));
  const named = new Set(lines.map((l) => l.vehicle_id));
  const covered = bcCars.filter((c) => named.has(c.id)).length;

  return {
    year,
    minCars: BC_MIN_CARS,
    rows,
    total,
    personCarLines: list.reduce((s, p) => s + p.cars.length, 0),
    provenance: {
      linesInBook: lines.length + excluded,
      excluded,
      excludedNames: Array.from(BC_EXCLUDE),
      otherYear,
      counted: lines.length - otherYear,
      heldOff: under.length,
      heldOffCars: under.reduce((s, p) => s + p.cars.length, 0),
    },
    coverage: { named: covered, bcCars: bcCars.length },
  };
}

export async function bcPerson(name: string, year: number) {
  const { lines, all, cars, cfg } = await people(year);
  const p = all.find((x) => x.name === name);
  const mineCars = p?.cars || [];
  const g = agg(mineCars);
  // "month to date": the month of the latest sale in the book for that year (Darren used his export date)
  const lastSale = cars.filter((c) => soldIn(c, year)).reduce((m, c) => (c.sale_date! > m ? c.sale_date! : m), "");
  const asOfMonth = lastSale ? Number(lastSale.slice(5, 7)) : 12;
  const monthOf = (c: Car) => Number(c.sale_date!.slice(5, 7));
  const mtd = mineCars.filter((c) => monthOf(c) === asOfMonth);
  const months = Array.from(new Set(mineCars.map(monthOf))).sort((a, b) => a - b);
  const byMonth = months.map((m) => {
    const a = agg(mineCars.filter((c) => monthOf(c) === m));
    return { month: m, cars: a.units, gross: a.gross, gpu: a.gpu };
  });
  const ladder = months.map((m) => {
    const n = mineCars.filter((c) => monthOf(c) === m && !isFleet(cfg, c.channel)).length;
    return { month: m, cars: n, pays: LADDER.find((r) => n >= r.cars)?.pays || 0 };
  });

  // every line in their name, every year, with who typed it in when it was entered by hand
  await ensureBcEntryTable();
  const myLineIds = lines.filter((l) => l.who === name).map((l) => l.id);
  const lineRows = myLineIds.length
    ? await db("vehicle_commission as vc")
        .join("vehicle as v", "v.id", "vc.vehicle_id")
        .leftJoin("bc_commission_entry as e", "e.commission_id", "vc.id")
        .whereIn("vc.id", myLineIds)
        .select("vc.id", "vc.amount", "vc.paid_at", "v.id as vehicle_id", "v.vin", "v.stock_number", "v.purchase_date", "v.sale_date", "v.paid_for_at", "e.added_by", "e.note", "e.created_at as added_at")
        .orderBy([{ column: "v.sale_date", order: "desc", nulls: "first" } as any, { column: "vc.paid_at", order: "desc" }])
    : [];

  return {
    name,
    year,
    onBoard: mineCars.length >= BC_MIN_CARS,
    tiles: {
      cars: g.units,
      gross: g.gross,
      gpu: g.gpu,
      gpuPack: g.gpuPack,
      pack: g.pack,
      commission: p?.amount || 0,
      monthToDate: { month: asOfMonth, cars: mtd.length, gpu: mtd.length ? agg(mtd).gpu : null, lastSale: lastSale || null },
    },
    byMonth,
    ladder,
    lines: lineRows.map((r: any) => ({
      id: r.id,
      amount: Number(r.amount),
      paid_at: r.paid_at ? new Date(r.paid_at).toISOString().slice(0, 10) : null,
      vehicle_id: r.vehicle_id,
      vin: r.vin,
      stock_number: r.stock_number,
      purchase_date: r.purchase_date ? new Date(r.purchase_date).toISOString().slice(0, 10) : null,
      sale_date: r.sale_date ? new Date(r.sale_date).toISOString().slice(0, 10) : null,
      paid_for: !!r.paid_for_at,
      added_by: r.added_by || null,
      added_at: r.added_at ? new Date(r.added_at).toISOString() : null,
      note: r.note || null,
    })),
  };
}

// The cars behind a number. who = person ("" for the board-wide sets).
// set: cars | mtd | month:<n> | ladder:<n> | channel:<regular|fleet|driveway or a channel name> | total | named | notnamed
export async function bcCars(who: string, set: string, year: number): Promise<Car[]> {
  const { cars, lines, all, cfg } = await people(year);
  const [kind, a] = set.split(":");
  const p = all.find((x) => x.name === who);
  const mine = p?.cars || [];
  const monthOf = (c: Car) => Number(c.sale_date!.slice(5, 7));
  let out: Car[] = [];
  if (kind === "cars") out = who ? mine : [];
  else if (kind === "month") out = mine.filter((c) => monthOf(c) === Number(a));
  else if (kind === "mtd") out = mine.filter((c) => monthOf(c) === Number(a));
  else if (kind === "ladder") out = mine.filter((c) => monthOf(c) === Number(a) && !isFleet(cfg, c.channel));
  else if (kind === "channel") {
    const pool = who ? mine : Array.from(new Map(all.filter((x) => x.cars.length >= BC_MIN_CARS).flatMap((x) => x.cars).map((c) => [c.id, c])).values());
    // a Buy Center column (regular | fleet | driveway), or a channel by name
    out = (BC_KINDS as readonly string[]).includes(a) ? pool.filter((c) => bcKindOf(cfg, c.channel) === a) : pool.filter((c) => c.channel === a);
  } else if (kind === "total") out = Array.from(new Map(all.filter((x) => x.cars.length >= BC_MIN_CARS).flatMap((x) => x.cars).map((c) => [c.id, c])).values());
  else if (kind === "named" || kind === "notnamed") {
    const named = new Set(lines.map((l) => l.vehicle_id));
    out = cars.filter((c) => soldIn(c, year) && isBuyCenter(cfg, c.channel) && named.has(c.id) === (kind === "named"));
  }
  return out.sort((x, y) => String(y.sale_date || "").localeCompare(String(x.sale_date || "")));
}

// ---------- hand entry ----------

export async function findCarForEntry(query: string) {
  const q = query.trim().toUpperCase();
  if (!q) return [];
  const rows = await db("vehicle")
    .where((w) => {
      w.whereRaw("upper(vin) = ?", [q]).orWhereRaw("upper(stock_number) = ?", [q]);
      if (q.length === 6) w.orWhereRaw("right(upper(vin), 6) = ?", [q]);
    })
    .select("id", "vin", "stock_number", "channel", "purchase_date", "sale_date")
    .limit(10);
  // the buyer the CRM names on the car, offered as the person (the CRM copy holds its Purchased cars)
  const bases = rows.map((r) => String(r.vin).trim().toUpperCase().replace(/(BB[2-9]{0,1})+$/, ""));
  const crmBuyers: { base_vin: string; buyer: string | null; booker: string | null; searcher: string | null; agent: string | null }[] = bases.length
    ? await db("crm_vehicle").whereIn("base_vin", bases).select("base_vin", "buyer", "booker", "searcher", "agent").catch(() => [])
    : [];
  const buyerOf = new Map(crmBuyers.filter((b) => b.buyer).map((b) => [b.base_vin, foldName(b.buyer as string)]));
  // everyone the CRM names on the car, by role, shown under Person so it is clear whose line is being typed
  const crmOf = new Map(crmBuyers.map((b) => [b.base_vin, b]));
  const peopleOf = (base: string) => {
    const b = crmOf.get(base);
    if (!b) return [];
    return (["buyer", "booker", "searcher", "agent"] as const)
      .filter((role) => b[role] && String(b[role]).trim() && !/^LOGIN \d+$/.test(foldName(b[role] as string)))
      .map((role) => ({ role, name: foldName(b[role] as string) }));
  };
  // the Buy Center lines the car already has, so the dialog can warn before a second one for the same person
  const have: { vehicle_id: string; staff_id: string; amount: string; paid_at: Date | null; payment_id: string | null; typed: string | null }[] = rows.length
    ? await db("vehicle_commission as c")
        .leftJoin("bc_commission_entry as e", "e.commission_id", "c.id")
        .whereIn("c.vehicle_id", rows.map((r) => r.id))
        .where("c.commission_type", "bc_buyer")
        .orderBy("c.created_at", "asc")
        .select("c.vehicle_id", "c.staff_id", "c.amount", "c.paid_at", "c.payment_id", "e.commission_id as typed")
    : [];
  return rows.map((r) => ({
    existing_lines: have.filter((h) => h.vehicle_id === r.id).map((h) => ({ person: h.staff_id, amount: Number(h.amount), paid: !!(h.paid_at || h.payment_id), typed: !!h.typed })),
    crm_buyer: buyerOf.get(String(r.vin).trim().toUpperCase().replace(/(BB[2-9]{0,1})+$/, "")) ?? null,
    crm_people: peopleOf(String(r.vin).trim().toUpperCase().replace(/(BB[2-9]{0,1})+$/, "")),
    id: r.id,
    vin: r.vin,
    stock_number: r.stock_number,
    channel: r.channel,
    purchase_date: r.purchase_date ? new Date(r.purchase_date).toISOString().slice(0, 10) : null,
    sale_date: r.sale_date ? new Date(r.sale_date).toISOString().slice(0, 10) : null,
  }));
}

// The names offered in the Person box: everyone already paid a Buy Center commission, plus the CRM's current logins
// (a new book, or a buyer's first commission, still has someone to pick).
export async function knownBcNames(): Promise<string[]> {
  const rows = await db("vehicle_commission").where({ commission_type: "bc_buyer" }).distinct("staff_id");
  const crm: { name: string | null }[] = await db("crm_user").where({ deleted: false }).whereNull("gone_at").select("name").catch(() => []);
  const all = [...rows.map((r) => r.staff_id as string), ...crm.map((r) => r.name).filter((n): n is string => !!n && n.trim().length > 1)];
  return Array.from(new Set(all.map((n) => foldName(n)))).filter((n) => !BC_EXCLUDE.has(n)).sort();
}

/**
 * A typed line. When the person already has an unpaid line typed in by hand on the car, that line is updated instead
 * of a second one being added (Michael 2026-12-15: "why would it allow 2 and not just update the original?"), unless
 * addAnother asks for an extra line on top. Paid lines and uploaded lines are never changed here.
 */
export async function addBcEntry(
  input: { vehicleId: string; person: string; amount: number; paidAt: string | null; note: string | null; addAnother?: boolean },
  by: { name: string; email: string },
): Promise<{ id: string; updated: { from: number; fromPaidAt: string | null } | null }> {
  await ensureBcEntryTable();
  return db.transaction(async (trx) => {
    if (!input.addAnother) {
      const mine = await trx("vehicle_commission as c")
        .join("bc_commission_entry as e", "e.commission_id", "c.id")
        .where({ "c.vehicle_id": input.vehicleId, "c.commission_type": "bc_buyer", "c.staff_id": foldName(input.person) })
        .whereNull("c.payment_id")
        .whereNull("c.paid_at")
        .orderBy("c.created_at", "asc")
        .first("c.id", "c.amount", "c.paid_at");
      if (mine) {
        await trx("vehicle_commission").where({ id: mine.id }).update({ amount: input.amount, paid_at: input.paidAt });
        await trx("bc_commission_entry")
          .where({ commission_id: mine.id })
          .update({ added_by: by.name, added_by_email: by.email, ...(input.note !== null ? { note: input.note } : {}) });
        return { id: mine.id as string, updated: { from: Number(mine.amount), fromPaidAt: null } };
      }
    }
    const [line] = await trx("vehicle_commission")
      .insert({
        vehicle_id: input.vehicleId,
        payment_id: null,
        commission_type: "bc_buyer",
        staff_id: foldName(input.person),
        amount: input.amount,
        eligible_at: null,
        paid_at: input.paidAt,
      })
      .returning(["id"]);
    await trx("bc_commission_entry").insert({ commission_id: line.id, added_by: by.name, added_by_email: by.email, note: input.note });
    return { id: line.id as string, updated: null };
  });
}

// Only a line typed in by hand can be removed here; uploaded lines belong to the sheet.
export async function removeBcEntry(commissionId: string): Promise<boolean> {
  await ensureBcEntryTable();
  const entry = await db("bc_commission_entry").where({ commission_id: commissionId }).first();
  if (!entry) return false;
  const n = await db("vehicle_commission").where({ id: commissionId, commission_type: "bc_buyer" }).whereNull("payment_id").del();
  return n > 0;
}

// Buy Center lines on cars not sold yet: not on the board (it counts sold cars) but due in Payroll once the car is paid
// for. Listed on the Buy Center page so a line typed in by mistake can be found and removed (Michael 2026-12-15).
export async function unsoldBcLines() {
  const rows = await db("vehicle_commission as vc")
    .join("vehicle as v", "v.id", "vc.vehicle_id")
    .leftJoin("bc_commission_entry as e", "e.commission_id", "vc.id")
    .where("vc.commission_type", "bc_buyer")
    .whereNull("v.sale_date")
    .orderBy([{ column: "v.purchase_date", order: "desc" }, { column: "vc.created_at", order: "desc" }])
    .limit(5000)
    .select("vc.id", "vc.staff_id", "vc.amount", "vc.paid_at", "vc.payment_id", "v.id as vehicle_id", "v.vin", "v.stock_number", "v.channel", "v.purchase_date", "v.paid_for_at", "e.added_by", "e.note", "e.created_at as added_at");
  const day = (d: unknown) => (d ? new Date(d as string).toISOString().slice(0, 10) : null);
  return rows.map((r: any) => ({
    id: r.id,
    person: r.staff_id,
    amount: Number(r.amount),
    paid_at: day(r.paid_at) ?? (r.payment_id ? "paid" : null),
    vehicle_id: r.vehicle_id,
    vin: r.vin,
    stock_number: r.stock_number,
    channel: r.channel,
    purchase_date: day(r.purchase_date),
    paid_for: !!r.paid_for_at,
    added_by: r.added_by ?? null,
    note: r.note ?? null,
    added_at: r.added_at ? new Date(r.added_at).toISOString() : null,
  }));
}
