import { randomUUID } from "crypto";
import type { Knex } from "knex";
import { RETAIL_COLUMNS_SQL } from "./retailLeg";
import { ensureProposalTables } from "./proposals";
import { ADJ_RULE_TABLE_SQL } from "./adjustments";
import { CAR_ADJ_TABLE_SQL, D2D_COST_TABLE_SQL } from "./d2dExtras";

// TEST DATA SCENARIOS for the Testing tab (Tech Support only, never in production: lib/testData.ts holds
// the switch, the recording and the clear). Each scenario creates a small, fixed set of rows, clearly marked
// as test data, so a test case can say exactly what the tester should see.
//
// HOW TEST DATA IS MARKED
//   - Every VIN starts with TEST, then the scenario's four-letter code, then a 9-digit number:
//     TEST + OWED + 000000001 = TESTOWED000000001 (17 characters, like a real VIN). A buyback / unwind row
//     adds BB (TESTPAYR000000007BB). Stock numbers are T + code + 3 digits (TOWED001).
//   - Stock Data rows also carry created_by = 'test-data:<scenario>' where the table has that column.
//   - Dealers are named TEST DEALER ..., reps TEST REP A / TEST REP B (rep-cars uses TEST REP C / D, so its numbers never mix with payroll-run's). The wholesale rep login
//     (casey.wholesale@stockdata.local, "Casey Aragon (dev)", staff id CASEY ARAGON) is used for the rep
//     cases: rep-cars gives CASEY ARAGON his own TEST cars, so no "sign in as" trickery is needed beyond
//     the dev picker.
//   - Every row created is recorded in test_data_row (scenario, system, table, key), so clearing removes
//     exactly those rows, plus anything the feeds then wrote into Stock Data for those VINs.
//
// DATES are relative to the day the scenario is created (the server's date, UTC): d(-45) = 45 days before.
// Several scenarios put a date of today in the book (owed-exposed's paid car), so the book's "as of" date
// (Dashboard / Dealers ageing) is today while that data exists; days owed are then exact.
//
// MONEY. Pack: $250 Phoenix wholesale, $350 everywhere else, none on D2D. Gross = sale - (purchase + pack +
// recon + transport) - buy fee. Buy fee is left blank on Stock Data-only cars unless stated.

export type ScenarioId =
  | "crm-purchase"
  | "fc-waiting"
  | "fc-costs"
  | "fc-kick-buyback"
  | "auction-own-sale"
  | "auction-d2d-sale"
  | "owed-exposed"
  | "payroll-run"
  | "rep-cars"
  | "d2d-unwind"
  | "titles-driveway"
  // payroll package (2026-12-04)
  | "payroll-extra"
  // dashboard-d2d package (2026-12-04)
  | "retail-leg"
  | "adjustments"
  | "goodwill-register"
  | "d2d-costs"
  | "d2d-blanks"
  // titles-dealers-reps package (2026-12-04)
  | "delivered-sheet"
  // 2026-12-15: proposed changes from outside Stock Data (lib/proposals.ts)
  | "proposals";

export type SystemId = "stock_data" | "crm" | "fleet_command" | "auction";
export type FeedId = "crm" | "fleet_command" | "auction";

export const SYSTEM_LABEL: Record<SystemId, string> = {
  stock_data: "Stock Data",
  crm: "CRM",
  fleet_command: "Fleet Command",
  auction: "Auction",
};

// ------------------------------------------------------------------------------------------------
// names shared by the scenarios (each scenario sells to its OWN dealer, so their numbers never mix)

export const TEST_REP_A = "TEST REP A";
export const TEST_REP_B = "TEST REP B";
export const TEST_REP_C = "TEST REP C"; // rep-cars only, so its lines never mix with payroll-run's
export const TEST_REP_D = "TEST REP D"; // rep-cars only
export const CASEY = "CASEY ARAGON"; // the dev wholesale rep login's staff id
// payroll package (2026-12-04): payroll-extra only, so its lines never mix with payroll-run's
export const TEST_REP_E = "TEST REP E";
export const TEST_REP_F = "TEST REP F";

export const DEALER = {
  owed1: "TEST DEALER 1", // owed-exposed
  owed2: "TEST DEALER 2", // owed-exposed
  fc: "TEST DEALER FC", // fc-costs
  fcKick: "TEST DEALER KICKED", // fc-costs: the dealer that kicked car B back
  kb: "TEST DEALER KICK BB", // fc-kick-buyback: kicked car 1, bought back cars 2 and 3
  auction: "TEST DEALER AUCTION", // auction-own-sale (an Auction dealership too)
  d2dBuyer: "TEST DEALER D2D BUYER", // auction-d2d-sale (Auction dealership)
  d2dSeller: "TEST DEALER D2D SELLER", // auction-d2d-sale (Auction dealership, not ours)
  payroll: "TEST DEALER PAYROLL", // payroll-run
  reps: "TEST DEALER REPS", // rep-cars
  titles: "TEST DEALER TITLES", // titles-driveway
  d2dA: "TEST D2D DEALER A", // d2d-unwind
  d2dB: "TEST D2D DEALER B", // d2d-unwind
  d2dC: "TEST D2D DEALER C", // d2d-unwind
  // payroll package (2026-12-04)
  payrollX: "TEST DEALER PAYROLL X", // payroll-extra
  // dashboard-d2d package (2026-12-04)
  adj: "TEST DEALER ADJ", // adjustments
  gwFrom: "TEST DEALER GW FROM", // goodwill-register
  gwTo: "TEST DEALER GW TO", // goodwill-register
  costFrom: "TEST DEALER COST FROM", // d2d-costs
  costTo: "TEST DEALER COST TO", // d2d-costs
  blankA: "TEST DEALER BLANK A", // d2d-blanks
  blankB: "TEST DEALER BLANK B", // d2d-blanks
  // titles-dealers-reps package (2026-12-04)
  delivered: "TEST DEALER DELIVERED", // delivered-sheet
} as const;

export const vin = (code: string, n: number, bb = false) => `TEST${code}${String(n).padStart(9, "0")}${bb ? "BB" : ""}`;
export const stock = (code: string, n: number, bb = false) => `T${code}${String(n).padStart(3, "0")}${bb ? "BB" : ""}`;

// ------------------------------------------------------------------------------------------------
// what a scenario's create() gets (lib/testData.ts builds it)

export interface ScenarioCtx {
  scenario: ScenarioId;
  today: string; // YYYY-MM-DD
  d(offset: number): string; // today + offset days, YYYY-MM-DD
  by: string; // the tester's email
  sd: Knex.Transaction;
  crm: Knex.Transaction | null;
  fc: Knex.Transaction | null;
  auction: Knex.Transaction | null;
  /** inserts one row and records it for clearing; returns its key */
  insert(system: SystemId, table: string, row: Record<string, unknown>, keyColumn?: string): Promise<string>;
  /** a value read from a lookup table (e.g. the CRM's Purchased status) */
  note(text: string): void;
}

export interface ScenarioDef {
  id: ScenarioId;
  code: string; // the 4 letters in its VINs
  label: string;
  summary: string; // plain words: what it creates and what it is for
  systems: SystemId[]; // the databases it writes to
  pulls: FeedId[]; // "Pull now" offered after creating it
  /** the exact values, in plain words, for the test plan (and shown on the page) */
  creates: string[];
  create(ctx: ScenarioCtx): Promise<void>;
}

// ------------------------------------------------------------------------------------------------
// Stock Data helpers

interface CarSpec {
  n: number;
  bb?: boolean;
  channel: "Wholesale" | "BC regular" | "BC fleet" | "BC driveway" | "Trade";
  location: "PHOENIX" | "DALLAS";
  purchase_price: number | null;
  purchase_date: string | null;
  pack?: number; // default by the pack rule
  sale_price?: number | null;
  sale_date?: string | null;
  sold_to?: string | null;
  buy_fee?: number | null;
  delivered_at?: string | null;
  dealer_paid_at?: string | null;
  paid_for_at?: string | null;
  stock_number?: string | null; // default T<code><n>
  from_raw?: string | null;
  origin?: string | null;
  buyer_rep?: string | null;
  seller_rep?: string | null;
  title_status?: string | null;
  extra?: Record<string, unknown>;
}

const packFor = (c: CarSpec) => (c.pack !== undefined ? c.pack : c.location === "PHOENIX" && c.channel === "Wholesale" ? 250 : 350);

async function car(ctx: ScenarioCtx, code: string, c: CarSpec): Promise<string> {
  return ctx.insert("stock_data", "vehicle", {
    vin: vin(code, c.n, c.bb),
    stock_number: c.stock_number !== undefined ? c.stock_number : stock(code, c.n, c.bb),
    location: c.location,
    channel: c.channel,
    origin: c.origin ?? (c.location === "PHOENIX" ? "PHOENIX, AZ" : "DALLAS, TX"),
    purchase_price: c.purchase_price,
    purchase_date: c.purchase_date,
    pack_amount: packFor(c),
    sale_price: c.sale_price ?? null,
    sale_date: c.sale_date ?? null,
    sold_to: c.sold_to ?? null,
    buy_fee: c.buy_fee ?? null,
    delivered_at: c.delivered_at ?? null,
    dealer_paid_at: c.dealer_paid_at ?? null,
    paid_for_at: c.paid_for_at ?? null,
    from_raw: c.from_raw ?? "TEST SELLER",
    buyer_rep: c.buyer_rep ?? null,
    seller_rep: c.seller_rep ?? null,
    title_status: c.title_status ?? null,
    created_by: `test-data:${ctx.scenario}`,
    ...(c.extra || {}),
  });
}

type CommType = "booker" | "bc_buyer" | "wholesale_buyer" | "wholesale_seller" | "d2d_rep";
async function comm(ctx: ScenarioCtx, vehicleId: string, type: CommType, staff: string, amount: number, paidAt: string | null = null) {
  return ctx.insert("stock_data", "vehicle_commission", {
    vehicle_id: vehicleId,
    commission_type: type,
    staff_id: staff,
    amount,
    paid_at: paidAt,
  });
}

// ------------------------------------------------------------------------------------------------
// Fleet Command helpers (the shape of vehicles.recon_data / transport_data, as Fleet Command writes it)

const reconTask = (o: {
  vendor: string;
  total: number;
  ws?: number;
  retail?: number;
  status?: string;
  completed?: string;
  approved?: boolean;
  approvedDate?: string;
  paid?: boolean;
  paidDate?: string;
  check?: string;
}) => ({
  needed: true,
  status: o.status ?? "complete",
  vendors: [{ id: "test1", name: o.vendor, estimate: o.total, selected: true, bidLocked: true, lineItems: [], vendorPhotos: [] }],
  lockedVendorName: o.vendor,
  lockedTotal: o.total,
  lockedWS: o.ws ?? o.total - (o.retail ?? 0),
  lockedRetail: o.retail ?? 0,
  dateAssigned: o.completed ?? null,
  dateCompleted: o.status && o.status !== "complete" ? null : o.completed ?? null,
  approvedForPayment: !!o.approved,
  approvedPaymentDate: o.approved ? o.approvedDate ?? o.completed ?? null : null,
  approvedBy: o.approved ? "TEST APPROVER" : null,
  paid: !!o.paid,
  paidDate: o.paid ? o.paidDate ?? null : null,
  checkNumber: o.paid ? o.check ?? null : null,
});
const notNeeded = { needed: false, status: "na" };
const reconBase = (tasks: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  cr: notNeeded,
  pdr: notNeeded,
  parts: notNeeded,
  tires: notNeeded,
  detail: notNeeded,
  wheels: notNeeded,
  auction: notNeeded,
  touchup: notNeeded,
  bodyshop: notNeeded,
  interior: notNeeded,
  oemdealer: notNeeded,
  blackwidow: notNeeded,
  mechanical: notNeeded,
  windshield: notNeeded,
  electronics: notNeeded,
  _kicked: false,
  _kickedReturn: false,
  _kickedHistory: [],
  _noReconNeeded: false,
  ...tasks,
  ...extra,
});
const leg = (o: { company: string; cost: number; delivered?: string | null; pickedUp?: string | null; destination?: string }) => ({
  set: true,
  company: o.company,
  cost: o.cost,
  eta: o.delivered ?? o.pickedUp ?? null,
  pickedUp: !!(o.pickedUp || o.delivered),
  datePickedUp: o.pickedUp ?? o.delivered ?? null,
  delivered: !!o.delivered,
  dateDelivered: o.delivered ?? null,
  destination: o.destination ?? "PHX",
  email: "transport@example.test",
  phone: "000-000-0000",
});

