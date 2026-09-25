// One-off backfill of `vehicle.sold_to` (dealer name) from the main export's
// SOLD TO column, matched by VIN. Needed for the Dealers report (VB-820).
//   node scripts/import-sold-to.js "<path-to-Stock_Data_STOCK_DATA_.csv>"

const fs = require("fs");
const { parse } = require("csv-parse/sync");
const knex = require("knex");

const csvPath = process.argv[2];
if (!csvPath) {
  console.error("Usage: node scripts/import-sold-to.js <path-to-Stock_Data_STOCK_DATA_.csv>");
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

async function main() {
  await db.raw(`ALTER TABLE vehicle ADD COLUMN IF NOT EXISTS sold_to text`);

  const raw = fs.readFileSync(csvPath, "utf8");
  const rows = parse(raw, { columns: true, skip_empty_lines: true });
  const withVin = rows.filter((r) => (r["VIN"] || "").trim() && (r["SOLD TO"] || "").trim());

  let updated = 0;
  for (const row of withVin) {
    const count = await db("vehicle").where({ vin: row["VIN"].trim() }).update({ sold_to: row["SOLD TO"].trim() });
    updated += count;
  }

  console.log(`Updated ${updated} vehicles with sold_to.`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
