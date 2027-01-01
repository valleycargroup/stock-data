import { parseSheet } from "../csvSheet";
import type { Knex } from "knex";
import db from "../db";
import { baseVin, carMatcher } from "../vin";
import { foldName } from "../nameFold";
import { dateOf, ensurePayrollSheetTables, lastSheetUploads, logSheetUpload, money, normalizeRow, text } from "./sheetTables";
import type { ReportLine } from "../importReport";
import { layTypedPayments, liftTypedPayments } from "./commissionPayments";

// a cell with something in it that the reader turns into nothing (for the import report)
const unreadableDate = (v: string | undefined) => !!text(v) && !dateOf(v);
const unreadableMoney = (v: string | undefined) => !!text(v) && money(v) === null;
const hasAnything = (r: Record<string, string>) => Object.values(r).some((v) => !!text(v));

// payroll package (2026-12-04): THE PAYROLL PACKET, the cheques as they actually went out (Darren's part4c
// renderPayPacket and part2_engine "THE PAYROLL PACKET, half one / half two").
//
//   Darren, 16 Sep 2026: "I'm about to give you all the payrolls, so are you ready for that so we can load them in
//   here? And they're marked paid?"
//
// The pay run is computed: who is OWED, from the gates. The packet is the other half: what was signed and handed
// out. They are kept apart on purpose; where they disagree it is shown, not hidden.
//
// BC_PAID (half one): cheque number and pay date per Buy Center commission line, off the signed pay sheets. A
// SECOND SOURCE FILLS A BLANK AND NEVER OVERWRITES A KEYED VALUE: a line that already has a paid date (from the
// BUY_CENTER_COMM sheet, a run closed here, or typed by a person) is left alone, and a different date or cheque is
// reported as a clash. Matching is car + person + amount, because one car pays two or three people different
// amounts on the same run (NC021106 pays Holden Huck $125 and Trever Ostrander $200). The car is found by VIN
// first, then stock number (lib/vin.ts carMatcher); a stock number that could be more than one car is left
// unmatched. A line the commission file has not got yet is listed (an "orphan"), never invented.
//
// PAYROLL (half two): one row per cheque. A run is one pay date within one channel. Cheque = base + commission +
// other. HOURS CARRY NO DOLLARS: the sheets show hours and no rate, so hourly wages are shown as hours and are not
// in any total.

// ------------------------------------------------------------------------------------------- BC_PAID

export interface BcPaidResult {
  rawRows: number;
  kept: number;
  skipped: number; // no stock / VIN, no person, or no date paid
  carsFound: number;
  notInBook: number;
  ambiguous: number;
  filled: number; // open commission lines given their cheque number and paid date
  already: number; // the line already had the same date (and cheque)
  clash: number; // the line is keyed differently: left alone, reported
  orphan: number; // paid on the packet, not on the commission file yet
  replaced: number;
  // what the upload did not take, and why (lib/importReport.ts); not kept in the upload log
  report?: ReportLine[];
}

