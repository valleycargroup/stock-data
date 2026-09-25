// One-off backfill of fleet-audit and source-of-truth money columns on
// `vehicle`, read from the main export - the raw FLEET BC/FROM values (for
// the Fleet audit tab) and the sheet's own TOTAL COST/GROSS/NET columns
// (so the Rules tab can compare our computed values against an independent
// reading of the same source, not just trust its own arithmetic).
//   node scripts/import-audit-columns.js "<path-to-Stock_Data_STOCK_DATA_.csv>"

const fs = require("fs");
const { parse } = require("csv-parse/sync");
const knex = require("knex");

const csvPath = process.argv[2];
if (!csvPath) {
  console.error("Usage: node scripts/import-audit-columns.js <path-to-Stock_Data_STOCK_DATA_.csv>");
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

function money(v) {
  if (!v) return null;
  const n = Number(String(v).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

async function main() {
  await db.raw(`
    ALTER TABLE vehicle
    ADD COLUMN IF NOT EXISTS fleet_bc_raw text,
    ADD COLUMN IF NOT EXISTS from_raw text,
    ADD COLUMN IF NOT EXISTS source_total_cost numeric(12,2),
    ADD COLUMN IF NOT EXISTS source_gross numeric(12,2),
    ADD COLUMN IF NOT EXISTS source_net numeric(12,2)
  `);

  const raw = fs.readFileSync(csvPath, "utf8");
  const rows = parse(raw, { columns: true, skip_empty_lines: true });
  const withVin = rows.filter((r) => (r["VIN"] || "").trim() && (r["MAKE"] || "").trim().toUpperCase() !== "DUMMY");

  let updated = 0;
  for (const row of withVin) {
    const n = await db("vehicle")
      .where({ vin: row["VIN"].trim() })
      .update({
        fleet_bc_raw: row["FLEET BC"]?.trim() || null,
        from_raw: row["FROM"]?.trim() || null,
        source_total_cost: money(row["TOTAL COST"]),
        source_gross: money(row["GROSS"]),
        source_net: money(row["NET"]),
      });
    updated += n;
  }

  console.log(`Updated ${updated}/${withVin.length} vehicles with audit columns.`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
