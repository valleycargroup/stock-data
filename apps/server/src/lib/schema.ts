import db from "./db";

// Self-healing schema additions, same pattern as auction/fleet-command's
// ensureXColumns() functions: idempotent ALTER TABLE ADD COLUMN IF NOT
// EXISTS, guarded so it only runs once per process. db/init.sql defines the
// starting shape; new columns added later (like these, for VB-818's payroll
// gates) go through here rather than editing that file.
let vehiclePayrollColumnsEnsured = false;

export async function ensureVehiclePayrollColumns() {
  if (vehiclePayrollColumnsEnsured) return;
  await db.raw(`
    ALTER TABLE vehicle
    ADD COLUMN IF NOT EXISTS delivered_at date,
    ADD COLUMN IF NOT EXISTS dealer_paid_at date,
    ADD COLUMN IF NOT EXISTS paid_for_at date
  `);
  vehiclePayrollColumnsEnsured = true;
}

let vehicleSoldToColumnEnsured = false;

export async function ensureVehicleSoldToColumn() {
  if (vehicleSoldToColumnEnsured) return;
  await db.raw(`
    ALTER TABLE vehicle
    ADD COLUMN IF NOT EXISTS sold_to text
  `);
  vehicleSoldToColumnEnsured = true;
}

let vehicleTitleColumnsEnsured = false;

export async function ensureVehicleTitleColumns() {
  if (vehicleTitleColumnsEnsured) return;
  await db.raw(`
    ALTER TABLE vehicle
    ADD COLUMN IF NOT EXISTS title_shipped_at date,
    ADD COLUMN IF NOT EXISTS title_present_at date,
    ADD COLUMN IF NOT EXISTS title_number text,
    ADD COLUMN IF NOT EXISTS title_state text,
    ADD COLUMN IF NOT EXISTS title_notes text,
    -- sent to the buying dealer (Darren's DATE TITLE SENT): what makes a car "fully exposed"
    ADD COLUMN IF NOT EXISTS title_sent_at date
  `);
  // title_notes is deliberately its own column, not a shared "NOTES" field -
  // the 8 Sept handoff flags the source spreadsheet's one shared NOTES
  // column (overwritten, not appended, shared by four departments) as a
  // real data trap. Give admin_title their own field instead of recreating
  // that bug in a database that doesn't need to have it. See VB-831.
  vehicleTitleColumnsEnsured = true;
}

// Driveway is a hand-kept register, not part of the main book - own table,
// matched by VIN for reconciliation. See VB-821.
let driverwayRegisterTableEnsured = false;