export async function ingestBcPaidCsv(csvText: string, opts: { q?: Knex | Knex.Transaction; by?: string | null; fileName?: string | null } = {}): Promise<BcPaidResult> {
  const q = opts.q ?? db;
  await ensurePayrollSheetTables();
  const raw: Record<string, string>[] = parseSheet(csvText, { columns: true, shortRows: "blank" });
  const rows = raw.map(normalizeRow);
  const matcher = await carMatcher(q);
  const out: Record<string, unknown>[] = [];
  let skipped = 0, carsFound = 0, notInBook = 0, ambiguous = 0;
  const report: ReportLine[] = [];
  rows.forEach((r, i) => {
    const stock = text(r["STOCK"]);
    const vin = text(r["VIN"]);
    const personRaw = text(r["COMMISSIONS"] ?? r["PERSON"]);
    const datePaid = dateOf(r["DATE PAID"]);
    const line = { rowNumber: i + 2, vin: vin ? vin.toUpperCase() : null, stock: stock ? stock.toUpperCase() : null, bookValue: null };
    if ((!stock && !vin) || !personRaw || !datePaid) {
      if (hasAnything(r)) {
        const [column, sheetValue, reason] =
          !stock && !vin
            ? ["STOCK / VIN", null, "No STOCK or VIN: a paid line is matched to its car by one of them."]
            : !personRaw
              ? ["COMMISSIONS", null, "No person (COMMISSIONS): a paid line belongs to the person paid."]
              : unreadableDate(r["DATE PAID"])
                ? ["DATE PAID", text(r["DATE PAID"]), "Not a date the upload can read, so the paid line was not taken."]
                : ["DATE PAID", null, "No DATE PAID: a paid line needs the day it was paid."];
        report.push({ ...line, kind: "skipped", column, sheetValue, reason });
      }
      return void skipped++;
    }
    if (unreadableMoney(r["AMOUNT"])) report.push({ ...line, kind: "unreadable", column: "AMOUNT", sheetValue: text(r["AMOUNT"]), reason: "Not an amount the upload can read, so it was taken as $0 and the line can't match a commission." });
    const m = matcher.match({ vin, stock });
    let status: string | null = null;
    if (m.id) carsFound++;
    else if ("why" in m && m.why === "ambiguous") {
      ambiguous++;
      status = "ambiguous";
      report.push({ ...line, kind: "unmatched", column: stock ? "STOCK" : "VIN", sheetValue: line.stock ?? line.vin, reason: "More than one car in the book could be this stock number, so the paid line was not given to any of them." });
    } else {
      notInBook++;
      status = "not_in_book";
      report.push({ ...line, kind: "unmatched", column: vin ? "VIN" : "STOCK", sheetValue: line.vin ?? line.stock, reason: "No car in the book has this VIN or stock number; the paid line is kept but pays no commission line until the car is added or corrected." });
    }
    out.push({
      row_no: i + 1,
      stock: stock ? stock.toUpperCase() : null,
      vin: vin ? vin.toUpperCase() : null,
      person: foldName(personRaw),
      person_raw: personRaw,
      amount: money(r["AMOUNT"]) ?? 0,
      check_number: text(r["CHECK #"]),
      date_paid: datePaid,
      vendor: text(r["VENDOR"]),
      source: text(r["SOURCE"]),
      vehicle_text: text(r["VEHICLE"]),
      vehicle_id: m.id ?? null,
      matched_by: m.id ? m.by : null,
      status,
    });
  });
  const replaced = await q("bc_paid_row").del();
  for (let i = 0; i < out.length; i += 500) await q("bc_paid_row").insert(out.slice(i, i + 500));
  const applied = await applyBcPaid(q);
  const result: BcPaidResult = { rawRows: rows.length, kept: out.length, skipped, carsFound, notInBook, ambiguous, ...applied, replaced };
  await logSheetUpload(q, "BC_PAID", opts.fileName ?? null, rows.length, result, opts.by ?? null);
  // after laying the lines over the commission: a line keyed differently was left alone; a car with no matching
  // commission line (car, person, amount) is not paid against anything yet
  const after: { row_no: number; stock: string | null; vin: string | null; person_raw: string | null; amount: string; date_paid: string; check_number: string | null; status: string; line_paid_at: string | null; line_check: string | null }[] = await q("bc_paid_row")
    .whereIn("status", ["clash", "orphan"])
    .orderBy("row_no")
    .select("row_no", "stock", "vin", "person_raw", "amount", db.raw("to_char(date_paid, 'YYYY-MM-DD') as date_paid"), "check_number", "status", db.raw("to_char(line_paid_at, 'YYYY-MM-DD') as line_paid_at"), "line_check");
  for (const a of after) {
    const who = `${a.person_raw ?? "the person"}, ${Number(a.amount).toFixed(2)}`;
    if (a.status === "clash") {
      report.push({
        kind: "kept",
        rowNumber: a.row_no + 1,
        vin: a.vin,
        stock: a.stock,
        column: "DATE PAID",
        sheetValue: [a.date_paid, a.check_number && `check ${a.check_number}`].filter(Boolean).join(", "),
        bookValue: [a.line_paid_at, a.line_check && `check ${a.line_check}`].filter(Boolean).join(", ") || null,
        reason: `The commission line for ${who} is already marked paid differently; it was left as it is.`,
      });
    } else {
      report.push({
        kind: "unmatched",
        rowNumber: a.row_no + 1,
        vin: a.vin,
        stock: a.stock,
        column: "COMMISSIONS / AMOUNT",
        sheetValue: who,
        bookValue: null,
        reason: "The car is in the book but has no Buy Center commission line for this person and amount yet, so nothing was marked paid.",
      });
    }
  }
  return { ...result, report };
}

