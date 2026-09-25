// One-off backfill of the three payroll-gate date columns on `vehicle`
// (delivered_at, dealer_paid_at, paid_for_at), read out of the same main
// STOCK_DATA export already used for the vehicle import.
//   node scripts/import-payroll-dates.js "<path-to-Stock_Data_STOCK_DATA_.csv>"
//
// Column mapping, per the main sheet's own headers:
//   D-DELV         -> delivered_at   (wholesale gate: delivered)
//   SALE PAID DATE -> dealer_paid_at (wholesale gate: dealer has paid)
//   PAID FOR DATE  -> paid_for_at    (buy center gate: we paid for the vehicle)
//
// Requires ensureVehiclePayrollColumns() to have run first (it runs lazily
// off the payroll route, but this script talks to Postgres directly, so it
// applies the same ALTER TABLE itself before updating).

const fs = require("fs");
const { parse } = require("csv-parse/sync");
const knex = require("knex");

const csvPath = process.argv[2];
if (!csvPath) {
  console.error("Usage: node scripts/import-payroll-dates.js <path-to-Stock_Data_STOCK_DATA_.csv>");
  process.exit(1);
}

const db = knex({
  client: "pg",
  connection: {
    host: "localhost",
    port: 5436,
    user: "stockdata_user",
    password: "stockdata_dev_password",
    database: "stockdata_db",
  },
});

function dateOf(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

async function main() {
  await db.raw(`
    ALTER TABLE vehicle
    ADD COLUMN IF NOT EXISTS delivered_at date,
    ADD COLUMN IF NOT EXISTS dealer_paid_at date,
    ADD COLUMN IF NOT EXISTS paid_for_at date
  `);

  const raw = fs.readFileSync(csvPath, "utf8");
  const rows = parse(raw, { columns: true, skip_empty_lines: true });
  const withVin = rows.filter((r) => (r["VIN"] || "").trim() && (r["MAKE"] || "").trim().toUpperCase() !== "DUMMY");

  let updated = 0;
  for (const row of withVin) {
    const vin = row["VIN"].trim();
    const delivered_at = dateOf(row["D-DELV"]);
    const dealer_paid_at = dateOf(row["SALE PAID DATE"]);
    const paid_for_at = dateOf(row["PAID FOR DATE"]);
    if (!delivered_at && !dealer_paid_at && !paid_for_at) continue;

    const count = await db("vehicle").where({ vin }).update({ delivered_at, dealer_paid_at, paid_for_at });
    updated += count;
  }

  console.log(`Updated ${updated} vehicles with payroll gate dates.`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
