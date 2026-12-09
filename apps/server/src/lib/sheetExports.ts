import db from "./db";
import { loadBookCars } from "./dashboardPanels";
import { ensureCostSetAsideTable } from "./fleetCommandCosts";
import { ensureBcEntryTable } from "./buyCenter";
import { ensureD2dBookColumns } from "./d2dBook";
import { ensureDrivewayRegisterColumns, ensureTitleFeedColumns } from "./titleBook";
import { ensureDealerChaseNotes } from "./dealerStatements";
import { ensureLeadSourceTable } from "./rulesBook";
import { ensureRepColumns } from "./reps";
import { allTitleNotes } from "./titleNotes";
import { deliveredRegisterRows } from "./deliveredRegister";
import { ensureBankAccountTables, ensureCfasTables, ensureVehicleAuditColumns, ensureVehiclePayrollColumns, ensureVehicleSoldToColumn } from "./schema";
import { ensurePayrollSheetTables, ensureRetailColumns } from "./payroll/sheetTables";
import { collectedRules } from "./payroll/chgCollected";
import { RETAIL_SHEET_COLUMNS, ensureVehicleRetailColumns } from "./retailLeg";
// dashboard-d2d package (2026-12-04)
import { ADJ_RULES_HEADERS, adjRuleRows } from "./adjustments";
import { D2D_COST_SHEETS, GOODWILL_HEADERS, costLineRows, registerRows } from "./d2dExtras";

// Every sheet Stock Data takes in can be taken out again in the same shape (Michael, 2026-12-02): one export per
// upload, with the sheet's own tab name and column headings, so a file exported here can be opened in a
// spreadsheet, worked on and uploaded again through its own Import button.
//
// What is in an export is the book as Stock Data has it now: the cars, costs and deals the CRM, Fleet Command and
// the Auction sent, as well as what came from earlier uploads and what people typed. Only the columns Stock Data
// keeps are there (Darren's sheets have more columns that no upload reads).
//
// Uploading an export again changes nothing it shouldn't:
//   - rows that came from an app carry SOURCE = FLEET COMMAND / AUCTION / APP, or TYPED IN STOCK DATA for a Buy
//     Center commission added by hand, and the uploads skip those rows (the app, or the person, keeps them);
//   - the STOCK_DATA file carries the car's CHANNEL, which the upload uses when it is a channel in Book setup;
//   - the "who wins" rule still applies, so a figure an app or a person set stays as it is (lib/vehicleChanges.ts).
//
// Who can export is a permission per sheet (lib/permissions.ts, "Export …"), given to groups or people in
// Settings > Access. Tech Support always has them; nobody else does until it is given.

export const APP_SOURCES = ["FLEET COMMAND", "AUCTION", "APP", "TYPED IN STOCK DATA"];
/** True for an exported row an upload must leave alone (it came from an app or was typed in Stock Data). */
export const fromAppRow = (row: Record<string, string | undefined>) => APP_SOURCES.includes(String(row["SOURCE"] ?? "").trim().toUpperCase());

type Cell = string | number | boolean | Date | null | undefined;

export interface SheetExport {
  key: string;
  tab: string; // Darren's tab name, used for the file name
  permission: string;
  page: string; // the tab the Export button is on
  headers: string[];
  rows: () => Promise<Cell[][]>;
}

// ---------------------------------------------------------------- formatting (what the uploads read back)