/**
 * Lays the BC_PAID rows over the Buy Center commission lines. Idempotent: the fills it made last time are taken
 * back first, so it can run after every BC_PAID upload and after every BUY_CENTER_COMM upload (which replaces the
 * commission lines and with them the fills).
 */
export async function applyBcPaid(q: Knex | Knex.Transaction = db, report: ReportLine[] = []): Promise<{ filled: number; already: number; clash: number; orphan: number }> {
  // what a person typed on Payroll > Sheet view comes off, the sheets are matched, and it goes back on top
  await liftTypedPayments(q, ["bc_buyer"]);
  try {
    const counts = await fillFromBcPaid(q);
    await layTypedPayments(q, ["bc_buyer"], report);
    return counts;
  } catch (e) {
    if (q === db) await layTypedPayments(q, ["bc_buyer"]).catch(() => {}); // a transaction puts itself back
    throw e;
  }
}

async function fillFromBcPaid(q: Knex | Knex.Transaction): Promise<{ filled: number; already: number; clash: number; orphan: number }> {
  await ensurePayrollSheetTables();
  await q("vehicle_commission").where({ paid_from: "BC_PAID" }).update({ paid_at: null, check_number: null, paid_from: null });
  const pkt: { id: string; vehicle_id: string | null; person: string; amount: string; check_number: string | null; date_paid: string; status: string | null }[] = await q("bc_paid_row")
    .orderBy("row_no")
    .select("id", "vehicle_id", "person", "amount", "check_number", db.raw("to_char(date_paid, 'YYYY-MM-DD') as date_paid"), "status");
  const counts = { filled: 0, already: 0, clash: 0, orphan: 0 };
  if (!pkt.length) return counts;

  const lines: { id: string; vin: string; staff_id: string; amount: string; paid_at: string | null; check_number: string | null }[] = await q("vehicle_commission as c")
    .join("vehicle as v", "v.id", "c.vehicle_id")
    .where("c.commission_type", "bc_buyer")
    .select("c.id", "v.vin", "c.staff_id", "c.amount", db.raw("to_char(c.paid_at, 'YYYY-MM-DD') as paid_at"), "c.check_number");
  const cars: { id: string; vin: string }[] = await q("vehicle").whereIn("id", pkt.filter((p) => p.vehicle_id).map((p) => p.vehicle_id as string)).select("id", "vin");
  const vinOf = new Map(cars.map((c) => [c.id, c.vin]));
  const key = (vin: string, who: string, amt: number) => `${baseVin(vin)}|${foldName(who)}|${Math.round(amt * 100)}`;
  const ix = new Map<string, typeof lines>();
  for (const l of lines) {
    const k = key(l.vin, l.staff_id, Number(l.amount));
    const list = ix.get(k);
    if (list) list.push(l);
    else ix.set(k, [l]);
  }

  const used = new Set<string>();
  for (const p of pkt) {
    if (!p.vehicle_id) continue; // not_in_book / ambiguous, set at upload
    const hits = (ix.get(key(vinOf.get(p.vehicle_id) ?? "", p.person, Number(p.amount))) ?? []).filter((l) => !used.has(l.id));
    const open = hits.find((l) => !l.paid_at);
    const keyed = hits.find((l) => !!l.paid_at);
    let status: string;
    let line: (typeof lines)[number] | undefined;
    if (open) {
      line = open;
      status = "filled";
      await q("vehicle_commission").where({ id: open.id }).whereNull("paid_at").update({ paid_at: p.date_paid, check_number: p.check_number, paid_from: "BC_PAID" });
      open.paid_at = p.date_paid;
      open.check_number = p.check_number;
    } else if (keyed) {
      line = keyed;
      const differs = keyed.paid_at !== p.date_paid || (!!keyed.check_number && !!p.check_number && keyed.check_number !== p.check_number);
      status = differs ? "clash" : "already";
    } else status = "orphan";
    if (line) used.add(line.id);
    counts[status as keyof typeof counts]++;
    await q("bc_paid_row").where({ id: p.id }).update({ status, commission_id: line?.id ?? null, line_paid_at: line?.paid_at ?? null, line_check: line?.check_number ?? null });
  }
  return counts;
}

