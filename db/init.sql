-- Stock Data schema. No migration framework - same convention as
-- auction/fleet-command: idempotent CREATE/ALTER statements here for the
-- starting shape; new columns added later go through each service's own
-- ensureXColumns()-style function at the application layer, not a new
-- migration file.

-- ========= EXTENSIONS ==========
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ========= VEHICLE ==========
-- The parent record. VIN is the real join key - the handoff doc found 83
-- broken-format stock numbers and 58 reused as shared buckets across the
-- CRM cost exports, so stock # is display-only, never joined on.
CREATE TABLE IF NOT EXISTS vehicle (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vin text NOT NULL UNIQUE,
  stock_number text,
  location text,
  channel text,
  origin text,
  purchase_price numeric(12,2),
  purchase_date date,
  pack_amount numeric(12,2),
  pack_override boolean NOT NULL DEFAULT false,
  sale_price numeric(12,2),
  sale_date date,
  title_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ========= CUSTOMER ==========
-- The one genuinely regulated table here (BC Regular/Driveway capture a
-- real person's name/email/cell). Contact stays on the vehicle row per the
-- handoff doc's own decision (sellers return across years, expect repeats
-- rather than a deduplicated customer table) - this table exists for the
-- cases that do need a standalone record, not as the only source of truth.
-- Encryption at rest, row-level access control, and read-auditing are
-- real infrastructure work for whoever deploys this - not implied by the
-- column list existing.
CREATE TABLE IF NOT EXISTS customer (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid REFERENCES vehicle(id) ON DELETE SET NULL,
  full_name text,
  email text,
  phone text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ========= PAYMENT ==========
-- The check/ACH/wire batch that cost lines and commissions hang off. A
-- single check can cover many lines - the handoff doc found one covering
-- 141 - so this is its own parent table, never a number copied per row.
CREATE TABLE IF NOT EXISTS payment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  method text NOT NULL CHECK (method IN ('ACH', 'WIRE', 'TRANSFER', 'DEBIT', 'CASH', 'CREDIT', 'CHECK')),
  check_number text,
  amount numeric(12,2) NOT NULL,
  paid_at date,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ========= VEHICLE COST LINE ==========
-- Collapses the nine separate cost exports into one shape via a cost_type
-- enum, instead of nine differently-shaped tables.
CREATE TABLE IF NOT EXISTS vehicle_cost_line (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicle(id) ON DELETE CASCADE,
  payment_id uuid REFERENCES payment(id) ON DELETE SET NULL,
  cost_type text NOT NULL CHECK (cost_type IN (
    'recon', 'transport_in', 'transport_out', 'buy_center_comm',
    'wholesale_comm', 'pdi', 'retail_pdi', 'auction_pdi', 'other'
  )),
  description text,
  amount numeric(12,2) NOT NULL,
  vendor text,
  invoice_number text,
  line_date date,
  source_event_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vehicle_cost_line_vehicle_id ON vehicle_cost_line(vehicle_id);

-- ========= VEHICLE COMMISSION ==========
-- One table for all four commission kinds (booker, BC buyer, wholesale
-- buyer/seller, D2D rep in/out) rather than separate tables per kind.
CREATE TABLE IF NOT EXISTS vehicle_commission (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicle(id) ON DELETE CASCADE,
  payment_id uuid REFERENCES payment(id) ON DELETE SET NULL,
  commission_type text NOT NULL CHECK (commission_type IN (
    'booker', 'bc_buyer', 'wholesale_buyer', 'wholesale_seller', 'd2d_rep'
  )),
  staff_id text NOT NULL, -- staff ID, never a typed name - the handoff doc
                          -- found 1,191 vendor/staff name-string variants
                          -- for a few hundred real people (e.g. KORBIN vs
                          -- CORBIN) - a typo on a typed name would silently
                          -- pay someone twice or miss them entirely.
  amount numeric(12,2) NOT NULL,
  eligible_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vehicle_commission_vehicle_id ON vehicle_commission(vehicle_id);

-- ========= IDEMPOTENCY KEYS ==========
-- Per the handoff doc's own integration rule: a retried event (e.g.
-- recon.line.approved from Fleet Command) must not double-apply, since cost
-- feeds commissionable gross and would inflate somebody's commission too.
-- Checked before processing any inbound event from CRM or Fleet Command.
CREATE TABLE IF NOT EXISTS idempotency_key (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_system text NOT NULL CHECK (source_system IN ('crm', 'fleet_command')),
  event_type text NOT NULL,
  idempotency_key text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_system, event_type, idempotency_key)
);