const pad = (n: number) => String(n).padStart(2, "0");
// The calendar day of a value read from the database. A `date` column comes back as local midnight; a
// timestamptz the uploads filled with a bare date (commission paid dates) is UTC midnight, which in Phoenix is
// the evening before, so that one is read in UTC.
function dayOf(d: Date): string {
  const utcMidnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
  return utcMidnight
    ? `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
    : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// M/D/YYYY, as in Darren's sheets; every upload reads it back (new Date("9/30/2026"))
function dateCell(v: Cell): string {
  if (v === null || v === undefined || v === "") return "";
  const s = v instanceof Date ? dayOf(v) : String(v).slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : String(v);
}
function moneyCell(v: Cell): string {
  if (v === null || v === undefined || v === "") return "";
  const n = Number(v);
  return Number.isFinite(n) ? (Math.round(n * 100) / 100).toFixed(2) : "";
}
const text = (v: Cell) => (v === null || v === undefined ? "" : String(v));
const yes = (v: Cell) => (v ? "YES" : "");

function csvField(v: Cell): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The sheet as CSV text (no byte-order mark: the uploads read the first heading as written). */
export function toCsv(headers: string[], rows: Cell[][]): string {
  return [headers, ...rows].map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- the sheets

async function stockDataRows(): Promise<Cell[][]> {
  await Promise.all([ensureVehicleSoldToColumn(), ensureVehiclePayrollColumns(), ensureVehicleAuditColumns(), ensureRepColumns(), ensureVehicleRetailColumns(), ensureRetailColumns()]);
  const [cars, rows, comms] = await Promise.all([
    loadBookCars(),
    db("vehicle").orderBy("purchase_date", "asc").orderBy("vin", "asc"),
    db("vehicle_commission").whereIn("commission_type", ["wholesale_buyer", "wholesale_seller", "bc_buyer"]).select("vehicle_id", "commission_type", "amount", "paid_at"),
  ]);
  const book = new Map(cars.map((c) => [c.id, c]));
  const commBy = new Map<string, { buyer?: { amount: number; paid: unknown }; seller?: { amount: number; paid: unknown }; all: number }>();
  for (const c of comms) {
    const e = commBy.get(c.vehicle_id) || { all: 0 };
    e.all += Number(c.amount) || 0;
    if (c.commission_type === "wholesale_buyer") e.buyer = { amount: Number(c.amount), paid: c.paid_at };
    if (c.commission_type === "wholesale_seller") e.seller = { amount: Number(c.amount), paid: c.paid_at };
    commBy.set(c.vehicle_id, e);
  }
  return rows.map((v) => {
    const b = book.get(v.id);
    const c = commBy.get(v.id);
    const gross = b?.gross ?? null;
    return [
      v.vin, v.stock_number, v.location, v.channel, v.origin, v.from_raw, v.fleet_bc_raw,
      dateCell(v.purchase_date), moneyCell(v.purchase_price), moneyCell(v.pack_amount),
      dateCell(v.sale_date), moneyCell(v.sale_price), v.sold_to, moneyCell(v.buy_fee),
      dateCell(v.delivered_at), dateCell(v.dealer_paid_at), dateCell(v.paid_for_at),
      yes(v.cfas_flag), dateCell(v.cfas_funded_at), v.cfas_how,
      moneyCell(b?.cost), moneyCell(gross), gross === null ? "" : moneyCell(gross - (c?.all ?? 0)),
      v.buyer_rep, v.seller_rep,
      moneyCell(c?.buyer?.amount), dateCell(c?.buyer?.paid as Cell), moneyCell(c?.seller?.amount), dateCell(c?.seller?.paid as Cell),
      dateCell(v.grounded_at), dateCell(v.kicked_at), dateCell(v.title_sent_at),
      dateCell(v.funded_at), // payroll package (2026-12-04)
      // dashboard-d2d package (2026-12-04): the retail second leg (lib/retailLeg.ts)
      ...RETAIL_SHEET_COLUMNS.map((c) => moneyCell(v[c.column])),
    ];
  });
}

// One cost-line sheet: the lines in the book plus the sheet's lines set aside for Fleet Command (they are the sheet's own).
function costRows(costType: string, kicked: boolean) {
  return async (): Promise<Cell[][]> => {
    await ensureCostSetAsideTable();
    const pick = (t: string) => {
      const q = db(`${t} as l`).join("vehicle as v", "v.id", "l.vehicle_id").where("l.cost_type", costType)
        .select("v.stock_number", "v.vin", "l.line_date", "l.vendor", "l.invoice_number", "l.description", "l.amount", "l.check_number", "l.paid_date", "l.source_event_id");
      if (costType === "other") q.where("l.description", kicked ? "like" : "not like", "[KICKED]%");
      return q;
    };
    const lines = [...(await pick("vehicle_cost_line")), ...(await pick("vehicle_cost_line_set_aside"))]
      .sort((a, b) => String(a.line_date ?? "").localeCompare(String(b.line_date ?? "")) || String(a.stock_number ?? "").localeCompare(String(b.stock_number ?? "")));
    return lines.map((l) => [
      l.stock_number, l.vin, dateCell(l.line_date), l.vendor, l.invoice_number,
      kicked ? String(l.description ?? "").replace(/^\[KICKED\]\s*/, "") : l.description,
      moneyCell(l.amount), l.check_number, dateCell(l.paid_date),
      !l.source_event_id ? "" : String(l.source_event_id).startsWith("fc:") ? "FLEET COMMAND" : "APP",
    ]);
  };
}
const COST_HEADERS = (descCol: string) => ["STOCK", "VIN", "DATE", "VENDOR", "INVOICE #", descCol, "AMOUNT", "CHECK #", "PAID DATE", "SOURCE"];

async function buyCenterCommRows(): Promise<Cell[][]> {
  await ensureBcEntryTable();
  await ensurePayrollSheetTables();
  const lines = await db("vehicle_commission as c")
    .join("vehicle as v", "v.id", "c.vehicle_id")
    .leftJoin("bc_commission_entry as e", "e.commission_id", "c.id")
    .where("c.commission_type", "bc_buyer")
    .orderBy("v.stock_number")
    .select("v.stock_number", "v.vin", "c.staff_id", "c.amount", "c.paid_at", "c.check_number", db.raw("e.commission_id is not null as typed"));
  // CHECK #: kept from the upload, or filled by the BC_PAID packet (payroll package, 2026-12-04)
  return lines.map((l) => [l.stock_number, l.vin, l.staff_id, moneyCell(l.amount), l.check_number ?? "", dateCell(l.paid_at), "", l.typed ? "TYPED IN STOCK DATA" : ""]);
}

async function d2dRows(): Promise<Cell[][]> {
  await ensureD2dBookColumns();
  const deals = await db("d2d_deal").orderBy("sale_date", "asc").orderBy("vin", "asc");
  return deals.map((d) => {
    const auction = !!d.auction_po_id || d.created_by === "auction feed";
    return [
      d.vin, d.stock_number, dateCell(d.enter_date), dateCell(d.sale_date), d.year, d.make, d.model,
      d.from_dealer || (auction ? d.seller : ""), d.sold_to, d.buyer_rep, d.seller_rep || (auction ? "" : d.seller),
      moneyCell(d.vehicle_price), moneyCell(d.sale_fee), moneyCell(d.buy_fee),
      moneyCell(d.charged_trans), moneyCell(d.in_trans), moneyCell(d.out_trans), moneyCell(d.trans_profit),
      moneyCell(d.goodwill), moneyCell(d.gross), moneyCell(d.net),
      moneyCell(d.buyer_comm), dateCell(d.buyer_comm_paid_at), moneyCell(d.seller_comm), dateCell(d.seller_comm_paid_at),
      dateCell(d.sale_paid_at), dateCell(d.kicked_at), auction ? "AUCTION" : "",
    ];
  });
}

async function vehiclesWhere(col: string) {
  await ensureTitleFeedColumns();
  return db("vehicle").whereNotNull(col).orderBy("vin");
}

async function drivewayRows(): Promise<Cell[][]> {
  await ensureDrivewayRegisterColumns();
  const rows = await db("driveway_register").orderBy("sold_date", "asc").orderBy("vin");
  return rows.map((r) => [
    r.vin, dateCell(r.sold_date), r.year, r.make, r.model, r.state, r.seller,
    r.marked_delivered ? "TRUE" : "FALSE", r.pickup_text || dateCell(r.pickup_date), r.note,
  ]);
}

async function cfasRows(table: string, cols: (r: Record<string, any>) => Cell[], order: string): Promise<Cell[][]> {
  await ensureCfasTables();
  return (await db(table).orderBy(order)).map(cols);
}

export const SHEETS: SheetExport[] = [
  {
    key: "stock_data",
    tab: "STOCK_DATA",
    permission: "vehicles.export_stock_data",
    page: "Vehicles",
    headers: [
      "VIN", "STOCK #", "LOCATION", "CHANNEL", "ORIGIN", "FROM", "FLEET BC", "ENTER DATE", "PURCHASE PRICE", "PACK",
      "SALE DATE", "SALE PRICE", "SOLD TO", "BUY FEE", "D-DELV", "SALE PAID DATE", "PAID FOR DATE", "CFAS", "CFAS PMT", "CHECK/WIRE",
      "TOTAL COST", "GROSS", "NET", "BUYER", "SELLER", "BUYER COMM", "BUYER COMM PD", "SELLER COMM", "SELLER COMM PD",
      "D.O.G.", "KICKED", "DATE TITLE SENT",
      "FUNDED DATE", // payroll package (2026-12-04): the retail gate, read back by the upload
      // dashboard-d2d package (2026-12-04)
      ...RETAIL_SHEET_COLUMNS.map((c) => c.heading),
    ],
    rows: stockDataRows,
  },
  { key: "buy_center_comm", tab: "BUY_CENTER_COMM", permission: "buy_center.export", page: "Buy Center", headers: ["STOCK", "VIN", "COMMISSIONS", "AMOUNT", "CHECK #", "DATE PAID", "VENDOR", "SOURCE"], rows: buyCenterCommRows },
  { key: "pdi", tab: "PDI", permission: "recon.export", page: "Recon", headers: COST_HEADERS("RECON"), rows: costRows("pdi", false) },
  { key: "retail_pdi", tab: "RETAIL_PDI", permission: "recon.export", page: "Recon", headers: COST_HEADERS("RECON"), rows: costRows("retail_pdi", false) },
  { key: "in_trans", tab: "IN_TRANS", permission: "transport.export", page: "Transport", headers: COST_HEADERS("TRANSPORT"), rows: costRows("transport_in", false) },
  { key: "out_trans", tab: "OUT_TRANS", permission: "transport.export", page: "Transport", headers: COST_HEADERS("TRANSPORT"), rows: costRows("transport_out", false) },
  { key: "kicked_trans", tab: "KICKED_TRANS", permission: "transport.export", page: "Transport", headers: COST_HEADERS("TRANSPORT"), rows: costRows("other", true) },
  {
    key: "check_status",
    tab: "CHECK_STATUS",
    permission: "dealers.export_check_status",
    page: "Dealers",
    headers: ["VIN", "SOLD TO", "CHECK STATUS"],
    rows: async () => {
      await ensureDealerChaseNotes();
      return (await db("dealer_chase_note").orderBy("vin")).map((n) => [n.vin, n.sold_to, n.note]);
    },
  },
  {
    key: "auction",
    tab: "AUCTION",
    permission: "d2d.export",
    page: "Dealer to Dealer",
    headers: [
      "VIN", "STOCK #", "ENTER DATE", "SALE DATE", "YEAR", "MAKE", "MODEL", "FROM", "SOLD TO", "BUYER", "SELLER",
      "VEHICLE PRICE", "SALE FEE", "BUY FEE", "CHARGED TRANS", "IN TRANS", "OUT TRANS", "TRANS PROFIT", "GOODWILL", "GROSS", "NET",
      "BUYER COMM", "BUYER COMM PD", "SELLER COMM", "SELLER COMM PD", "SALE PAID DATE", "KICKED", "SOURCE",
    ],
    rows: d2dRows,
  },
  {
    key: "titles_shipped",
    tab: "TITLES_SHIPPED",
    permission: "titles.export",
    page: "Titles",
    headers: ["VIN", "SHIPPED", "SOURCE", "TRACKING", "SHIPPED TO"],
    rows: async () => (await vehiclesWhere("title_shipped_at")).map((v) => [v.vin, dateCell(v.title_shipped_at), v.title_ship_source, v.title_ship_tracking, v.title_ship_to]),
  },
  {
    key: "title_present",
    tab: "TITLE_PRESENT",
    permission: "titles.export",
    page: "Titles",
    headers: ["VIN", "DATE", "SOURCE", "HELD AT", "VEHICLE AT"],
    rows: async () => (await vehiclesWhere("title_present_at")).map((v) => [v.vin, dateCell(v.title_present_at), v.title_present_source, v.title_present_held_at, v.title_present_vehicle_at]),
  },
  {
    key: "titles_in_house",
    tab: "TITLES_IN_HOUSE",
    permission: "titles.export",
    page: "Titles",
    headers: ["VIN", "TITLE", "STATE", "OWNER"],
    rows: async () => (await vehiclesWhere("title_number")).map((v) => [v.vin, v.title_number, v.title_state, v.title_cert_owner]),
  },
  {
    key: "driveway",
    tab: "DRIVEWAY",
    permission: "titles.export_driveway",
    page: "Titles",
    headers: ["VIN", "SOLD DATE", "YEAR", "MAKE", "MODEL", "STATE", "SELLER", "MARKED DELIVERED?", "PICKUP DATE", "NOTE"],
    rows: drivewayRows,
  },
  {
    key: "bank_accounts",
    tab: "BANK_ACCOUNTS",
    permission: "accounts.export",
    page: "Accounts",
    headers: ["ENTITY", "BANK", "ACCOUNT NAME", "PURPOSE", "LAST FOUR", "ACTIVE", "NOTE"],
    rows: async () => {
      await ensureBankAccountTables();
      return (await db("bank_account").orderBy("account_name")).map((a) => [a.entity, a.bank, a.account_name, a.purpose, a.last_four, a.active ? "YES" : "NO", a.note]);
    },
  },
  {
    key: "cfas_balances",
    tab: "CFAS_BALANCES",
    permission: "accounts.export",
    page: "Accounts",
    headers: ["DATE", "ACCOUNT", "BALANCE", "SOURCE"],
    rows: async () => {
      await ensureBankAccountTables();
      return (await db("cfas_balance").orderBy("balance_date").orderBy("account")).map((b) => [dateCell(b.balance_date), b.account, moneyCell(b.balance), b.source]);
    },
  },
  {
    key: "cfas_funded",
    tab: "CFAS_FUNDED",
    permission: "accounts.export",
    page: "Accounts",
    headers: ["STOCK", "VIN", "FUNDED DATE", "AMOUNT", "HOW", "FROM ACCOUNT", "SOURCE"],
    rows: () => cfasRows("cfas_funded", (r) => [r.stock_number, r.vin, dateCell(r.funded_date), moneyCell(r.amount), r.how, r.from_account, r.source], "funded_date"),
  },
  {
    key: "cfas_settled",
    tab: "CFAS_SETTLED",
    permission: "accounts.export",
    page: "Accounts",
    headers: ["STOCK", "VIN", "PAID DATE", "AMOUNT", "HOW", "SOURCE"],
    rows: () => cfasRows("cfas_settled", (r) => [r.stock_number, r.vin, dateCell(r.paid_date), moneyCell(r.amount), r.how, r.source], "paid_date"),
  },
  {
    key: "cfas_capital",
    tab: "CFAS_CAPITAL",
    permission: "accounts.export",
    page: "Accounts",
    headers: ["DATE", "AMOUNT", "ACCOUNT", "WHO", "NOTE"],
    rows: () => cfasRows("cfas_capital", (r) => [dateCell(r.capital_date), moneyCell(r.amount), r.account, r.who, r.note], "capital_date"),
  },
  {
    key: "lead_source",
    tab: "LEAD_SOURCE",
    permission: "rules.export_lead_sources",
    page: "Rules & Data Check",
    headers: ["VIN", "STOCK", "LEAD SOURCE", "CRM PURCHASE DATE", "BOOKER", "CRM BUYER"],
    rows: async () => {
      await ensureLeadSourceTable();
      return (await db("lead_source").orderBy("vin")).map((l) => [l.vin, l.stock_number, l.source, dateCell(l.crm_purchase_date), l.booker, l.crm_buyer]);
    },
  },
  // payroll package (2026-12-04): the three payroll sheets, as last uploaded (lib/payroll/sheetTables.ts)
  {
    key: "payroll",
    tab: "PAYROLL",
    permission: "payroll.export_payroll",
    page: "Payroll",
    headers: ["PAY DATE", "CHECK #", "ENTITY", "PERSON", "CHANNEL", "BASE", "COMMISSION", "OTHER", "OTHER NOTE", "HOURS", "OT", "HOLIDAY", "NOTE"],
    rows: async () => {
      await ensurePayrollSheetTables();
      return (await db("payroll_packet_row").orderBy("row_no")).map((r) => [
        dateCell(r.pay_date), r.check_number, r.entity, r.person_raw || r.person, r.channel, moneyCell(r.base), moneyCell(r.commission), moneyCell(r.other), r.other_note,
        r.hours === null ? "" : String(Number(r.hours)), r.ot === null ? "" : String(Number(r.ot)), r.holiday === null ? "" : String(Number(r.holiday)), r.note,
      ]);
    },
  },
  {
    key: "bc_paid",
    tab: "BC_PAID",
    permission: "payroll.export_bc_paid",
    page: "Payroll",
    headers: ["STOCK", "COMMISSIONS", "AMOUNT", "CHECK #", "DATE PAID", "VENDOR", "SOURCE", "VEHICLE", "VIN"],
    rows: async () => {
      await ensurePayrollSheetTables();
      return (await db("bc_paid_row").orderBy("row_no")).map((r) => [r.stock, r.person_raw || r.person, moneyCell(r.amount), r.check_number, dateCell(r.date_paid), r.vendor, r.source, r.vehicle_text, r.vin]);
    },
  },
  {
    key: "chg_collected",
    tab: "CHG_COLLECTED",
    permission: "payroll.export_chg_collected",
    page: "Payroll",
    headers: ["SCOPE", "THROUGH", "STOCK", "VIN", "WHO", "AMOUNT", "SOURCE"],
    rows: async () => (await collectedRules()).map((r) => [r.scope === "ALL" ? "ALL" : "", dateCell(r.through), r.stock, r.vin, r.who, moneyCell(r.amount), r.source]),
  },
  // dashboard-d2d package (2026-12-04)
  {
    key: "adj_rules",
    tab: "ADJ_RULES",
    permission: "rules.export_adj_rules",
    page: "Rules & Data Check",
    headers: ADJ_RULES_HEADERS,
    rows: async () =>
      (await adjRuleRows()).map((r) => [r.dealer, r.type, moneyCell(r.amount), r.against, moneyCell(r.when_buy_fee), dateCell(r.from_date), dateCell(r.to_date), r.note]),
  },
  {
    key: "goodwill",
    tab: "GOODWILL_TP_ASSISTANCE",
    permission: "d2d.export_goodwill",
    page: "Dealer to Dealer",
    headers: GOODWILL_HEADERS,
    rows: async () =>
      (await registerRows()).map((r) => [r.stock, r.vin, r.vehicle, r.type, moneyCell(r.amount), r.against, r.who, r.company, dateCell(r.date), dateCell(r.paid), r.note]),
  },
  // the four AUCTION_ tabs: Darren's own headings, with VIN added at the end; one permission for the four
  ...D2D_COST_SHEETS.map(
    (s): SheetExport => ({
      key: `auction_${s.kind}`,
      tab: s.tab,
      permission: "d2d.export_costs",
      page: "Dealer to Dealer",
      headers: s.headers,
      rows: async () =>
        (await costLineRows(s.kind)).map((l) => {
          const cell: Record<string, Cell> = {
            STOCK: l.stock, TRANSPORT: l.description, RECON: l.description, AMOUNT: moneyCell(l.amount), VENDOR: l.vendor,
            "CHECK #": l.check, DATE: dateCell(l.date), "INVOICE #": l.invoice, VIN: l.vin,
          };
          return s.headers.map((h) => cell[h]);
        }),
    }),
  ),
  // titles-dealers-reps package (2026-12-04)
  {
    // every title note kept (uploading it again adds nothing: each row is already there)
    key: "title_notes",
    tab: "TITLE_NOTES",
    permission: "titles.export_notes",
    page: "Titles",
    headers: ["VIN", "DATE", "SOURCE", "STATUS", "NOTE"],
    rows: async () => (await allTitleNotes()).map((n) => [n.vin, dateCell(n.note_date), n.source, n.status, n.note]),
  },
  {
    // the last DELIVERED upload as it was sent (a blank DELIVERED = delivered with no date)
    key: "delivered",
    tab: "DELIVERED",
    permission: "rules.export_delivered",
    page: "Rules & Data Check",
    headers: ["STOCK", "VIN", "DELIVERED", "SOURCE"],
    rows: async () => (await deliveredRegisterRows()).map((r) => [r.stock_number, r.vin, dateCell(r.delivered_date), r.source]),
  },
];

export const sheetByKey = (key: string) => SHEETS.find((s) => s.key === key);

export async function exportSheet(s: SheetExport): Promise<{ fileName: string; csv: string; rows: number }> {
  const rows = (await s.rows()).map((r) => r.map((c) => (typeof c === "boolean" ? (c ? "YES" : "") : text(c as Cell))));
  return { fileName: `${s.tab}.csv`, csv: toCsv(s.headers, rows), rows: rows.length };
}