// ------------------------------------------------------------------------------------------- PAYROLL

export interface PayrollPacketResult {
  rawRows: number;
  cheques: number;
  skipped: number; // no person
  runs: number;
  cash: number;
  hourly: number;
  zero: number;
  gaps: number[];
  replaced: number;
  // what the upload did not take, and why (lib/importReport.ts); not kept in the upload log
  report?: ReportLine[];
}

export async function ingestPayrollCsv(csvText: string, opts: { q?: Knex | Knex.Transaction; by?: string | null; fileName?: string | null } = {}): Promise<PayrollPacketResult> {
  const q = opts.q ?? db;
  await ensurePayrollSheetTables();
  const raw: Record<string, string>[] = parseSheet(csvText, { columns: true, shortRows: "blank" });
  const rows = raw.map(normalizeRow);
  const out: Record<string, unknown>[] = [];
  let skipped = 0;
  const report: ReportLine[] = [];
  rows.forEach((r, i) => {
    const personRaw = text(r["PERSON"]);
    const person = personRaw ? foldName(personRaw) : "";
    const line = { rowNumber: i + 2, vin: null, stock: null, bookValue: null };
    if (!person) {
      if (hasAnything(r)) report.push({ ...line, kind: "skipped", column: "PERSON", sheetValue: personRaw, reason: personRaw ? "The PERSON could not be read as a name." : "No PERSON: a cheque belongs to the person paid." });
      return void skipped++;
    }
    if (unreadableDate(r["PAY DATE"])) report.push({ ...line, kind: "unreadable", column: "PAY DATE", sheetValue: text(r["PAY DATE"]), reason: `Not a date the upload can read, so ${personRaw}'s cheque has no pay date and belongs to no run.` });
    for (const col of ["BASE", "COMMISSION", "OTHER", "HOURS", "OT", "HOLIDAY"]) {
      if (unreadableMoney(r[col])) report.push({ ...line, kind: "unreadable", column: col, sheetValue: text(r[col]), reason: `Not a number the upload can read, so it was taken as blank on ${personRaw}'s cheque.` });
    }
    out.push({
      row_no: i + 1,
      pay_date: dateOf(r["PAY DATE"]),
      check_number: text(r["CHECK #"]),
      entity: text(r["ENTITY"])?.toUpperCase() ?? null,
      person,
      person_raw: personRaw,
      channel: (text(r["CHANNEL"]) ?? "BUY CENTER").toUpperCase(),
      base: money(r["BASE"]),
      commission: money(r["COMMISSION"]),
      other: money(r["OTHER"]),
      other_note: text(r["OTHER NOTE"]),
      hours: money(r["HOURS"]),
      ot: money(r["OT"]),
      holiday: money(r["HOLIDAY"]),
      hourly: !!text(r["HOURS"]) || !!text(r["OT"]) || !!text(r["HOLIDAY"]),
      note: text(r["NOTE"]),
    });
  });
  const replaced = await q("payroll_packet_row").del();
  for (let i = 0; i < out.length; i += 500) await q("payroll_packet_row").insert(out.slice(i, i + 500));
  const packet = await buildPacket(q);
  const result: PayrollPacketResult = {
    rawRows: rows.length,
    cheques: out.length,
    skipped,
    runs: packet.runs.length,
    cash: packet.cash,
    hourly: packet.runs.reduce((s, r) => s + r.hourly, 0),
    zero: packet.zero.length,
    gaps: packet.gaps,
    replaced,
  };
  await logSheetUpload(q, "PAYROLL", opts.fileName ?? null, rows.length, result, opts.by ?? null);
  return { ...result, report };
}