async function fcCar(ctx: ScenarioCtx, code: string, n: number, row: Record<string, unknown>) {
  if (!ctx.fc) throw new Error("Fleet Command's database is not connected");
  return ctx.insert("fleet_command", "vehicles", {
    vin: vin(code, n),
    stock_number: stock(code, n),
    notes: `TEST DATA (${ctx.scenario}) - created by Stock Data's Testing tab`,
    created_at: ctx.fc.fn.now(),
    updated_at: ctx.fc.fn.now(),
    ...row,
    recon_data: JSON.stringify(row.recon_data ?? reconBase({})),
    transport_data: JSON.stringify(row.transport_data ?? {}),
  });
}

// ------------------------------------------------------------------------------------------------
// Auction helpers

async function auctionParent(ctx: ScenarioCtx): Promise<{ id: string; name: string }> {
  const row = await ctx.auction!("system_settings as s").join("dealerships as d", "d.id", "s.parent_dealership_id").first("d.id", "d.name");
  if (!row) throw new Error("The Auction has no house dealership (system_settings.parent_dealership_id); own-stock sales cannot be made");
  return row;
}

// processingFee: the dealership's own buy fee (the Auction's "Buy fee" on the dealership), used on its purchases
// when the car has none of its own
async function auctionDealer(ctx: ScenarioCtx, name: string, processingFee: number | null = null): Promise<string> {
  return ctx.insert("auction", "dealerships", { name, can_sell: true, can_add: true, processing_fee: processingFee });
}

async function auctionUser(ctx: ScenarioCtx, key: string): Promise<string> {
  return ctx.insert("auction", "users", {
    username: `test.buyer.${key}`,
    email: `test.buyer.${key}@example.test`,
    first_name: "TEST",
    last_name: `BUYER ${key.toUpperCase()}`,
    password_hash: `!test-data-no-login-${randomUUID()}`,
    phone: "0000000000",
    address: "1 Test Street",
    city: "Phoenix",
    state: "AZ",
    zip_code: "85001",
    is_active: false,
    prefers_email: false,
    prefers_sms: false,
    prefers_chat_notifications: false,
    prefers_admin_notifications: false,
    prefers_admin_po_notifications: false,
    prefers_admin_auction_notifications: false,
    prefers_admin_seller_statement_notifications: false,
    exclude_from_daily_blast: true,
  });
}

async function auctionSale(
  ctx: ScenarioCtx,
  o: {
    code: string;
    n: number;
    title: string;
    year: number;
    make: string;
    model: string;
    sellerDealershipId: string;
    buyerDealershipId: string;
    buyerUserId: string;
    finalPrice: number;
    // a buy fee typed on the purchase order itself; null = none, so the Auction works it out the way it does for
    // a real sale: the car's own buy fee, then the buying dealership's, then the system default
    buyFee: number | null;
    carBuyFee?: number | null; // the car's own Buy Fee box on the Auction (Edit Vehicle)
    transport: number | null; // null = buyer moves it
    poDate: string;
  },
) {
  const vehicleId = await ctx.insert("auction", "vehicles", {
    vin: vin(o.code, o.n),
    stock: stock(o.code, o.n),
    vehicle_title: o.title,
    year: o.year,
    make: o.make,
    model: o.model,
    mileage: 45000,
    price: o.finalPrice,
    buy_fee: o.carBuyFee ?? null,
    dealership_id: o.sellerDealershipId,
    created_by_user_id: o.buyerUserId,
    buyer_id: o.buyerUserId,
    status: "sold",
    sold_at: `${o.poDate}T18:00:00Z`,
    location_state: "AZ",
    hidden_from_main_page: true,
    archived: false,
    buyer_responsible_transport: o.transport === null,
  });
  await ctx.insert("auction", "purchase_orders", {
    title: o.title,
    stock_number: stock(o.code, o.n),
    vehicle_id: vehicleId,
    buyer_id: o.buyerUserId,
    buyer_dealership_id: o.buyerDealershipId,
    sale_type: "buy_now",
    final_price: o.finalPrice,
    buy_fee_override: o.buyFee,
    transport_cost_override: o.transport,
    buyer_responsible_transport: o.transport === null,
    po_date: o.poDate,
    status: "completed",
    created_by_user_id: o.buyerUserId,
  });
}

// ------------------------------------------------------------------------------------------------
// THE SCENARIOS

