import db from "../db";

// QuickBooks tables (lib/quickbooks/*):
//   qb_connection       the one connection to the company (tokens encrypted, lib/quickbooks/crypto.ts)
//   qb_oauth_state      a Connect in progress (an hour at most)
//   qb_account_choice   the QuickBooks accounts that count as paying a seller / a dealer paying us (Settings)
//   qb_run              each pull: when, who, what it found and wrote
//   qb_payment          each payment part read from QuickBooks, the car it names and what was decided
let ensured = false;
export async function ensureQuickBooksTables() {
  if (ensured) return;
  await db.raw(`
    CREATE TABLE IF NOT EXISTS qb_connection (
      id integer PRIMARY KEY CHECK (id = 1),
      realm_id text NOT NULL,
      company_name text,
      environment text NOT NULL,
      access_token_enc text NOT NULL,
      refresh_token_enc text NOT NULL,
      access_expires_at timestamptz NOT NULL,
      refresh_expires_at timestamptz,
      connected_by text,
      connected_at timestamptz NOT NULL DEFAULT now(),
      last_refresh_at timestamptz,
      last_error text
    );
    CREATE TABLE IF NOT EXISTS qb_oauth_state (
      state text PRIMARY KEY,
      user_name text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS qb_account_choice (
      account_id text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('seller', 'dealer')),
      name text,
      PRIMARY KEY (account_id, kind)
    );
    CREATE TABLE IF NOT EXISTS qb_run (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      started_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz,
      run_by text,
      ok boolean,
      error text,
      found integer,
      written integer,
      to_check integer,
      not_matched integer
    );
    CREATE TABLE IF NOT EXISTS qb_payment (
      key text PRIMARY KEY,
      entity text NOT NULL,
      txn_id text NOT NULL,
      kind text NOT NULL,
      direction text NOT NULL CHECK (direction IN ('out', 'in')),
      doc_number text,
      txn_date date,
      amount numeric(12, 2),
      party text,
      memo text,
      accounts jsonb,
      on_chosen_account boolean NOT NULL DEFAULT false,
      vehicle_id uuid REFERENCES vehicle(id) ON DELETE SET NULL,
      matched_by text,
      picked_by_hand boolean NOT NULL DEFAULT false,
      field text,
      status text NOT NULL,
      reason text,
      decided_by text,
      decided_at timestamptz,
      first_seen_at timestamptz NOT NULL DEFAULT now(),
      last_seen_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_qb_payment_status ON qb_payment(status);
    CREATE INDEX IF NOT EXISTS idx_qb_payment_vehicle ON qb_payment(vehicle_id);
  `);
  ensured = true;
}