// ------------------------------------------------------------------------------------------- the packet page

export interface PacketLine {
  stock: string | null;
  vin: string | null;
  vehicle: string | null; // the packet's own VEHICLE text (what the car is, for one the book has not got yet)
  in_book: boolean;
  check_number: string | null;
  paid: string | null;
  vendor: string | null;
  amount: number;
  from_packet_only: boolean; // an orphan: paid on the packet, not on the commission file yet
}

export interface PacketCheque {
  check_number: string | null;
  person: string;
  person_raw: string | null;
  entity: string | null;
  base: number;
  commission: number;
  other: number;
  other_note: string | null;
  cheque: number;
  hourly: boolean;
  hours: number | null;
  ot: number | null;
  holiday: number | null;
  note: string | null;
  lines: PacketLine[]; // the commission lines behind the figure, so the number opens
  lines_total: number;
}

export interface PacketRun {
  key: string;
  pay_date: string | null;
  channel: string;
  cheques: PacketCheque[];
  base: number;
  commission: number;
  other: number;
  cash: number;
  hourly: number;
}

export interface PayrollPacket {
  runs: PacketRun[];
  cash: number;
  gaps: number[]; // cheque numbers inside the packet's range that are not in it
  zero: { person: string; pay_date: string | null; check_number: string | null; note: string | null }[];
  bc_paid: { rows: number; filled: number; already: number; clash: number; orphan: number; not_in_book: number; ambiguous: number };
  orphans: { stock: string | null; person: string; amount: number; date_paid: string | null; vehicle_text: string | null }[];
  clashes: { stock: string | null; person: string; amount: number; packet_date: string | null; packet_check: string | null; line_date: string | null; line_check: string | null }[];
  uploads: Awaited<ReturnType<typeof lastSheetUploads>>;
}

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const r2 = (v: number) => Math.round(v * 100) / 100;