export const SCENARIOS: ScenarioDef[] = [
  // ----------------------------------------------------------------------------------------- CRM
  {
    id: "crm-purchase",
    code: "CRMP",
    label: "CRM purchase",
    summary: "Two cars marked Purchased in the CRM: one the book does not have, one the book has without a price.",
    systems: ["crm", "stock_data"],
    pulls: ["crm"],
    creates: [
      "CRM car 1: TESTCRMP000000001, stock TCRMP001, 2021 Toyota Camry SE, Purchased today for $18,500 at the buy center 'DDB Phoenix, AZ', source 'website', seller TEST SELLER in PHOENIX, AZ 85001. Not in the book: after Pull now it is listed on the CRM page under 'Bought in the CRM, not in the book'. If 'Add new purchases' is turned on (from today) and the CRM is pulled again, it is added to the book: channel BC regular, FROM 'DDB PHOENIX, AZ', origin 'PHOENIX, AZ', marked 'crm feed'.",
      "CRM car 2: TESTCRMP000000002, stock TCRMP002, 2019 Honda Civic LX, Purchased 8 days ago for $21,000.",
      "Book row for car 2 (Stock Data): TESTCRMP000000002, no stock number, no purchase price, purchase date 10 days ago, BC regular, PHOENIX. After Pull now the CRM fills the purchase price ($21,000) and the stock number (TCRMP002); the purchase date is NOT changed (the CRM only fills a blank date) and the car is listed under 'Purchase date differs' (book 10 days ago, CRM 8 days ago).",
      "Clearing puts the 'Add new purchases' switch back the way it was before this scenario was created.",
    ],
    async create(ctx) {
      const crm = ctx.crm!;
      const status = await crm("status").where({ is_purchase_status: true }).orderBy("name").first("status_id", "name");
      if (!status) throw new Error("The CRM has no purchase status");
      const bc = await crm("buy_centers").where("name", "ilike", "DDB Phoenix%").first("buy_center_id", "name");
      const src = await crm("sources").where({ name: "website" }).first("source_id", "name");
      if (!bc) ctx.note("The CRM has no 'DDB Phoenix, AZ' buy center locally; the cars have no buy center.");
      const crmCar = async (n: number, o: { year: string; make: string; model: string; trim: string; price: number; date: string }) =>
        ctx.insert(
          "crm",
          "vehicles",
          {
            vehicle_id: randomUUID(),
            vin: vin("CRMP", n),
            stock_id: stock("CRMP", n),
            year: o.year,
            make: o.make,
            model: o.model,
            trim: o.trim,
            title: `${o.year} ${o.make} ${o.model} ${o.trim}`,
            color: "Silver",
            mileage: 42000,
            status_id: status.status_id,
            purchase_date: `${o.date}T17:00:00Z`,
            book_value_purchase_price: o.price,
            buy_center_id: bc?.buy_center_id ?? null,
            source_id: src?.source_id ?? null,
            contact_first_name: "TEST",
            contact_last_name: "SELLER",
            city: "PHOENIX",
            state: "AZ",
            contact_zipcode: "85001",
            agents: crm.raw("'{}'::uuid[]"),
            created_at: crm.fn.now(),
            updated_at: crm.fn.now(),
          },
          "vehicle_id",
        );
      await crmCar(1, { year: "2021", make: "Toyota", model: "Camry", trim: "SE", price: 18500, date: ctx.today });
      await crmCar(2, { year: "2019", make: "Honda", model: "Civic", trim: "LX", price: 21000, date: ctx.d(-8) });
      await car(ctx, "CRMP", { n: 2, channel: "BC regular", location: "PHOENIX", purchase_price: null, purchase_date: ctx.d(-10), stock_number: null, pack: 350 });
    },
  },

  // ------------------------------------------------------------------------------- Fleet Command
  {
    id: "fc-waiting",
    code: "FCWT",
    label: "Fleet Command car not in the book",
    summary: "A car in Fleet Command that the book does not have yet: 'waiting for purchase details'.",
    systems: ["fleet_command"],
    pulls: ["fleet_command"],
    creates: [
      "Fleet Command car: TESTFCWT000000001, stock TFCWT001, 2020 Honda Accord EX, source 'TEST AUCTION SOURCE', origin 'PHOENIX, AZ', location PHOENIX, entered and purchased 3 days ago, on the ground since yesterday (inbound transport delivered), status active.",
      "After Pull now (Fleet Command) it shows on the Vehicles page in the 'waiting for purchase details' card (with a link back to Fleet Command); the Fleet Command page only counts it under 'Not in the book'. The book itself is not changed.",
    ],
    async create(ctx) {
      await fcCar(ctx, "FCWT", 1, {
        year: 2020,
        make: "Honda",
        model: "Accord",
        trim: "EX",
        color: "Blue",
        miles: 51000,
        location: "PHOENIX",
        source: "TEST AUCTION SOURCE",
        origin: "PHOENIX, AZ",
        buyer: TEST_REP_A,
        enter_date: ctx.d(-3),
        purchase_date: ctx.d(-3),
        grounded_date: ctx.d(-1),
        status: "active",
        transport_data: { inbound: leg({ company: "TEST TRANSPORT IN", cost: 0, delivered: ctx.d(-1) }) },
      });
    },
  },
  {
    id: "fc-costs",
    code: "FCCO",
    label: "Fleet Command costs",
    summary: "Two sold book cars with Fleet Command recon and transport costs: one plain, one kicked back once and with a PDI line in the sheet already.",
    systems: ["stock_data", "fleet_command"],
    pulls: ["fleet_command"],
    creates: [
      "Book car A: TESTFCCO000000001, stock TFCCO001, Wholesale PHOENIX, bought 20 days ago for $15,000 (pack $250), sold 5 days ago to TEST DEALER FC for $18,000, not delivered in the book.",
      "Fleet Command car A (same VIN): Detail by TEST VENDOR DETAIL, complete, $300, approved and PAID 6 days ago with check TEST1001; Mechanical by TEST VENDOR MECH, complete, $500 ($400 wholesale + $100 retail), approved, NOT paid; Bodyshop needed but still in progress (no cost sent); inbound transport TEST TRANSPORT IN $450 (delivered 18 days ago); outbound transport TEST TRANSPORT OUT $275, delivered 3 days ago.",
      "After Pull now (Fleet Command), car A has 5 cost lines from Fleet Command: PDI Detail $300 (approved, paid, check TEST1001), PDI Mechanical $400 and Retail PDI Mechanical $100 (approved, unpaid), inbound $450, outbound $275 = $1,525 in lines; and its delivered date becomes 3 days ago (written by Fleet Command). Gross = 18,000 - (15,000 + 250 + 1,425) = $1,325: the $100 of retail PDI is not in it, it comes off retail gross.",
      "Book car B: TESTFCCO000000002, stock TFCCO002, Wholesale DALLAS, bought 40 days ago for $12,000 (pack $350), sold for $14,500 with the sale dated 30 days ago (the day of the sale that was later kicked back, so it is on or before the kick) and Sold to TEST DEALER FC (who has it now), with a PDI line already from the sheet: $200 'TEST sheet PDI'.",
      "Fleet Command car B: Detail by TEST VENDOR DETAIL, complete, $250, approved, not paid; kicked once: sold to TEST DEALER KICKED 30 days ago, kicked back 25 days ago ('TEST kick: frame damage'), with its old transport kept on the kick (in $300 TEST TRANSPORT KICK IN, out $200 TEST TRANSPORT KICK OUT); current inbound TEST TRANSPORT IN $350 (delivered 22 days ago), outbound TEST TRANSPORT OUT $225 delivered 8 days ago.",
      "After Pull now, car B gets Fleet Command's $250 Detail and the sheet's $200 PDI is SET ASIDE (Fleet Command wins for recon: the sheet line is kept but not counted, listed under Settings > Connections 'set aside'); inbound $350, outbound $225 and two kicked-transport lines ($300 + $200, shown as [KICKED] transport) are added; delivered date becomes 8 days ago. The kick counts on the Dashboard's kicks for this year. (With Settings 'The apps win over the spreadsheet' off, the old rule: the sheet's $200 stays and the $250 is not added.)",
    ],
    async create(ctx) {
      const a = await car(ctx, "FCCO", { n: 1, channel: "Wholesale", location: "PHOENIX", purchase_price: 15000, purchase_date: ctx.d(-20), sale_price: 18000, sale_date: ctx.d(-5), sold_to: DEALER.fc });
      // the book's sale is dated on the day of the sale TEST DEALER KICKED kicked back (30 days ago), so "Came back" on
      // Fleet Command finds it (the sale a kick undid = the latest book sale on or before the kick) and shows its $14,500
      const b = await car(ctx, "FCCO", { n: 2, channel: "Wholesale", location: "DALLAS", purchase_price: 12000, purchase_date: ctx.d(-40), sale_price: 14500, sale_date: ctx.d(-30), sold_to: DEALER.fc });
      void a;
      await ctx.insert("stock_data", "vehicle_cost_line", { vehicle_id: b, cost_type: "pdi", description: "TEST sheet PDI", amount: 200, vendor: "TEST SHEET VENDOR", line_date: ctx.d(-30) });
      await fcCar(ctx, "FCCO", 1, {
        year: 2019, make: "Ford", model: "F-150", trim: "XLT", color: "White", miles: 64000, location: "PHOENIX", source: "TEST AUCTION SOURCE", origin: "PHOENIX, AZ",
        buyer: TEST_REP_A, sold_to: DEALER.fc, sale_date: ctx.d(-5), enter_date: ctx.d(-20), purchase_date: ctx.d(-20), grounded_date: ctx.d(-18), status: "delivered",
        recon_data: reconBase({
          detail: reconTask({ vendor: "TEST VENDOR DETAIL", total: 300, completed: ctx.d(-15), approved: true, approvedDate: ctx.d(-14), paid: true, paidDate: ctx.d(-6), check: "TEST1001" }),
          mechanical: reconTask({ vendor: "TEST VENDOR MECH", total: 500, ws: 400, retail: 100, completed: ctx.d(-12), approved: true, approvedDate: ctx.d(-11) }),
          bodyshop: reconTask({ vendor: "TEST VENDOR BODY", total: 900, status: "in_progress" }),
        }),
        transport_data: {
          inbound: leg({ company: "TEST TRANSPORT IN", cost: 450, delivered: ctx.d(-18) }),
          outbound: { ...leg({ company: "TEST TRANSPORT OUT", cost: 275, delivered: ctx.d(-3) }), isRetail: false, isDriveway: false, buyerPickup: false, dealerHandling: false },
        },
      });
      await fcCar(ctx, "FCCO", 2, {
        year: 2018, make: "Chevrolet", model: "Silverado", trim: "LT", color: "Black", miles: 88000, location: "DALLAS", source: "TEST AUCTION SOURCE", origin: "DALLAS, TX",
        buyer: TEST_REP_B, sold_to: DEALER.fc, sale_date: ctx.d(-10), enter_date: ctx.d(-40), purchase_date: ctx.d(-40), grounded_date: ctx.d(-22), status: "delivered", kicked: true,
        recon_data: reconBase(
          { detail: reconTask({ vendor: "TEST VENDOR DETAIL", total: 250, completed: ctx.d(-20), approved: true, approvedDate: ctx.d(-19) }) },
          {
            _kickedHistory: [
              {
                dealer: DEALER.fcKick,
                soldDate: ctx.d(-30),
                kickedDate: ctx.d(-25),
                reason: "TEST kick: frame damage",
                source: "manual",
                inbound: leg({ company: "TEST TRANSPORT KICK IN", cost: 300, delivered: ctx.d(-35), destination: "DAL" }),
                outbound: leg({ company: "TEST TRANSPORT KICK OUT", cost: 200, delivered: ctx.d(-28), destination: "DAL" }),
              },
            ],
          },
        ),
        transport_data: {
          inbound: leg({ company: "TEST TRANSPORT IN", cost: 350, delivered: ctx.d(-22), destination: "DAL" }),
          outbound: { ...leg({ company: "TEST TRANSPORT OUT", cost: 225, delivered: ctx.d(-8), destination: "DAL" }), isRetail: false, isDriveway: false, buyerPickup: false, dealerHandling: false },
        },
      });
    },
  },

  {
    // VB-859: kicks and buybacks entered in Fleet Command (Kicked / Buyback buttons) and how Stock Data takes them
    id: "fc-kick-buyback",
    code: "FCKB",
    label: "Kick and buybacks from Fleet Command",
    summary: "Three sold book cars that came back, entered in Fleet Command: a kick before delivery, a buyback back on our ground, a buyback still on its way back.",
    systems: ["stock_data", "fleet_command"],
    pulls: ["fleet_command"],
    creates: [
      "Car 1, kick: book row TESTFCKB000000001, stock TFCKB001, Wholesale PHOENIX, bought 30 days ago for $10,000, sold 6 days ago to TEST DEALER KICK BB for $12,000, not delivered, not paid. In Fleet Command it was kicked 2 days ago with the Kicked button ('TEST kick: buyer changed mind') before it was delivered, so it never left our lot: no return trip, back on the ground the same day.",
      "Car 2, buyback back on the ground: book row TESTFCKB000000002, stock TFCKB002, Wholesale PHOENIX, bought 40 days ago for $14,000, sold 20 days ago to TEST DEALER KICK BB for $16,000, delivered 15 days ago, dealer paid 12 days ago. In Fleet Command it was bought back 6 days ago with the Buyback button ('TEST buyback: title issue'); the return trip from the dealer was delivered yesterday.",
      "Car 3, buyback on its way back: book row TESTFCKB000000003, stock TFCKB003, Wholesale DALLAS, bought 45 days ago for $11,000, sold 25 days ago to TEST DEALER KICK BB for $13,500, delivered 20 days ago, dealer paid 18 days ago. In Fleet Command it was bought back 3 days ago; the return trip is not delivered yet.",
      "After Pull now (Fleet Command): on the Fleet Command page under 'Came back', car 1 is a Kick, car 2 and car 3 Buybacks, all 'Decided by Fleet Command'. Car 2 gets its buyback record by itself (no button): VIN TESTFCKB000000002BB, stock CKB002BB, Wholesale PHOENIX, bought for $16,000 from TEST DEALER KICK BB, purchase date 6 days ago. Car 3 waits ('not back yet'): no record until its return trip is delivered. The original sale rows are not changed: each keeps TEST DEALER KICK BB as the buyer.",
      "On the Dashboard (this year): Kicks +1 (car 1 only; a buyback is not counted as a kick), Buybacks +1 (car 2's BB record), 'Kicked by' and 'Bought back from' both list TEST DEALER KICK BB.",
    ],
    async create(ctx) {
      const d = DEALER.kb;
      const delivered = (date: string) => ({ ...leg({ company: "TEST TRANSPORT OUT", cost: 0, delivered: date }), isRetail: false, isDriveway: false, buyerPickup: false, dealerHandling: false });
      const emptyOut = { set: false, destination: "", eta: "", cost: 0, pickedUp: false, datePickedUp: "", delivered: false, dateDelivered: "", readyDate: "", isDriveway: false };
      // car 1: sold, never delivered, kicked (no return trip)
      await car(ctx, "FCKB", { n: 1, channel: "Wholesale", location: "PHOENIX", purchase_price: 10000, purchase_date: ctx.d(-30), sale_price: 12000, sale_date: ctx.d(-6), sold_to: d });
      await fcCar(ctx, "FCKB", 1, {
        year: 2020, make: "Nissan", model: "Altima", trim: "SV", color: "Gray", miles: 47000, location: "PHOENIX", source: "TEST AUCTION SOURCE", origin: "PHOENIX, AZ",
        buyer: TEST_REP_A, sold_to: null, sale_date: null, enter_date: ctx.d(-30), purchase_date: ctx.d(-30), grounded_date: ctx.d(-27), status: "active", kicked: true,
        recon_data: reconBase({}, {
          _kickedFromDealer: d,
          _kickedHistory: [{ type: "kick", wasDelivered: false, returnTrip: false, backOnGroundDate: ctx.d(-2), dealer: d, soldDate: ctx.d(-6), kickedDate: ctx.d(-2), reason: "TEST kick: buyer changed mind" }],
        }),
        transport_data: { inbound: leg({ company: "TEST TRANSPORT IN", cost: 0, delivered: ctx.d(-27) }), outbound: emptyOut },
      });
      // car 2: delivered and paid, bought back, return trip delivered yesterday
      await car(ctx, "FCKB", { n: 2, channel: "Wholesale", location: "PHOENIX", purchase_price: 14000, purchase_date: ctx.d(-40), sale_price: 16000, sale_date: ctx.d(-20), sold_to: d, delivered_at: ctx.d(-15), dealer_paid_at: ctx.d(-12) });
      await fcCar(ctx, "FCKB", 2, {
        year: 2019, make: "Toyota", model: "Tacoma", trim: "SR5", color: "Red", miles: 61000, location: "PHOENIX", source: "TEST AUCTION SOURCE", origin: "PHOENIX, AZ",
        buyer: TEST_REP_A, sold_to: null, sale_date: null, enter_date: ctx.d(-40), purchase_date: ctx.d(-40), grounded_date: ctx.d(-37), status: "active", kicked: true,
        recon_data: reconBase({}, {
          _kickedFromDealer: d,
          _kickedReturn: true,
          _kickedHistory: [{ type: "buyback", wasDelivered: true, returnTrip: true, backOnGroundDate: null, dealer: d, soldDate: ctx.d(-20), kickedDate: ctx.d(-6), reason: "TEST buyback: title issue", outbound: delivered(ctx.d(-15)) }],
        }),
        transport_data: { inbound: { ...leg({ company: "TEST TRANSPORT RETURN", cost: 0, delivered: ctx.d(-1) }), pickupFrom: d, kickedReturn: true }, outbound: emptyOut },
      });
      // car 3: delivered and paid, bought back 3 days ago, still on its way back
      await car(ctx, "FCKB", { n: 3, channel: "Wholesale", location: "DALLAS", purchase_price: 11000, purchase_date: ctx.d(-45), sale_price: 13500, sale_date: ctx.d(-25), sold_to: d, delivered_at: ctx.d(-20), dealer_paid_at: ctx.d(-18) });
      await fcCar(ctx, "FCKB", 3, {
        year: 2018, make: "Ford", model: "Explorer", trim: "XLT", color: "Silver", miles: 72000, location: "DALLAS", source: "TEST AUCTION SOURCE", origin: "DALLAS, TX",
        buyer: TEST_REP_B, sold_to: null, sale_date: null, enter_date: ctx.d(-45), purchase_date: ctx.d(-45), grounded_date: ctx.d(-42), status: "active", kicked: true,
        recon_data: reconBase({}, {
          _kickedFromDealer: d,
          _kickedReturn: true,
          _kickedHistory: [{ type: "buyback", wasDelivered: true, returnTrip: true, backOnGroundDate: null, dealer: d, soldDate: ctx.d(-25), kickedDate: ctx.d(-3), reason: "TEST buyback: frame damage", outbound: delivered(ctx.d(-20)) }],
        }),
        transport_data: { inbound: { set: false, destination: "DAL", eta: "", cost: 0, delivered: false, dateDelivered: "", pickupFrom: d, kickedReturn: true }, outbound: emptyOut },
      });
    },
  },

  // ------------------------------------------------------------------------------------- Auction
  {
    id: "auction-own-sale",
    code: "AOWN",
    label: "Auction sale of our car",
    summary: "Two of our cars sold on the Auction: one the book has unsold, one the book already has a typed sale price for.",
    systems: ["stock_data", "auction"],
    pulls: ["auction"],
    creates: [
      "Auction: a buying dealership TEST DEALER AUCTION with its own buy fee of $325, and a buyer TEST BUYER OWN (inactive, cannot log in, all notifications off). Both cars are sold by the house dealership (ours), so they count as our own stock.",
      "Neither purchase order has a buy fee typed on it: the Auction works each one out the way it does for a real sale (the car's own buy fee, else the buying dealership's, else the system default), so the two amounts show which rule it used.",
      "Car C: TESTAOWN000000001, stock TAOWN001, 2019 Ford Escape SE. Book: Wholesale PHOENIX, bought 15 days ago for $16,000 (pack $250), unsold. Auction: no buy fee of its own, sold 2 days ago to TEST DEALER AUCTION, completed purchase order: price $20,000, buy fee $325 (the dealership's), transport $250 (we move it). After Pull now (Auction): sale price $20,575 (20,000 + 325 + 250), sale date 2 days ago, buy fee $325, sold to TEST DEALER AUCTION, all marked 'from the Auction'. Gross = 20,575 - 16,250 - 325 = $4,000.",
      "Car D: TESTAOWN000000002, stock TAOWN002, 2020 Nissan Rogue SV. Book: Wholesale PHOENIX, bought 15 days ago for $17,000 (pack $250), sale price $19,000 typed in by a person in Stock Data (a hand edit), sale date 2 days ago, sold to TEST DEALER AUCTION, no buy fee. Auction: the car's own Buy Fee is $400, which beats the dealership's $325: price $21,000, buy fee $400, transport $250. After Pull now: the buy fee is filled ($400), the sale price stays $19,000 (a person's edit beats the Auction) and the car is listed on the Auction page as 'Sale price differs' ($21,650 in the Auction, book value edited by hand).",
    ],
    async create(ctx) {
      const parent = await auctionParent(ctx);
      ctx.note(`Sold by the Auction's house dealership: ${parent.name}`);
      const dealer = await auctionDealer(ctx, DEALER.auction, 325);
      const user = await auctionUser(ctx, "own");
      await car(ctx, "AOWN", { n: 1, channel: "Wholesale", location: "PHOENIX", purchase_price: 16000, purchase_date: ctx.d(-15) });
      const carD = await car(ctx, "AOWN", { n: 2, channel: "Wholesale", location: "PHOENIX", purchase_price: 17000, purchase_date: ctx.d(-15), sale_price: 19000, sale_date: ctx.d(-2), sold_to: DEALER.auction });
      // its $19,000 is a person's edit in Stock Data, which the Auction never overwrites (lib/vehicleChanges.ts); the
      // row goes with the car when it is cleared (ON DELETE CASCADE)
      await ctx.sd("vehicle_field_source").insert({ vehicle_id: carD, field: "sale_price", source: "hand", set_by: ctx.by });
      const common = { code: "AOWN", sellerDealershipId: parent.id, buyerDealershipId: dealer, buyerUserId: user, buyFee: null, transport: 250, poDate: ctx.d(-2) };
      await auctionSale(ctx, { ...common, n: 1, title: "2019 Ford Escape SE (TEST)", year: 2019, make: "Ford", model: "Escape", finalPrice: 20000 });
      await auctionSale(ctx, { ...common, n: 2, title: "2020 Nissan Rogue SV (TEST)", year: 2020, make: "Nissan", model: "Rogue", finalPrice: 21000, carBuyFee: 400 });
    },
  },
  {
    id: "auction-d2d-sale",
    code: "AD2D",
    label: "Auction D2D sale",
    summary: "Another dealer's car sold through the Auction (dealer to dealer): goes to the D2D book, never the main book.",
    systems: ["auction"],
    pulls: ["auction"],
    creates: [
      "Auction: dealerships TEST DEALER D2D SELLER (not ours) and TEST DEALER D2D BUYER, a buyer TEST BUYER D2D (inactive, notifications off).",
      "Car: TESTAD2D000000001, stock TAD2D001, 2018 Jeep Wrangler Sport, sold by TEST DEALER D2D SELLER to TEST DEALER D2D BUYER yesterday, completed purchase order: price $15,000, buy fee $300, buyer moves it (no transport).",
      "After Pull now (Auction), with Settings 'D2D sales from the Auction' on (the default): a new deal in Dealer to Dealer: TESTAD2D000000001, stock TAD2D001, sale date yesterday, from TEST DEALER D2D SELLER, sold to TEST DEALER D2D BUYER, vehicle price $15,000, buy fee $300, NO sale fee (flagged as missing), marked as from the Auction: gross $300 (the buy fee only), commission by rule $30, net $270. It is not added to Vehicles.",
    ],
    async create(ctx) {
      const seller = await auctionDealer(ctx, DEALER.d2dSeller);
      const buyer = await auctionDealer(ctx, DEALER.d2dBuyer);
      const user = await auctionUser(ctx, "d2d");
      await auctionSale(ctx, {
        code: "AD2D", n: 1, title: "2018 Jeep Wrangler Sport (TEST)", year: 2018, make: "Jeep", model: "Wrangler",
        sellerDealershipId: seller, buyerDealershipId: buyer, buyerUserId: user, finalPrice: 15000, buyFee: 300, transport: null, poDate: ctx.d(-1),
      });
    },
  },

  // ---------------------------------------------------------------------------- Stock Data only
  {
    id: "owed-exposed",
    code: "OWED",
    label: "Dealers owing us",
    summary: "Cars sold to two test dealers: owed over 30 days, fully exposed, paid. Sets the book's as-of date to today.",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      "O1: TESTOWED000000001, stock TOWED001, Wholesale PHOENIX, bought 60 days ago for $10,000 (pack $250), sold 45 days ago to TEST DEALER 1 for $12,500, not delivered, not paid: owed 45 days (over 30). Chase note 'TEST: promised a check Friday'.",
      "O2: TESTOWED000000002, stock TOWED002, Wholesale PHOENIX, bought 30 days ago for $11,000 (pack $250), sold 20 days ago to TEST DEALER 1 for $13,000, delivered 15 days ago, title sent 10 days ago (title Clear), not paid: owed 20 days and FULLY EXPOSED.",
      "O3: TESTOWED000000003, stock TOWED003, Wholesale DALLAS, bought 50 days ago for $9,000 (pack $350), sold 40 days ago to TEST DEALER 1 for $11,000, delivered 35 days ago, dealer PAID TODAY: not owed.",
      "O4: TESTOWED000000004, stock TOWED004, Wholesale PHOENIX, bought 40 days ago for $8,000 (pack $250), sold 35 days ago to TEST DEALER 2 for $9,800, not delivered, not paid: owed 35 days (over 30).",
      "So: TEST DEALER 1 bought 3, owes 2 cars $25,500, 1 over 30 days ($12,500), 1 fully exposed ($13,000), oldest 45 days, 1 chase note. TEST DEALER 2 owes 1 car $9,800, over 30 days, oldest 35. Gross: O1 $2,250, O2 $1,750, O3 $1,650, O4 $1,550.",
    ],
    async create(ctx) {
      await car(ctx, "OWED", { n: 1, channel: "Wholesale", location: "PHOENIX", purchase_price: 10000, purchase_date: ctx.d(-60), sale_price: 12500, sale_date: ctx.d(-45), sold_to: DEALER.owed1 });
      await car(ctx, "OWED", {
        n: 2, channel: "Wholesale", location: "PHOENIX", purchase_price: 11000, purchase_date: ctx.d(-30), sale_price: 13000, sale_date: ctx.d(-20), sold_to: DEALER.owed1,
        delivered_at: ctx.d(-15), title_status: "Clear", extra: { title_sent_at: ctx.d(-10) },
      });
      await car(ctx, "OWED", { n: 3, channel: "Wholesale", location: "DALLAS", purchase_price: 9000, purchase_date: ctx.d(-50), sale_price: 11000, sale_date: ctx.d(-40), sold_to: DEALER.owed1, delivered_at: ctx.d(-35), dealer_paid_at: ctx.today });
      await car(ctx, "OWED", { n: 4, channel: "Wholesale", location: "PHOENIX", purchase_price: 8000, purchase_date: ctx.d(-40), sale_price: 9800, sale_date: ctx.d(-35), sold_to: DEALER.owed2 });
      await ctx.insert("stock_data", "dealer_chase_note", { vin: vin("OWED", 1), note: "TEST: promised a check Friday", sold_to: DEALER.owed1, uploaded_by: ctx.by }, "vin");
    },
  },
  {
    id: "payroll-run",
    code: "PAYR",
    label: "Payroll",
    summary: "Wholesale and Buy Center commission lines for TEST REP A and TEST REP B: due, waiting, paid, and a buyback for the $100 chargeback suggestion.",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      "All wholesale cars: Wholesale PHOENIX, pack $250, sold to TEST DEALER PAYROLL. Buy Center cars: BC regular PHOENIX, pack $350.",
      "P1 TESTPAYR000000001 (TPAYR001): sold 20 days ago $12,000 (bought 30 days ago $10,000), delivered 15 days ago, dealer paid 10 days ago. Buyer TEST REP A $150, seller TEST REP B $100: both DUE (wholesale gate met).",
      "P2 TESTPAYR000000002 (TPAYR002): sold 5 days ago $13,000 (bought 12 days ago $11,000), not delivered, not paid. Buyer TEST REP A $150, seller TEST REP B $100: both WAITING on 'delivery + dealer payment'.",
      "P3 TESTPAYR000000003 (TPAYR003): sold 12 days ago $11,500 (bought 20 days ago $9,500), delivered 8 days ago, not paid. Buyer TEST REP A $150: WAITING on 'dealer payment'.",
      "P4 TESTPAYR000000004 (TPAYR004): sold 60 days ago $14,000 (bought 70 days ago $12,000), delivered 55 days ago, dealer paid 50 days ago. Buyer TEST REP A $150 and seller TEST REP B $100, both PAID 45 days ago.",
      "P5 TESTPAYR000000005 (TPAYR005): Buy Center car bought 14 days ago for $7,000, we paid for it 12 days ago, unsold. Buy Center buyer TEST REP A $200: DUE (Buy Center gate met).",
      "P6 TESTPAYR000000006 (TPAYR006): Buy Center car bought 3 days ago for $6,500, not paid for yet. Buy Center buyer TEST REP B $100: WAITING on 'we have not paid for it yet'.",
      "P7 TESTPAYR000000007 (TPAYR007): sold 50 days ago $12,500 (bought 60 days ago $10,500), delivered 45 days ago, dealer paid 40 days ago; buyer TEST REP A $150 and seller TEST REP B $100 both PAID 35 days ago.",
      "P7 BUYBACK row: TESTPAYR000000007BB, stock TPAYR007BB, Wholesale PHOENIX, bought back 7 days ago from TEST DEALER PAYROLL for $12,500, unsold. On the wholesale run this raises a SUGGESTED $100 buyback chargeback for TEST REP B: 'Buyback - seller flat paid <35 days ago> on TPAYR007'.",
      "Totals (summary tiles): TEST REP A earned $950 = paid $300 + due $350 + waiting $300. TEST REP B earned $500 = paid $200 + due $100 + waiting $200.",
      "Note for testers: closing a pay run stamps every due line in that lane as paid, real local lines included. Clearing payroll-run (or Clear all) undoes the WHOLE run: the run, its sheets and lines are deleted, the paid dates it stamped are blanked again, and bonuses / chargebacks it took go back to open (test ones are deleted).",
    ],
    async create(ctx) {
      const W = { channel: "Wholesale" as const, location: "PHOENIX" as const, sold_to: DEALER.payroll };
      const BC = { channel: "BC regular" as const, location: "PHOENIX" as const };
      const p1 = await car(ctx, "PAYR", { n: 1, ...W, purchase_price: 10000, purchase_date: ctx.d(-30), sale_price: 12000, sale_date: ctx.d(-20), delivered_at: ctx.d(-15), dealer_paid_at: ctx.d(-10), buyer_rep: TEST_REP_A, seller_rep: TEST_REP_B });
      await comm(ctx, p1, "wholesale_buyer", TEST_REP_A, 150);
      await comm(ctx, p1, "wholesale_seller", TEST_REP_B, 100);
      const p2 = await car(ctx, "PAYR", { n: 2, ...W, purchase_price: 11000, purchase_date: ctx.d(-12), sale_price: 13000, sale_date: ctx.d(-5), buyer_rep: TEST_REP_A, seller_rep: TEST_REP_B });
      await comm(ctx, p2, "wholesale_buyer", TEST_REP_A, 150);
      await comm(ctx, p2, "wholesale_seller", TEST_REP_B, 100);
      const p3 = await car(ctx, "PAYR", { n: 3, ...W, purchase_price: 9500, purchase_date: ctx.d(-20), sale_price: 11500, sale_date: ctx.d(-12), delivered_at: ctx.d(-8), buyer_rep: TEST_REP_A });
      await comm(ctx, p3, "wholesale_buyer", TEST_REP_A, 150);
      const p4 = await car(ctx, "PAYR", { n: 4, ...W, purchase_price: 12000, purchase_date: ctx.d(-70), sale_price: 14000, sale_date: ctx.d(-60), delivered_at: ctx.d(-55), dealer_paid_at: ctx.d(-50), buyer_rep: TEST_REP_A, seller_rep: TEST_REP_B });
      await comm(ctx, p4, "wholesale_buyer", TEST_REP_A, 150, ctx.d(-45));
      await comm(ctx, p4, "wholesale_seller", TEST_REP_B, 100, ctx.d(-45));
      const p5 = await car(ctx, "PAYR", { n: 5, ...BC, purchase_price: 7000, purchase_date: ctx.d(-14), paid_for_at: ctx.d(-12) });
      await comm(ctx, p5, "bc_buyer", TEST_REP_A, 200);
      const p6 = await car(ctx, "PAYR", { n: 6, ...BC, purchase_price: 6500, purchase_date: ctx.d(-3) });
      await comm(ctx, p6, "bc_buyer", TEST_REP_B, 100);
      const p7 = await car(ctx, "PAYR", { n: 7, ...W, purchase_price: 10500, purchase_date: ctx.d(-60), sale_price: 12500, sale_date: ctx.d(-50), delivered_at: ctx.d(-45), dealer_paid_at: ctx.d(-40), buyer_rep: TEST_REP_A, seller_rep: TEST_REP_B });
      await comm(ctx, p7, "wholesale_buyer", TEST_REP_A, 150, ctx.d(-35));
      await comm(ctx, p7, "wholesale_seller", TEST_REP_B, 100, ctx.d(-35));
      await car(ctx, "PAYR", { n: 7, bb: true, channel: "Wholesale", location: "PHOENIX", purchase_price: 12500, purchase_date: ctx.d(-7), from_raw: DEALER.payroll });
    },
  },
  {
    id: "rep-cars",
    code: "REPS",
    label: "Rep cars",
    summary: "Cars bought and sold by the dev wholesale rep (CASEY ARAGON) and by TEST REP C, for rep scoping, look-up and no-pack checks.",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      "All: Wholesale PHOENIX, pack $250, sold this year to TEST DEALER REPS. Commission $150 to the buyer, $100 to the seller.",
      "R1 TESTREPS000000001 (TREPS001): bought 40 days ago $10,000, sold 30 days ago $12,000, delivered 25 days ago, dealer paid 20 days ago. Buyer CASEY ARAGON, seller TEST REP C. Gross $1,750.",
      "R2 TESTREPS000000002 (TREPS002): bought 35 days ago $11,000, sold 25 days ago $13,500, delivered 20 days ago, not paid. Buyer CASEY ARAGON, seller TEST REP C. Gross $2,250.",
      "R3 TESTREPS000000003 (TREPS003): bought 20 days ago $9,000, sold 10 days ago $10,000, not delivered, not paid (an open car). Buyer CASEY ARAGON, seller TEST REP C. Gross $750.",
      "R4 TESTREPS000000004 (TREPS004): bought 30 days ago $14,000, sold 22 days ago $16,000, delivered 18 days ago, dealer paid 15 days ago. Buyer TEST REP C, seller CASEY ARAGON. Gross $1,750.",
      "R5 TESTREPS000000005 (TREPS005): bought 28 days ago $12,000, sold 18 days ago $13,000, delivered 14 days ago, dealer paid 12 days ago. Buyer TEST REP C, seller CASEY ARAGON. Gross $750.",
      "R6 TESTREPS000000006 (TREPS006): bought 25 days ago $8,000, sold 15 days ago $9,500, delivered 10 days ago, dealer paid 8 days ago. Buyer TEST REP D, seller TEST REP C: NOT Casey's (he must not see it in his list, but can look it up by VIN / stock number with restricted fields only).",
      "R7 TESTREPS000000007 (TREPS007): bought 6 days ago $15,000 by CASEY ARAGON, unsold (buyer commission $150).",
      "So with these alone: CASEY ARAGON bought 3 and sold 2 of the TEST cars sold this year; TEST REP C bought 2 and sold 4; TEST REP D bought 1. Casey's own commissions on the TEST cars: $800 ($150 x 4 as buyer incl. R7, $100 x 2 as seller).",
    ],
    async create(ctx) {
      const W = { channel: "Wholesale" as const, location: "PHOENIX" as const, sold_to: DEALER.reps };
      const sold = async (n: number, buyer: string, seller: string, o: Partial<CarSpec> & { purchase_price: number; purchase_date: string; sale_price: number; sale_date: string }) => {
        const id = await car(ctx, "REPS", { n, ...W, ...o, buyer_rep: buyer, seller_rep: seller });
        await comm(ctx, id, "wholesale_buyer", buyer, 150);
        await comm(ctx, id, "wholesale_seller", seller, 100);
      };
      await sold(1, CASEY, TEST_REP_C, { purchase_price: 10000, purchase_date: ctx.d(-40), sale_price: 12000, sale_date: ctx.d(-30), delivered_at: ctx.d(-25), dealer_paid_at: ctx.d(-20) });
      await sold(2, CASEY, TEST_REP_C, { purchase_price: 11000, purchase_date: ctx.d(-35), sale_price: 13500, sale_date: ctx.d(-25), delivered_at: ctx.d(-20) });
      await sold(3, CASEY, TEST_REP_C, { purchase_price: 9000, purchase_date: ctx.d(-20), sale_price: 10000, sale_date: ctx.d(-10) });
      await sold(4, TEST_REP_C, CASEY, { purchase_price: 14000, purchase_date: ctx.d(-30), sale_price: 16000, sale_date: ctx.d(-22), delivered_at: ctx.d(-18), dealer_paid_at: ctx.d(-15) });
      await sold(5, TEST_REP_C, CASEY, { purchase_price: 12000, purchase_date: ctx.d(-28), sale_price: 13000, sale_date: ctx.d(-18), delivered_at: ctx.d(-14), dealer_paid_at: ctx.d(-12) });
      await sold(6, TEST_REP_D, TEST_REP_C, { purchase_price: 8000, purchase_date: ctx.d(-25), sale_price: 9500, sale_date: ctx.d(-15), delivered_at: ctx.d(-10), dealer_paid_at: ctx.d(-8) });
      const r7 = await car(ctx, "REPS", { n: 7, channel: "Wholesale", location: "PHOENIX", purchase_price: 15000, purchase_date: ctx.d(-6), buyer_rep: CASEY });
      await comm(ctx, r7, "wholesale_buyer", CASEY, 150);
    },
  },
  {
    id: "d2d-unwind",
    code: "D2DU",
    label: "D2D deals and an unwind",
    summary: "Dealer to Dealer deals in the D2D book: a normal one, a losing one, and an original with its BB unwind.",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      "All: no pack. Commission by rule (none typed): 10% of the sale fee to the rep who brought the car in (TEST REP A), 10% of the buy fee to the rep who sold it (TEST REP B).",
      "D1 normal: TESTD2DU000000001, stock TD2DU001, 2020 Chevrolet Malibu LT, sold 10 days ago, from TEST D2D DEALER A to TEST D2D DEALER B, vehicle price $18,000, sale fee $300, buy fee $400, goodwill $0, collected 5 days ago. Gross $700, commission $30 + $40, net $630.",
      "D2 losing: TESTD2DU000000002, stock TD2DU002, 2017 BMW 328i, sold 8 days ago, from TEST D2D DEALER A to TEST D2D DEALER C, vehicle price $22,000, sale fee $200, buy fee $250, goodwill $600, NOT collected. Gross -$150, commission $20 + $25, net -$195.",
      "D3 original: TESTD2DU000000003, stock TD2DU003, 2016 Toyota Tacoma SR5, sold 20 days ago, from TEST D2D DEALER A to TEST D2D DEALER B, vehicle price $16,000, sale fee $300, buy fee $300, collected 15 days ago. Gross $600, commission $30 + $30, net $540.",
      "D4 unwind of D3: TESTD2DU000000003BB, stock TD2DU003BB, 6 days ago, the dealers swapped (from TEST D2D DEALER B to TEST D2D DEALER A), vehicle price $16,000, no fees. Shown as an unwind of TD2DU003 and held out of every total.",
      "So live TEST deals: 3, gross $1,150, net $975, value moved $56,000; 1 losing (-$150); 1 not collected; 1 unwind.",
    ],
    async create(ctx) {
      const deal = (n: number, o: Record<string, unknown>, bb = false) =>
        ctx.insert("stock_data", "d2d_deal", {
          vin: vin("D2DU", n, bb),
          stock_number: stock("D2DU", n, bb),
          enter_date: o.sale_date,
          buyer_rep: TEST_REP_A,
          seller_rep: TEST_REP_B,
          created_by: `test-data:${ctx.scenario}`,
          updated_at: ctx.sd.fn.now(),
          ...o,
        });
      await deal(1, { year: "2020", make: "Chevrolet", model: "Malibu LT", sale_date: ctx.d(-10), from_dealer: DEALER.d2dA, sold_to: DEALER.d2dB, vehicle_price: 18000, sale_fee: 300, buy_fee: 400, goodwill: 0, sale_paid_at: ctx.d(-5) });
      await deal(2, { year: "2017", make: "BMW", model: "328i", sale_date: ctx.d(-8), from_dealer: DEALER.d2dA, sold_to: DEALER.d2dC, vehicle_price: 22000, sale_fee: 200, buy_fee: 250, goodwill: 600 });
      await deal(3, { year: "2016", make: "Toyota", model: "Tacoma SR5", sale_date: ctx.d(-20), from_dealer: DEALER.d2dA, sold_to: DEALER.d2dB, vehicle_price: 16000, sale_fee: 300, buy_fee: 300, goodwill: 0, sale_paid_at: ctx.d(-15) });
      await deal(3, { year: "2016", make: "Toyota", model: "Tacoma SR5", sale_date: ctx.d(-6), from_dealer: DEALER.d2dB, sold_to: DEALER.d2dA, vehicle_price: 16000, sale_fee: 0, buy_fee: 0, goodwill: 0 }, true);
    },
  },
  {
    id: "titles-driveway",
    code: "TITL",
    label: "Titles and driveway",
    summary: "Title cases (paid for with no title, in the post, at the auction, title sent) and driveway register rows (standing, gone not ticked, not in the book).",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      "T1 TESTTITL000000001 (TTITL001): BC regular PHOENIX, bought 40 days ago $9,000, PAID FOR 38 days ago, no title, unsold: under 'Paid for, no title' (unsold), 38 days since paid (over 30).",
      "T2 TESTTITL000000002 (TTITL002): Wholesale PHOENIX, bought 25 days ago $12,000, paid for 24 days ago, sold 10 days ago to TEST DEALER TITLES for $14,000, not paid by the dealer; title SHIPPED to us 9 days ago by TEST AUCTION, tracking 1ZTEST0000000002: 'In the post', 9 days (stale, over 7), sold and owed.",
      "T3 TESTTITL000000003 (TTITL003): Wholesale PHOENIX, bought 30 days ago $13,000, paid for 29 days ago, sold 20 days ago to TEST DEALER TITLES for $15,000, delivered 18 days ago, dealer paid 5 days ago; title Clear, number A123450003 (AZ), title SENT to the dealer 15 days ago: held, settled, not on any chase list.",
      "T4 TESTTITL000000004 (TTITL004): BC fleet DALLAS, bought 5 days ago $11,000, paid for 4 days ago; title PRESENT at TEST AUCTION 3 days ago (not shipped): 'At the auction', unsold.",
      "DW1 TESTTITL000000005 (TTITL005): BC driveway PHOENIX, bought 12 days ago $8,000, paid for 11 days ago, sold 10 days ago to TEST DEALER TITLES for $9,000, not delivered. Driveway register: 2018 Nissan Altima, sold 10 days ago, AZ, seller TEST REP A, not ticked: STILL STANDING, 10 days.",
      "DW2 TESTTITL000000006 (TTITL006): BC driveway PHOENIX, bought 22 days ago $7,500, paid for 21 days ago, sold 20 days ago to TEST DEALER TITLES for $8,500, delivered 14 days ago in the book. Register: 2017 Ford Fusion, sold 20 days ago, AZ, seller TEST REP A, not ticked: GONE, NOT TICKED (closed by the book).",
      "DW3 register only: TESTTITL000000007, 2015 Kia Optima, sold 9 days ago, AZ, seller TEST REP B, not in the book: listed under 'not in the book', and (not ticked) also counted as still standing, 9 days. So the TEST rows give: 3 on the register, 2 matched, 2 still standing (DW1 10 days, DW3 9 days), 1 gone not ticked (DW2).",
    ],
    async create(ctx) {
      const W = { location: "PHOENIX" as const };
      await car(ctx, "TITL", { n: 1, ...W, channel: "BC regular", purchase_price: 9000, purchase_date: ctx.d(-40), paid_for_at: ctx.d(-38) });
      await car(ctx, "TITL", {
        n: 2, ...W, channel: "Wholesale", purchase_price: 12000, purchase_date: ctx.d(-25), paid_for_at: ctx.d(-24), sale_price: 14000, sale_date: ctx.d(-10), sold_to: DEALER.titles,
        extra: { title_shipped_at: ctx.d(-9), title_ship_source: "TEST AUCTION", title_ship_tracking: "1ZTEST0000000002", title_ship_to: "PHOENIX" },
      });
      await car(ctx, "TITL", {
        n: 3, ...W, channel: "Wholesale", purchase_price: 13000, purchase_date: ctx.d(-30), paid_for_at: ctx.d(-29), sale_price: 15000, sale_date: ctx.d(-20), sold_to: DEALER.titles,
        delivered_at: ctx.d(-18), dealer_paid_at: ctx.d(-5), title_status: "Clear", extra: { title_number: "A123450003", title_state: "AZ", title_sent_at: ctx.d(-15) },
      });
      await car(ctx, "TITL", {
        n: 4, location: "DALLAS", channel: "BC fleet", purchase_price: 11000, purchase_date: ctx.d(-5), paid_for_at: ctx.d(-4),
        extra: { title_present_at: ctx.d(-3), title_present_source: "TEST AUCTION", title_present_held_at: "TEST AUCTION DALLAS" },
      });
      await car(ctx, "TITL", { n: 5, ...W, channel: "BC driveway", purchase_price: 8000, purchase_date: ctx.d(-12), paid_for_at: ctx.d(-11), sale_price: 9000, sale_date: ctx.d(-10), sold_to: DEALER.titles });
      await car(ctx, "TITL", { n: 6, ...W, channel: "BC driveway", purchase_price: 7500, purchase_date: ctx.d(-22), paid_for_at: ctx.d(-21), sale_price: 8500, sale_date: ctx.d(-20), sold_to: DEALER.titles, delivered_at: ctx.d(-14) });
      const reg = (n: number, o: Record<string, unknown>) => ctx.insert("stock_data", "driveway_register", { vin: vin("TITL", n), state: "AZ", marked_delivered: false, note: "TEST DATA", ...o });
      await reg(5, { sold_date: ctx.d(-10), year: "2018", make: "Nissan", model: "Altima", seller: TEST_REP_A });
      await reg(6, { sold_date: ctx.d(-20), year: "2017", make: "Ford", model: "Fusion", seller: TEST_REP_A });
      await reg(7, { sold_date: ctx.d(-9), year: "2015", make: "Kia", model: "Optima", seller: TEST_REP_B });
    },
  },
  // payroll package (2026-12-04): the retail lane and a negative buyer commission
  {
    id: "payroll-extra",
    code: "PAYX",
    label: "Payroll: retail and a losing car",
    summary: "Retail cars (funded typed, funded by the sale paid date, not funded) for the Retail pay run, and a wholesale car with a negative buyer commission for Settings > Book Rules (Payroll).",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      "All: PHOENIX, sold to TEST DEALER PAYROLL X. X1 to X3 are retail cars (they have a RETAIL GROSS), so with Settings > Book Rules (Payroll) as it starts they pay on the Retail run, not the Wholesale one.",
      "X1 TESTPAYX000000001 (TPAYX001): Wholesale, bought 30 days ago $15,000, sold 20 days ago $18,000, RETAIL GROSS $2,000, FUNDED DATE typed 4 days ago, no sale paid date. Buyer TEST REP E $150: DUE on the Retail run (funded).",
      "X2 TESTPAYX000000002 (TPAYX002): Wholesale, bought 25 days ago $12,000, sold 15 days ago $14,000, RETAIL GROSS $1,200, no funded date, SALE PAID DATE 3 days ago. Buyer TEST REP E $120: DUE on the Retail run only while 'Sale paid date counts as funded' is on; off, it waits on 'not funded yet'.",
      "X3 TESTPAYX000000003 (TPAYX003): Wholesale, bought 10 days ago $11,000, sold 5 days ago $12,500, RETAIL GROSS $900, not funded, not paid. Buyer TEST REP E $100: WAITING on 'not funded yet' on the Retail run.",
      "X4 TESTPAYX000000004 (TPAYX004): Wholesale, no retail gross, bought 30 days ago $13,000, sold 20 days ago $12,000 (a losing car), delivered 15 days ago, dealer paid 10 days ago. Buyer TEST REP F -$250, seller TEST REP E $100: both due on the Wholesale run. With 'Take a negative buyer commission off pay' off, TEST REP F's -$250 is listed under 'Negative buyer commission not taken off pay' and TEST REP F has no sheet.",
      "So, as Settings > Book Rules (Payroll) starts: Retail run TEST REP E $270 (X1 $150 + X2 $120), waiting $100 (X3); Wholesale run TEST REP E $100, TEST REP F -$250.",
    ],
    async create(ctx) {
      await ctx.sd.raw("ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS retail_gross numeric(12,2), ADD COLUMN IF NOT EXISTS funded_at date");
      const W = { channel: "Wholesale" as const, location: "PHOENIX" as const, sold_to: DEALER.payrollX };
      const x1 = await car(ctx, "PAYX", { n: 1, ...W, purchase_price: 15000, purchase_date: ctx.d(-30), sale_price: 18000, sale_date: ctx.d(-20), buyer_rep: TEST_REP_E, extra: { retail_gross: 2000, funded_at: ctx.d(-4) } });
      await comm(ctx, x1, "wholesale_buyer", TEST_REP_E, 150);
      const x2 = await car(ctx, "PAYX", { n: 2, ...W, purchase_price: 12000, purchase_date: ctx.d(-25), sale_price: 14000, sale_date: ctx.d(-15), dealer_paid_at: ctx.d(-3), buyer_rep: TEST_REP_E, extra: { retail_gross: 1200 } });
      await comm(ctx, x2, "wholesale_buyer", TEST_REP_E, 120);
      const x3 = await car(ctx, "PAYX", { n: 3, ...W, purchase_price: 11000, purchase_date: ctx.d(-10), sale_price: 12500, sale_date: ctx.d(-5), buyer_rep: TEST_REP_E, extra: { retail_gross: 900 } });
      await comm(ctx, x3, "wholesale_buyer", TEST_REP_E, 100);
      const x4 = await car(ctx, "PAYX", { n: 4, ...W, purchase_price: 13000, purchase_date: ctx.d(-30), sale_price: 12000, sale_date: ctx.d(-20), delivered_at: ctx.d(-15), dealer_paid_at: ctx.d(-10), buyer_rep: TEST_REP_F, seller_rep: TEST_REP_E });
      await comm(ctx, x4, "wholesale_buyer", TEST_REP_F, -250);
      await comm(ctx, x4, "wholesale_seller", TEST_REP_E, 100);
    },
  },
  // dashboard-d2d package (2026-12-04)
  {
    id: "retail-leg",
    code: "RETL",
    label: "Retail second leg",
    summary: "Two cars sold this year that went on to retail, with the STOCK_DATA sheet's retail columns, for the Dashboard's GPU + back-end tiles and \"Retail: the second leg\".",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      "R1: TESTRETL000000001, stock TRETL001, Wholesale PHOENIX, bought 40 days ago for $10,000 (pack $250), sold 20 days ago to OVERSTOCK for $11,000, with a retail PDI line of $500 (TEST RETAIL VENDOR). Retail columns: RETAIL TOTAL $2,000, RETAIL PDI $500, RETAIL GROSS $1,500, DOC $225, RECON FEE $300, TOTAL GROSS $2,775. The book's gross, its wholesale leg, is $750 (11,000 - 10,250); the $500 retail PDI comes off once, in the retail gross.",
      "R2: TESTRETL000000002, stock TRETL002, Wholesale DALLAS, bought 30 days ago for $9,000 (pack $350), sold 10 days ago to OVERSTOCK for $9,800. Retail columns: RETAIL TOTAL $1,200, RETAIL PDI $0, RETAIL GROSS $1,200, DOC $225, RECON FEE $0, TOTAL GROSS $1,875. Gross $450.",
      "So, if the book has no other retail figures: back-end $3,450 (retail gross $2,700 + doc $450 + recon fees $300) across 2 cars; the second leg: wholesale leg $1,200, retail total $3,200, less retail PDI $500, retail gross $2,700, doc $450, recon fee $300, TOTAL GROSS $4,650 ($2,325 a car).",
    ],
    async create(ctx) {
      await ctx.sd.raw(RETAIL_COLUMNS_SQL); // the retail columns, in this transaction
      const r1 = await car(ctx, "RETL", {
        n: 1, channel: "Wholesale", location: "PHOENIX", purchase_price: 10000, purchase_date: ctx.d(-40), sale_price: 11000, sale_date: ctx.d(-20), sold_to: "OVERSTOCK",
        extra: { retail_total: 2000, retail_pdi_total: 500, retail_gross: 1500, retail_doc: 225, retail_recon_fee: 300, retail_total_gross: 2775 },
      });
      await ctx.insert("stock_data", "vehicle_cost_line", { vehicle_id: r1, cost_type: "retail_pdi", description: "TEST retail recon", amount: 500, vendor: "TEST RETAIL VENDOR", line_date: ctx.d(-15) });
      await car(ctx, "RETL", {
        n: 2, channel: "Wholesale", location: "DALLAS", purchase_price: 9000, purchase_date: ctx.d(-30), sale_price: 9800, sale_date: ctx.d(-10), sold_to: "OVERSTOCK",
        extra: { retail_total: 1200, retail_pdi_total: 0, retail_gross: 1200, retail_doc: 225, retail_recon_fee: 0, retail_total_gross: 1875 },
      });
    },
  },
  {
    id: "adjustments",
    code: "ADJS",
    label: "Standing adjustments",
    summary: "Two standing adjustment rules with one test dealer (one still running, one ended) and three cars sold to that dealer, for the Standing adjustments card on Rules & Data Check and the Adjustments band on the car page.",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      `Rule 1: ${DEALER.adj} · transportation assistance · $200 · against fees · when buy fee is $350 · from 60 days ago, still running.`,
      `Rule 2: ${DEALER.adj} · outside commission · $100 · against gross · any buy fee · from 60 days ago to 31 days ago (ended).`,
      `A1: TESTADJS000000001, stock TADJS001, Wholesale PHOENIX, bought 30 days ago for $10,000 (pack $250), sold 20 days ago to ${DEALER.adj} for $12,000, buy fee $350. Gross $1,400. Hit by rule 1 only (rule 2 had ended).`,
      `A2: TESTADJS000000002, stock TADJS002, Wholesale PHOENIX, bought 50 days ago for $9,000 (pack $250), sold 40 days ago to ${DEALER.adj} for $10,500, buy fee $350. Gross $900. Buyer ${TEST_REP_A} $400 keyed, seller ${TEST_REP_B} $100 flat. Hit by both rules: adjusted gross $800, the split starts at $700, buyer 50% by the rule $350 ($50 under the $400 keyed), fee kept $150.`,
      `A3: TESTADJS000000003, stock TADJS003, Wholesale PHOENIX, bought 15 days ago for $8,000 (pack $250), sold 10 days ago to ${DEALER.adj} for $9,000, buy fee $300. Gross $450. Hit by neither (buy fee is not $350; rule 2 had ended).`,
      "So, with no other rules: rule 1 hits 2 cars ($400), rule 2 hits 1 car ($100); 2 cars give $400 back out of $700 of buy fees, $300 kept; 1 car carries $100 of outside commission.",
    ],
    async create(ctx) {
      await ctx.sd.raw(ADJ_RULE_TABLE_SQL); // the register, in this transaction
      const rule = (o: Record<string, unknown>) => ctx.insert("stock_data", "adj_rule", { dealer: DEALER.adj, note: "TEST DATA", uploaded_by: ctx.by, ...o });
      await rule({ type: "transportation assistance", amount: 200, against: "fees", when_buy_fee: 350, from_date: ctx.d(-60), to_date: null });
      await rule({ type: "outside commission", amount: 100, against: "gross", when_buy_fee: null, from_date: ctx.d(-60), to_date: ctx.d(-31) });
      const W = { channel: "Wholesale" as const, location: "PHOENIX" as const, sold_to: DEALER.adj };
      await car(ctx, "ADJS", { n: 1, ...W, purchase_price: 10000, purchase_date: ctx.d(-30), sale_price: 12000, sale_date: ctx.d(-20), buy_fee: 350 });
      const a2 = await car(ctx, "ADJS", { n: 2, ...W, purchase_price: 9000, purchase_date: ctx.d(-50), sale_price: 10500, sale_date: ctx.d(-40), buy_fee: 350, buyer_rep: TEST_REP_A, seller_rep: TEST_REP_B });
      await comm(ctx, a2, "wholesale_buyer", TEST_REP_A, 400);
      await comm(ctx, a2, "wholesale_seller", TEST_REP_B, 100);
      await car(ctx, "ADJS", { n: 3, ...W, purchase_price: 8000, purchase_date: ctx.d(-15), sale_price: 9000, sale_date: ctx.d(-10), buy_fee: 300 });
    },
  },
  {
    id: "goodwill-register",
    code: "GOOD",
    label: "Goodwill and assistance list",
    summary: "A D2D deal and a book car with goodwill / assistance rows in the GOODWILL_TP_ASSISTANCE list, plus one row that matches nothing, for the Goodwill and assistance card on Dealer to Dealer, the deal page and the car's Adjustments band.",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      `G1 (D2D deal): TESTGOOD000000001, stock TGOOD001, 2019 Honda Accord EX, sold 10 days ago from ${DEALER.gwFrom} to ${DEALER.gwTo} for $20,000; sale fee $300, buy fee $300, its own GOODWILL $50, buyer commission $30, seller commission $30. Without the list: gross $550, net $490.`,
      "List row 1: STOCK TGOOD001 · goodwill · $100 · REASON TEST DATA paint touch-up. It lands on G1: goodwill $150 ($50 own + $100 from the list), gross $450, net $390.",
      `G2 (book car): TESTGOOD000000002, stock TGOOD002, Wholesale PHOENIX, bought 30 days ago for $10,000 (pack $250), sold 15 days ago to ${DEALER.gwTo} for $11,500, buy fee $350. Gross $900.`,
      `List row 2: VIN TESTGOOD000000002 · transportation assistance · $75 · COMPANY ${DEALER.gwTo} · not paid. It lands on G2's Adjustments band (out of the fee): fee kept $275, gross untouched.`,
      "List row 3: STOCK TGOOD999 · goodwill · $40. Matches nothing: listed as not matched, counted nowhere.",
    ],
    async create(ctx) {
      await ctx.sd.raw(CAR_ADJ_TABLE_SQL); // the list, in this transaction
      await ctx.insert("stock_data", "d2d_deal", {
        vin: vin("GOOD", 1), stock_number: stock("GOOD", 1), enter_date: ctx.d(-10), sale_date: ctx.d(-10), year: "2019", make: "Honda", model: "Accord EX",
        from_dealer: DEALER.gwFrom, sold_to: DEALER.gwTo, vehicle_price: 20000, sale_fee: 300, buy_fee: 300, goodwill: 50, buyer_comm: 30, seller_comm: 30,
        buyer_rep: TEST_REP_A, seller_rep: TEST_REP_B, created_by: `test-data:${ctx.scenario}`, updated_at: ctx.sd.fn.now(),
      });
      await car(ctx, "GOOD", { n: 2, channel: "Wholesale", location: "PHOENIX", purchase_price: 10000, purchase_date: ctx.d(-30), sale_price: 11500, sale_date: ctx.d(-15), sold_to: DEALER.gwTo, buy_fee: 350 });
      const row = (o: Record<string, unknown>) => ctx.insert("stock_data", "car_adjustment", { uploaded_by: ctx.by, ...o });
      await row({ stock_number: stock("GOOD", 1), type: "goodwill", amount: 100, note: "TEST DATA paint touch-up", adj_date: ctx.d(-9) });
      await row({ vin: vin("GOOD", 2), type: "transportation assistance", amount: 75, company: DEALER.gwTo, note: "TEST DATA", adj_date: ctx.d(-14) });
      await row({ stock_number: stock("GOOD", 999), type: "goodwill", amount: 40, note: "TEST DATA (matches nothing)" });
    },
  },
  {
    id: "d2d-costs",
    code: "D2DC",
    label: "D2D transport and PDI",
    summary: "Two D2D deals with lines in the AUCTION_IN_TRANS / OUT_TRANS / KICK_TRANS / PDI sheets (one deal with its own IN / OUT TRANS typed, one without), plus a line that matches no deal, for the Transport and PDI card on Dealer to Dealer, the deal page and the setting \"Count the D2D deals' own transport and PDI\".",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      `C1 (D2D deal): TESTD2DC000000001, stock TD2DC001, 2018 Ford F-150 XLT, sold 12 days ago from ${DEALER.costFrom} to ${DEALER.costTo}; sale fee $300, buy fee $300, CHARGED TRANS $1,000, IN TRANS $200, OUT TRANS $600, TRANS PROFIT $200, commissions $30 + $30.`,
      "C1 lines: AUCTION_IN_TRANS $200 (TEST HAULER, the same bill as its IN TRANS), AUCTION_OUT_TRANS $650 (does not agree with its OUT TRANS $600: the deal's own $600 is used and the data check lists it), AUCTION_PDI $150 (TEST PDI VENDOR).",
      "C1 with the setting on (the default): gross $650 ($300 + $300 + $200 margin - $150 PDI), net $590. Setting off: gross $800, net $740.",
      `C2 (D2D deal): TESTD2DC000000002, stock TD2DC002, 2017 Nissan Rogue SV, sold 6 days ago from ${DEALER.costFrom} to ${DEALER.costTo}; sale fee $250, buy fee $250, CHARGED TRANS $900, no IN / OUT TRANS or TRANS PROFIT typed, commissions $25 + $25.`,
      "C2 lines: AUCTION_IN_TRANS $300, AUCTION_OUT_TRANS $400 (they stand in for its blank IN / OUT TRANS), AUCTION_KICK_TRANS $120. Setting on: in $300 and out $400 shown \"from AUCTION_IN_TRANS / OUT_TRANS\", transport margin worked out $200 ($900 - 300 - 400), gross $580 ($500 + $200 - $120 kicked transport), net $530. Setting off: no in / out, margin worked out $900 (charged only, as the sheet's formula would), gross $1,400, net $1,350. With \"Work out a D2D deal's blank transport margin\" also off: margin $0, gross $380 (costs on) or $500 (costs off).",
      "A line that matches nothing: AUCTION_PDI, STOCK TD2DC999, $50: listed in red as not matched, counted nowhere.",
    ],
    async create(ctx) {
      await ctx.sd.raw(D2D_COST_TABLE_SQL); // the lines' table, in this transaction
      const deal = (n: number, o: Record<string, unknown>) =>
        ctx.insert("stock_data", "d2d_deal", {
          vin: vin("D2DC", n), stock_number: stock("D2DC", n), enter_date: o.sale_date, from_dealer: DEALER.costFrom, sold_to: DEALER.costTo,
          buyer_rep: TEST_REP_A, seller_rep: TEST_REP_B, created_by: `test-data:${ctx.scenario}`, updated_at: ctx.sd.fn.now(), ...o,
        });
      await deal(1, { year: "2018", make: "Ford", model: "F-150 XLT", sale_date: ctx.d(-12), vehicle_price: 24000, sale_fee: 300, buy_fee: 300, charged_trans: 1000, in_trans: 200, out_trans: 600, trans_profit: 200, buyer_comm: 30, seller_comm: 30 });
      await deal(2, { year: "2017", make: "Nissan", model: "Rogue SV", sale_date: ctx.d(-6), vehicle_price: 15000, sale_fee: 250, buy_fee: 250, charged_trans: 900, buyer_comm: 25, seller_comm: 25 });
      const line = (o: Record<string, unknown>) => ctx.insert("stock_data", "d2d_cost_line", { uploaded_by: ctx.by, ...o });
      await line({ kind: "in_trans", stock_number: stock("D2DC", 1), description: "TEST FROM DEALER TO LOT", amount: 200, vendor: "TEST HAULER", check_number: "9001", line_date: ctx.d(-13) });
      await line({ kind: "out_trans", stock_number: stock("D2DC", 1), description: "TEST LOT TO BUYER", amount: 650, vendor: "TEST HAULER", check_number: "9002", line_date: ctx.d(-11) });
      await line({ kind: "pdi", stock_number: stock("D2DC", 1), description: "TEST PDI", amount: 150, vendor: "TEST PDI VENDOR", line_date: ctx.d(-12) });
      await line({ kind: "in_trans", vin: vin("D2DC", 2), description: "TEST INBOUND", amount: 300, vendor: "TEST HAULER", line_date: ctx.d(-7) });
      await line({ kind: "out_trans", stock_number: stock("D2DC", 2), description: "TEST OUTBOUND", amount: 400, vendor: "TEST HAULER", line_date: ctx.d(-5) });
      await line({ kind: "kick_trans", stock_number: stock("D2DC", 2), description: "TEST KICKED BACK", amount: 120, vendor: "TEST HAULER", line_date: ctx.d(-3) });
      await line({ kind: "pdi", stock_number: stock("D2DC", 999), description: "TEST (matches nothing)", amount: 50, vendor: "TEST PDI VENDOR" });
    },
  },
  {
    id: "d2d-blanks",
    code: "D2DB",
    label: "D2D blanks and an unwind",
    summary: "A D2D deal with its transport margin and one side's commission left blank, and a deal with its unwind (BB), for the values worked out when blank and the setting \"Take both halves of a D2D unwind out of the figures\".",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      `B1: TESTD2DB000000001, stock TD2DB001, 2019 Chevrolet Equinox LT, sold 15 days ago from ${DEALER.blankA} to ${DEALER.blankB}; sale fee $300, buy fee $400, CHARGED TRANS $1,000, IN TRANS $250, OUT TRANS $500, TRANS PROFIT blank; brought in by ${TEST_REP_A} (BUYER COMM $30), sold by ${TEST_REP_B} (SELLER COMM blank).`,
      "B1 with \"Work out a D2D deal's blank transport margin and commission\" on (the default): margin $250 worked out (1,000 - 250 - 500), seller commission $40 worked out (10% of the $400 buy fee), gross $950, net $880. Off: margin $0, seller commission $0, gross $700, net $670.",
      `B2: TESTD2DB000000002, stock TD2DB002, 2016 Honda Civic EX, sold 20 days ago from ${DEALER.blankA} to ${DEALER.blankB}; sale fee $300, buy fee $300, commissions $30 + $30: gross $600, net $540.`,
      `B2 unwind: TESTD2DB000000002BB, stock TD2DB002BB, 5 days ago from ${DEALER.blankB} back to ${DEALER.blankA}, no fees, the sheet's GROSS -$600. Always left out of the figures. With "Take both halves of a D2D unwind out of the figures" off (the default) B2 still counts; on, B2 is left out too.`,
      "So these deals add: setting off, 2 deals, gross $1,550 ($950 + $600); setting on, 1 deal, gross $950.",
    ],
    async create(ctx) {
      const deal = (n: number, o: Record<string, unknown>, bb = false) =>
        ctx.insert("stock_data", "d2d_deal", {
          vin: vin("D2DB", n, bb), stock_number: stock("D2DB", n, bb), enter_date: o.sale_date, created_by: `test-data:${ctx.scenario}`, updated_at: ctx.sd.fn.now(), ...o,
        });
      await deal(1, {
        year: "2019", make: "Chevrolet", model: "Equinox LT", sale_date: ctx.d(-15), from_dealer: DEALER.blankA, sold_to: DEALER.blankB, vehicle_price: 19000,
        sale_fee: 300, buy_fee: 400, charged_trans: 1000, in_trans: 250, out_trans: 500, buyer_rep: TEST_REP_A, seller_rep: TEST_REP_B, buyer_comm: 30,
      });
      await deal(2, {
        year: "2016", make: "Honda", model: "Civic EX", sale_date: ctx.d(-20), from_dealer: DEALER.blankA, sold_to: DEALER.blankB, vehicle_price: 12000,
        sale_fee: 300, buy_fee: 300, buyer_rep: TEST_REP_A, seller_rep: TEST_REP_B, buyer_comm: 30, seller_comm: 30,
      });
      await deal(2, {
        year: "2016", make: "Honda", model: "Civic EX", sale_date: ctx.d(-5), from_dealer: DEALER.blankB, sold_to: DEALER.blankA, vehicle_price: 12000,
        sale_fee: 0, buy_fee: 0, gross: -600, buyer_comm: 0, seller_comm: 0,
      }, true);
    },
  },
  // titles-dealers-reps package (2026-12-04)
  {
    id: "delivered-sheet",
    code: "DLVR",
    label: "Delivered sheet",
    summary: "Sold cars with no delivered date, for the DELIVERED upload: one the dealer has paid (its commission waits for a delivered date), one unpaid, one the book already has a date for.",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      "All: Wholesale PHOENIX, pack $250, sold to TEST DEALER DELIVERED, buyer TEST REP E.",
      "L1 TESTDLVR000000001 (TDLVR001): bought 30 days ago $10,000, sold 15 days ago $12,000, dealer PAID 5 days ago, NOT delivered. Buyer TEST REP E $150, waiting on 'delivery date'.",
      "L2 TESTDLVR000000002 (TDLVR002): bought 20 days ago $9,000, sold 10 days ago $10,500, not paid, not delivered. Buyer TEST REP E $150.",
      "L3 TESTDLVR000000003 (TDLVR003): bought 25 days ago $11,000, sold 18 days ago $13,000, DELIVERED 12 days ago in the book, not paid.",
    ],
    async create(ctx) {
      const W = { channel: "Wholesale" as const, location: "PHOENIX" as const, sold_to: DEALER.delivered, buyer_rep: TEST_REP_E };
      const l1 = await car(ctx, "DLVR", { n: 1, ...W, purchase_price: 10000, purchase_date: ctx.d(-30), sale_price: 12000, sale_date: ctx.d(-15), dealer_paid_at: ctx.d(-5) });
      await comm(ctx, l1, "wholesale_buyer", TEST_REP_E, 150);
      const l2 = await car(ctx, "DLVR", { n: 2, ...W, purchase_price: 9000, purchase_date: ctx.d(-20), sale_price: 10500, sale_date: ctx.d(-10) });
      await comm(ctx, l2, "wholesale_buyer", TEST_REP_E, 150);
      await car(ctx, "DLVR", { n: 3, ...W, purchase_price: 11000, purchase_date: ctx.d(-25), sale_price: 13000, sale_date: ctx.d(-18), delivered_at: ctx.d(-12) });
    },
  },
  {
    id: "proposals",
    code: "PROP",
    label: "Proposed changes waiting",
    summary: "A Buy Center car with two changes proposed from outside Stock Data (as the Vehicle Buyers MCP sends them), waiting on the Proposed Changes page. Nothing in the book changes until one is approved.",
    systems: ["stock_data"],
    pulls: [],
    creates: [
      "Car TESTPROP000000001, stock TPROP001, BC regular, PHOENIX, bought 5 days ago for $9,000, not paid for yet; one Buy Center line typed in by hand: TEST REP A $200.",
      "Proposed by TEST PROPOSER (test-proposer@example.com): purchase price $9,500 and paid for today, why \"price was wrong on the bill of sale\".",
      "Proposed by TEST PROPOSER: Buy Center commission TEST REP A $300 (approving it changes the $200 line, it does not add a second).",
    ],
    async create(ctx) {
      await ensureProposalTables();
      const id = await car(ctx, "PROP", { n: 1, channel: "BC regular", location: "PHOENIX", purchase_price: 9000, purchase_date: ctx.d(-5) });
      const line = await comm(ctx, id, "bc_buyer", TEST_REP_A, 200);
      await ctx.insert("stock_data", "bc_commission_entry", { commission_id: line, added_by: "Test data", note: null }, "commission_id");
      const who = { proposed_by_email: "test-proposer@example.com", proposed_by_name: "TEST PROPOSER" };
      await ctx.insert("stock_data", "change_proposal", { kind: "car", vehicle_id: id, payload: JSON.stringify({ purchase_price: 9500, paid_for_at: ctx.today }), reason: "price was wrong on the bill of sale", ...who });
      await ctx.insert("stock_data", "change_proposal", { kind: "bc_commission", vehicle_id: id, payload: JSON.stringify({ person: TEST_REP_A, amount: 300 }), reason: null, ...who });
    },
  },
];

export const scenarioById = (id: string): ScenarioDef | undefined => SCENARIOS.find((s) => s.id === id);
