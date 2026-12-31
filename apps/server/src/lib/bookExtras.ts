import db from "./db";
import { getSetting } from "./appSettings";

// The tables and columns the titles / dealers / reps package added (2026-12-04), in one self-healing ensure
// (CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS, no migrations). Called at start-up (server.ts) and by
// every reader that selects one of these columns, so a query never runs before its column exists.
//
//   vehicle.delivered_no_date          Darren's DELIVERED upload said "delivered" and gave no date ("it is gone and
//   vehicle.delivered_no_date_note       nobody wrote down when"). A flag, never a made-up date. A real date in
//                                        delivered_at always beats it.
//   vehicle.auction_fee                the fee we paid a third-party auction when we bought the car (typed on the car
//                                        by someone with "Edit the auction fee paid"); counted in total cost while
//                                        Settings > Book Rules says so.
//   vehicle.channel_check              why a car an app added needs a person to check its channel (null = checked or
//   vehicle.channel_checked_by/_at       never needed); who confirmed it and when.
//   title_note                         TITLE_NOTES: every dated title update, kept as its own entry (never overwritten).
//   delivered_register                 DELIVERED: the last upload's rows, as sent (for the export and the check).
//   cost_line_unmatched                recon / transport lines whose stock number or VIN matched no car (last upload of
//                                        each sheet).
//   dealer_name_merge                  dealer names that mean the same dealer, merged by a person, or an automatic merge
//                                        a person kept apart. A mapping only: no stored name is ever rewritten.

let ensured: Promise<void> | null = null;

export function ensureBookExtras(): Promise<void> {
  if (!ensured) {
    ensured = db
      .raw(
        `
      ALTER TABLE vehicle
        ADD COLUMN IF NOT EXISTS delivered_no_date boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS delivered_no_date_note text,
        ADD COLUMN IF NOT EXISTS auction_fee numeric(12,2),
        ADD COLUMN IF NOT EXISTS channel_check text,
        ADD COLUMN IF NOT EXISTS channel_checked_by text,
        ADD COLUMN IF NOT EXISTS channel_checked_at timestamptz;

      CREATE TABLE IF NOT EXISTS title_note (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        vin text NOT NULL,
        base_vin text NOT NULL,
        note_date date,
        source text,
        status text,
        note text,
        row_key text NOT NULL UNIQUE,
        file_name text,
        uploaded_by text,
        uploaded_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_title_note_base ON title_note(base_vin);

      CREATE TABLE IF NOT EXISTS delivered_register (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        stock_number text,
        vin text,
        delivered_date date,
        source text,
        vehicle_id uuid,
        outcome text,
        uploaded_by text,
        uploaded_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS cost_line_unmatched (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        feed text NOT NULL,
        stock_number text,
        vin text,
        line_date date,
        vendor text,
        invoice_number text,
        description text,
        amount numeric(12,2),
        check_number text,
        why text NOT NULL,
        uploaded_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_cost_line_unmatched_feed ON cost_line_unmatched(feed);

      CREATE TABLE IF NOT EXISTS dealer_name_merge (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL,
        into_name text,
        kind text NOT NULL CHECK (kind IN ('merge', 'keep_apart')),
        reason text NOT NULL,
        created_by text,
        created_at timestamptz NOT NULL DEFAULT now(),
        undone_at timestamptz,
        undone_by text,
        undo_reason text
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_dealer_name_merge_live ON dealer_name_merge(name) WHERE undone_at IS NULL;
    `,
      )
      .then(() => undefined)
      .catch((e) => {
        ensured = null;
        throw e;
      });
  }
  return ensured;
}

// The auction fee paid when we bought a car, as it counts in total cost: 0 while Settings > Book Rules "Count the
// auction fee paid in total cost" is off. Read once per book load (pass the result of auctionFeeCounts()).
export async function auctionFeeCounts(): Promise<boolean> {
  return !!(await getSetting("auctionFeeInCost"));
}
export const auctionFeeOf = (v: { auction_fee?: unknown }, counts: boolean) => (counts ? Number(v.auction_fee || 0) : 0);