export async function buildPacket(q: Knex | Knex.Transaction = db): Promise<PayrollPacket> {
  await ensurePayrollSheetTables();
  const rows = await q("payroll_packet_row").orderBy("row_no").select("*", db.raw("to_char(pay_date, 'YYYY-MM-DD') as pay_day"));
  const bc = await q("bc_paid_row as b")
    .leftJoin("vehicle as v", "v.id", "b.vehicle_id")
    .orderBy("b.row_no")
    .select("b.*", db.raw("to_char(b.date_paid, 'YYYY-MM-DD') as paid_day"), db.raw("to_char(b.line_paid_at, 'YYYY-MM-DD') as line_day"), "v.stock_number as book_stock", "v.vin as book_vin");
  // the Buy Center commission lines paid on each date, per person (the book's lines, after BC_PAID filled them)
  const paidLines = await q("vehicle_commission as c")
    .join("vehicle as v", "v.id", "c.vehicle_id")
    .where("c.commission_type", "bc_buyer")
    .whereNotNull("c.paid_at")
    .select("c.staff_id", "c.amount", "c.check_number", db.raw("to_char(c.paid_at, 'YYYY-MM-DD') as paid_day"), "v.stock_number", "v.vin");

  const linesFor = (person: string, day: string | null): PacketLine[] => {
    if (!day) return [];
    const fromBook: PacketLine[] = paidLines
      .filter((l: { staff_id: string; paid_day: string }) => l.paid_day === day && foldName(l.staff_id) === person)
      .map((l: Record<string, unknown>) => ({ stock: (l.stock_number as string) ?? null, vin: (l.vin as string) ?? null, vehicle: null, in_book: true, check_number: (l.check_number as string) ?? null, paid: day, vendor: null, amount: n(l.amount), from_packet_only: false }));
    const orphans: PacketLine[] = bc
      .filter((b: Record<string, unknown>) => b.paid_day === day && b.person === person && (b.status === "orphan" || b.status === "not_in_book" || b.status === "ambiguous"))
      .map((b: Record<string, unknown>) => ({
        stock: (b.stock as string) ?? (b.book_stock as string) ?? null,
        vin: (b.book_vin as string) ?? (b.vin as string) ?? null,
        vehicle: (b.vehicle_text as string) ?? null,
        in_book: !!b.vehicle_id,
        check_number: (b.check_number as string) ?? null,
        paid: day,
        vendor: (b.vendor as string) ?? null,
        amount: n(b.amount),
        from_packet_only: true,
      }));
    return [...fromBook, ...orphans].sort((a, b) => b.amount - a.amount);
  };

  const groups = new Map<string, PacketRun>();
  const zero: PayrollPacket["zero"] = [];
  const chequeNos: number[] = [];
  for (const r of rows) {
    const day: string | null = r.pay_day ?? null;
    const key = `${day ?? "no date"} · ${r.channel}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, pay_date: day, channel: r.channel, cheques: [], base: 0, commission: 0, other: 0, cash: 0, hourly: 0 };
      groups.set(key, g);
    }
    const base = n(r.base), comm = n(r.commission), other = n(r.other);
    const lines = linesFor(r.person, day);
    g.cheques.push({
      check_number: r.check_number,
      person: r.person,
      person_raw: r.person_raw,
      entity: r.entity,
      base,
      commission: comm,
      other,
      other_note: r.other_note,
      cheque: r2(base + comm + other),
      hourly: !!r.hourly,
      hours: r.hours === null ? null : Number(r.hours),
      ot: r.ot === null ? null : Number(r.ot),
      holiday: r.holiday === null ? null : Number(r.holiday),
      note: r.note,
      lines,
      lines_total: r2(lines.reduce((s, l) => s + l.amount, 0)),
    });
    g.base += base;
    g.commission += comm;
    g.other += other;
    g.cash += base + comm + other;
    if (r.hourly) g.hourly++;
    const no = parseInt(String(r.check_number ?? ""), 10);
    if (no > 0) chequeNos.push(no);
    // a cheque with no money on it at all: worth a look, never an error
    if (!base && !comm && !other && !n(r.hours) && !n(r.ot) && !n(r.holiday)) zero.push({ person: r.person, pay_date: day, check_number: r.check_number, note: r.note });
  }
  const runs = Array.from(groups.values())
    .map((g) => ({ ...g, base: r2(g.base), commission: r2(g.commission), other: r2(g.other), cash: r2(g.cash), cheques: g.cheques.sort((a, b) => b.cheque - a.cheque) }))
    .sort((a, b) => (b.pay_date ?? "").localeCompare(a.pay_date ?? ""));

  // cheque numbers that ought to be in the packet and are not
  const gaps: number[] = [];
  if (chequeNos.length >= 2) {
    const have = new Set(chequeNos);
    const lo = Math.min(...chequeNos), hi = Math.max(...chequeNos);
    if (hi - lo < 5000) for (let i = lo; i <= hi; i++) if (!have.has(i)) gaps.push(i);
  }

  const count = (s: string) => bc.filter((b: { status: string | null }) => b.status === s).length;
  return {
    runs,
    cash: r2(runs.reduce((s, r) => s + r.cash, 0)),
    gaps,
    zero,
    bc_paid: { rows: bc.length, filled: count("filled"), already: count("already"), clash: count("clash"), orphan: count("orphan"), not_in_book: count("not_in_book"), ambiguous: count("ambiguous") },
    orphans: bc
      .filter((b: { status: string | null }) => b.status === "orphan" || b.status === "not_in_book" || b.status === "ambiguous")
      .map((b: Record<string, unknown>) => ({ stock: (b.stock as string) ?? null, person: b.person as string, amount: n(b.amount), date_paid: (b.paid_day as string) ?? null, vehicle_text: (b.vehicle_text as string) ?? null })),
    clashes: bc
      .filter((b: { status: string | null }) => b.status === "clash")
      .map((b: Record<string, unknown>) => ({ stock: (b.stock as string) ?? null, person: b.person as string, amount: n(b.amount), packet_date: (b.paid_day as string) ?? null, packet_check: (b.check_number as string) ?? null, line_date: (b.line_day as string) ?? null, line_check: (b.line_check as string) ?? null })),
    uploads: await lastSheetUploads(q),
  };
}