export async function ensureDrivewayRegisterTable() {
  if (driverwayRegisterTableEnsured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS driveway_register (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      vin text NOT NULL,
      sold_date date,
      year text,
      make text,
      model text,
      state text,
      seller text,
      marked_delivered boolean NOT NULL DEFAULT false,
      pickup_date date,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_driveway_register_vin ON driveway_register(vin);
  `);
  driverwayRegisterTableEnsured = true;
}

let bankAccountTablesEnsured = false;

export async function ensureBankAccountTables() {
  if (bankAccountTablesEnsured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS bank_account (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      entity text,
      bank text,
      account_name text,
      purpose text,
      last_four text,
      active boolean NOT NULL DEFAULT true,
      note text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS cfas_balance (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      balance_date date NOT NULL,
      account text NOT NULL,
      balance numeric(14,2) NOT NULL,
      source text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_cfas_balance_date ON cfas_balance(balance_date);
  `);
  bankAccountTablesEnsured = true;
}

// The 5-role model from the 8 Sept handoff doc. Only full_admin is
// unrestricted in this pass - the other four roles exist as real,
// login-able accounts with a real role value, but per-role row-level
// scoping (wholesale reps seeing only their own vehicles, etc.) is NOT
// wired into the existing report routes yet - see VB-823's Jira notes for
// what's deferred.
let userTableEnsured = false;

export async function ensureUserTable() {
  if (userTableEnsured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS app_user (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text NOT NULL UNIQUE,
      password_hash text NOT NULL,
      full_name text,
      role text NOT NULL,
      staff_id text,
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    -- role is the person's access group key (Settings > Access, lib/access.ts). The fixed list of six roles
    -- that used to be a CHECK here is now the access_group table (a foreign key added by lib/access.ts).
    ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_role_check;
    -- Settings > Users (lib/accessChanges.ts, routes/users.route.ts):
    --   must_change_password  a temporary password was set (new person, reset): choose your own at sign-in
    --   token_version         in every session token; +1 on a reset, turning off or a password change, so
    --                         older sessions stop working (middleware/requireAuth.ts)
    --   last_login_at         set on each password sign-in
    --   created_by            who added the person (email); null for accounts from the seed script
    --   active_changed_*      the last turn off / on: when, by whom, why (the change log keeps every one)
    ALTER TABLE app_user ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;
    ALTER TABLE app_user ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0;
    ALTER TABLE app_user ADD COLUMN IF NOT EXISTS last_login_at timestamptz;
    ALTER TABLE app_user ADD COLUMN IF NOT EXISTS password_changed_at timestamptz;
    ALTER TABLE app_user ADD COLUMN IF NOT EXISTS created_by text;
    ALTER TABLE app_user ADD COLUMN IF NOT EXISTS active_changed_at timestamptz;
    ALTER TABLE app_user ADD COLUMN IF NOT EXISTS active_changed_by text;
    ALTER TABLE app_user ADD COLUMN IF NOT EXISTS active_reason text;
    -- an email is one person whatever its capitals (every write lower-cases it too)
    CREATE UNIQUE INDEX IF NOT EXISTS app_user_email_lower_idx ON app_user (lower(email));
  `);
  userTableEnsured = true;
}

// Fleet audit raw value + source-of-truth money columns straight off the
// main export, kept alongside our own computed values so the Rules tab can
// do a genuine two-independent-readings check rather than trusting its own
// arithmetic. See VB-822.
let vehicleAuditColumnsEnsured = false;

export async function ensureVehicleAuditColumns() {
  if (vehicleAuditColumnsEnsured) return;
  await db.raw(`
    ALTER TABLE vehicle
    ADD COLUMN IF NOT EXISTS fleet_bc_raw text,
    ADD COLUMN IF NOT EXISTS from_raw text,
    ADD COLUMN IF NOT EXISTS source_total_cost numeric(12,2),
    ADD COLUMN IF NOT EXISTS source_gross numeric(12,2),
    ADD COLUMN IF NOT EXISTS source_net numeric(12,2)
  `);
  vehicleAuditColumnsEnsured = true;
}

// The rest of the STOCK DATA sheet's columns (Michael, 2026-12-22: accounting must be able to work in Stock Data the
// way they work in the shared sheet). Until now the upload kept 22 of its 54 columns; these keep the others a person
// types in (the money columns the sheet works out by formula, Stock Data works out itself: lib/stockDataView.ts).
// sheet_row: the whole last uploaded row as the sheet had it, every column, so nothing the sheet held is lost.
let vehicleSheetColumnsEnsured = false;
export async function ensureVehicleSheetColumns() {
  if (vehicleSheetColumnsEnsured) return;
  await db.raw(`
    ALTER TABLE vehicle
    ADD COLUMN IF NOT EXISTS year text,
    ADD COLUMN IF NOT EXISTS make text,
    ADD COLUMN IF NOT EXISTS model text,
    ADD COLUMN IF NOT EXISTS trim text,
    ADD COLUMN IF NOT EXISTS color text,
    ADD COLUMN IF NOT EXISTS miles integer,
    ADD COLUMN IF NOT EXISTS weblead text,
    ADD COLUMN IF NOT EXISTS paid_for_how text,
    ADD COLUMN IF NOT EXISTS sold_through text,
    ADD COLUMN IF NOT EXISTS back_on_ground_at date,
    ADD COLUMN IF NOT EXISTS title_in_house text,
    ADD COLUMN IF NOT EXISTS title_clear text,
    ADD COLUMN IF NOT EXISTS notes text,
    ADD COLUMN IF NOT EXISTS sheet_row jsonb,
    ADD COLUMN IF NOT EXISTS sheet_row_at timestamptz
  `);
  vehicleSheetColumnsEnsured = true;
}

// D2D is a genuinely separate deal book (own VINs, own fee/goodwill
// columns - see the AUCTION feed) rather than an extension of `vehicle`,
// so it gets its own table. See VB-820.
let d2dDealTableEnsured = false;

export async function ensureD2dDealTable() {
  if (d2dDealTableEnsured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS d2d_deal (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      vin text NOT NULL,
      stock_number text,
      enter_date date,
      sale_date date,
      seller text,
      sold_to text,
      vehicle_price numeric(12,2),
      sale_fee numeric(12,2),
      buy_fee numeric(12,2),
      gross numeric(12,2),
      net numeric(12,2),
      goodwill numeric(12,2),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_d2d_deal_sale_date ON d2d_deal(sale_date);
  `);
  d2dDealTableEnsured = true;
}

// idempotency_key (db/init.sql) was built for inter-service events from CRM
// and Fleet Command - "a retried recon line inflates cost and therefore
// somebody's commission." BC commissions and cost lines (PDI, transport,
// etc.) have the exact same problem on CSV re-upload: no natural per-row
// key exists in the source feed (CHECK #/INVOICE # each cover many lines,
// confirmed by inspection - not assumed), so re-running an import would
// duplicate real commission/cost lines. Rather than build a second
// mechanism, this widens the same table's source_system check to also
// accept 'csv_import' - see lib/idempotency.ts for the claim/skip helper.
let csvImportSourceSystemEnsured = false;

export async function ensureCsvImportSourceSystem() {
  if (csvImportSourceSystemEnsured) return;
  await db.raw(`
    ALTER TABLE idempotency_key DROP CONSTRAINT IF EXISTS idempotency_key_source_system_check;
    ALTER TABLE idempotency_key ADD CONSTRAINT idempotency_key_source_system_check
      CHECK (source_system IN ('crm', 'fleet_command', 'csv_import'));
  `);
  csvImportSourceSystemEnsured = true;
}

// CFAS flooring (Darren's 30 Sept face). The book keys the money going out
// as CFAS / CFAS PMT / CHECK/WIRE on the STOCK_DATA sheet - those become
// three vehicle columns. The three registers are small files Darren and
// Michelle maintain by hand for what the sheet has not caught up with:
//   cfas_funded   a draw the sheet never flagged (fills a blank CFAS PMT)
//   cfas_settled  a repayment the sheet has not recorded (fills a blank PAID FOR DATE)
//   cfas_capital  Darren's own money put into or taken out of the facility
// See lib/cfasInterest.ts for how they are used; none of them ever
// overwrites a value keyed in the book.
let cfasTablesEnsured = false;

export async function ensureCfasTables() {
  if (cfasTablesEnsured) return;
  await ensureBankAccountTables();
  await db.raw(`
    ALTER TABLE vehicle
    ADD COLUMN IF NOT EXISTS cfas_flag boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS cfas_funded_at date,
    ADD COLUMN IF NOT EXISTS cfas_how text;
    CREATE TABLE IF NOT EXISTS cfas_funded (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      stock_number text,
      vin text,
      funded_date date NOT NULL,
      amount numeric(14,2),
      how text,
      from_account text,
      source text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS cfas_settled (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      stock_number text,
      vin text,
      paid_date date NOT NULL,
      amount numeric(14,2),
      how text,
      source text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS cfas_capital (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      capital_date date NOT NULL,
      amount numeric(14,2) NOT NULL,
      account text,
      who text,
      note text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  cfasTablesEnsured = true;
}

// The Fleet Command feed (VB-811). fleet_command_vehicle is a COPY of what
// Fleet Command last said about each car, replaced whole on every pull -
// it is never edited here and never treated as the book. It sits beside
// the book so the two can be compared before anything is trusted
// (lib/fleetCommandFeed.ts). feed_run records each pull, including the
// ones that failed.
//
// vehicle.created_by is the one thing the feed can add to the book: a
// buyback record it created, marked so it can always be told apart from a
// row that came out of the spreadsheet.
let fleetCommandTablesEnsured = false;
// one shared run: several requests at start-up (the Connections strip asks three feeds at once) used to run this
// ALTER block side by side and deadlock each other
let fleetCommandTablesRunning: Promise<void> | null = null;

export function ensureFleetCommandTables(): Promise<void> {
  if (fleetCommandTablesEnsured) return Promise.resolve();
  if (!fleetCommandTablesRunning) {
    fleetCommandTablesRunning = ensureFleetCommandTablesOnce().finally(() => {
      fleetCommandTablesRunning = null;
    });
  }
  return fleetCommandTablesRunning;
}

async function ensureFleetCommandTablesOnce() {
  if (fleetCommandTablesEnsured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS fleet_command_vehicle (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      vin text,
      base_vin text,
      stock_number text,
      status text,
      sold_to text,
      sale_date date,
      grounded_date date,
      on_ground boolean NOT NULL DEFAULT false,
      on_ground_date date,
      returning_from_kick boolean NOT NULL DEFAULT false,
      returning_from text,
      outbound_delivered boolean NOT NULL DEFAULT false,
      ready_for_delivery boolean NOT NULL DEFAULT false,
      kicked boolean NOT NULL DEFAULT false,
      kicks jsonb NOT NULL DEFAULT '[]',
      fc_updated_at timestamptz,
      pulled_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_fleet_command_vehicle_base_vin ON fleet_command_vehicle(base_vin);
    CREATE TABLE IF NOT EXISTS feed_run (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      source text NOT NULL,
      started_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz,
      ok boolean,
      vehicle_count integer,
      buybacks_created integer NOT NULL DEFAULT 0,
      triggered_by text,
      error text
    );
    ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS created_by text;
    -- how many values a pull wrote into the book (every feed writes since 2026-11-04)
    ALTER TABLE feed_run ADD COLUMN IF NOT EXISTS book_changes integer;
    -- the day Fleet Command marked outbound transport delivered (the book's D-DELV)
    ALTER TABLE fleet_command_vehicle ADD COLUMN IF NOT EXISTS outbound_delivered_date date;
    -- the car itself (Fleet Command's id, for a link back, and what is known of it, for the
    -- "waiting for purchase details" list of cars the book does not have yet)
    ALTER TABLE fleet_command_vehicle ADD COLUMN IF NOT EXISTS fc_id text;
    ALTER TABLE fleet_command_vehicle ADD COLUMN IF NOT EXISTS year integer;
    ALTER TABLE fleet_command_vehicle ADD COLUMN IF NOT EXISTS make text;
    ALTER TABLE fleet_command_vehicle ADD COLUMN IF NOT EXISTS model text;
    ALTER TABLE fleet_command_vehicle ADD COLUMN IF NOT EXISTS source text;
    ALTER TABLE fleet_command_vehicle ADD COLUMN IF NOT EXISTS origin text;
    ALTER TABLE fleet_command_vehicle ADD COLUMN IF NOT EXISTS location text;
    ALTER TABLE fleet_command_vehicle ADD COLUMN IF NOT EXISTS purchase_date date;
    ALTER TABLE fleet_command_vehicle ADD COLUMN IF NOT EXISTS enter_date date;
    -- who bought the car for us (Fleet Command's Buyer; lib/wholesaleRates.ts pays them the wholesale buyer commission)
    ALTER TABLE fleet_command_vehicle ADD COLUMN IF NOT EXISTS buyer text;
    -- recon and transport cost lines from Fleet Command (lib/fleetCommandCosts.ts): each keeps Fleet
    -- Command's own id in source_event_id ("fc:..."), plus whether it is approved and paid there
    ALTER TABLE vehicle_cost_line ADD COLUMN IF NOT EXISTS approved boolean;
    ALTER TABLE vehicle_cost_line ADD COLUMN IF NOT EXISTS paid_date date;
    ALTER TABLE vehicle_cost_line ADD COLUMN IF NOT EXISTS check_number text;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_vehicle_cost_line_source_event ON vehicle_cost_line(source_event_id) WHERE source_event_id IS NOT NULL;
    ALTER TABLE feed_run ADD COLUMN IF NOT EXISTS cost_lines integer;
  `);
  fleetCommandTablesEnsured = true;
}

// VB-811, CRM -> Stock Data: what the CRM says about each car it bought (a copy, replaced on each
// pull; the book itself is never changed by it). Runs are logged in feed_run with the Fleet Command
// feed's.
let crmFeedTablesEnsured = false;
export async function ensureCrmFeedTables() {
  if (crmFeedTablesEnsured) return;
  await ensureFleetCommandTables();
  await db.raw(`
    CREATE TABLE IF NOT EXISTS crm_vehicle (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      crm_vehicle_id text,
      vin text,
      base_vin text,
      stock_number text,
      year text,
      make text,
      model text,
      trim text,
      color text,
      mileage numeric,
      purchase_date date,
      purchase_price numeric(12,2),
      status text,
      buy_center text,
      source text,
      buyer text,
      searcher text,
      booker text,
      agent text,
      city text,
      state text,
      zip text,
      crm_updated_at timestamptz,
      pulled_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_crm_vehicle_base_vin ON crm_vehicle(base_vin);
    -- who worked each car, by their CRM user id and email (People, lib/people.ts; a CRM from 2026-11-18 on)
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS buyer_crm_user_id text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS buyer_email text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS searcher_crm_user_id text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS searcher_email text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS booker_crm_user_id text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS booker_email text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS agent_crm_user_id text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS agent_email text;
    -- the buyer paid the seller on the spot and recorded it in the CRM: the day, how (company card, check, wire…), who
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS seller_paid_at date;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS seller_paid_by text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS seller_paid_method text;
    -- the buyer's answer to "Driveway purchase?" in the CRM's Check the Purchase (null = not answered), and who
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS driveway_purchase boolean;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS driveway_purchase_by text;
    -- the seller from the CRM's Check the Purchase (a CRM from 2026-12-17 on; city / state / zip are above)
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS seller_first_name text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS seller_last_name text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS seller_email text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS seller_phone text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS seller_street text;
    -- the seller's loan: paid to the lien holder, paid to the seller, money the seller brought (negative equity);
    -- we're in the car for payoff + paid to the seller - money brought
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS payoff_lender text;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS payoff_amount numeric(12,2);
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS paid_to_customer numeric(12,2);
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS customer_paid_in numeric(12,2);
    -- every booker / buyer on the deal, the CRM's main one first (a split; up to 4 each): [{crmUserId, name, email}]
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS bookers jsonb;
    ALTER TABLE crm_vehicle ADD COLUMN IF NOT EXISTS buyers jsonb;
    -- every CRM login (GET /external/db-access/stock-data/users there), for People: replaced on each pull; a login no
    -- longer in the CRM's list is kept with gone_at set, so a person's link still shows who it was
    CREATE TABLE IF NOT EXISTS crm_user (
      crm_user_id text PRIMARY KEY,
      name text,
      email text,
      deleted boolean NOT NULL DEFAULT false,
      gone_at timestamptz,
      pulled_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  crmFeedTablesEnsured = true;
}

// Who last set a field in the book, and every change made to it (lib/vehicleChanges.ts).
// vehicle_field_source holds one row per (car, field) that a feed or a person has claimed: a
// field a person edited by hand stays theirs, and a feed only keeps updating a field it set
// itself. vehicle_change is the history: old value, new value, and which feed or person.
let vehicleChangeTablesEnsured = false;
export async function ensureVehicleChangeTables() {
  if (vehicleChangeTablesEnsured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS vehicle_field_source (
      vehicle_id uuid NOT NULL REFERENCES vehicle(id) ON DELETE CASCADE,
      field text NOT NULL,
      source text NOT NULL,
      set_by text,
      set_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (vehicle_id, field)
    );
    CREATE TABLE IF NOT EXISTS vehicle_change (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      vehicle_id uuid NOT NULL REFERENCES vehicle(id) ON DELETE CASCADE,
      field text NOT NULL,
      old_value text,
      new_value text,
      source text NOT NULL,
      changed_by text,
      feed_run_id uuid,
      changed_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_vehicle_change_vehicle_id ON vehicle_change(vehicle_id);
    CREATE INDEX IF NOT EXISTS idx_vehicle_change_changed_at ON vehicle_change(changed_at);
    -- an override (16 Dec review meeting): why it was made, on the change and on the field it now holds
    ALTER TABLE vehicle_change ADD COLUMN IF NOT EXISTS reason text;
    ALTER TABLE vehicle_field_source ADD COLUMN IF NOT EXISTS reason text;
  `);
  vehicleChangeTablesEnsured = true;
}

// VB-811, Auction -> Stock Data: every sale the Auction has, one per vehicle (a copy, replaced on
// each pull), plus the two book columns the Auction is the source for that the book did not
// have yet: buy_fee (the sheet's BUY FEE) and auction_buyer (the buying dealership's full name in
// the Auction; SOLD TO keeps the sheet's own short names).
let auctionFeedTablesEnsured = false;
export async function ensureAuctionFeedTables() {
  if (auctionFeedTablesEnsured) return;
  await ensureFleetCommandTables();
  await ensureVehicleSoldToColumn();
  await ensureVehicleChangeTables();
  await db.raw(`
    CREATE TABLE IF NOT EXISTS auction_sale (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      purchase_order_id text NOT NULL,
      auction_vehicle_id text,
      vin text,
      base_vin text,
      stock_number text,
      vehicle_title text,
      po_status text,
      sale_type text,
      vehicle_status text,
      sale_stands boolean NOT NULL DEFAULT false,
      own_stock boolean NOT NULL DEFAULT false,
      seller_dealership text,
      buyer_dealership_id text,
      buyer_dealership text,
      buyer_name text,
      representative text,
      final_price numeric(12,2),
      buy_fee numeric(12,2),
      transport_cost numeric(12,2),
      buyer_responsible_transport boolean NOT NULL DEFAULT false,
      po_date date,
      po_created_at timestamptz,
      purchase_orders_for_vehicle integer,
      pulled_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_auction_sale_base_vin ON auction_sale(base_vin);
    -- where the Auction shows the car and whether that is Driveway Vehicles (2026-12-15; null from an older Auction)
    ALTER TABLE auction_sale ADD COLUMN IF NOT EXISTS location text, ADD COLUMN IF NOT EXISTS driveway boolean;
    ALTER TABLE vehicle
      ADD COLUMN IF NOT EXISTS buy_fee numeric(12,2),
      ADD COLUMN IF NOT EXISTS auction_buyer text;
    ALTER TABLE feed_run ADD COLUMN IF NOT EXISTS book_changes integer;
  `);
  auctionFeedTablesEnsured = true;
}
