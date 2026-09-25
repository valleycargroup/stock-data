// One-off import of the hand-kept driveway register into
// `driveway_register`. Own table, own rows - matched to `vehicle` by VIN
// only at read time (in the route), not merged into the vehicle table,
// since this is deliberately a separate source per the handoff doc's "book
// closes a row, register only raises one" precedence rule.
//   node scripts/import-driveway.js "<path-to-Stock_Data_DRIVEWAY_.csv>"

const fs = require("fs");
const { parse } = require("csv-parse/sync");
const knex = require("knex");

const csvPath = process.argv[2];
if (!csvPath) {
  console.error("Usage: node scripts/import-driveway.js <path-to-Stock_Data_DRIVEWAY_.csv>");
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

  const raw = fs.readFileSync(csvPath, "utf8");
  const rows = parse(raw, { columns: true, skip_empty_lines: true });
  const withVin = rows.filter((r) => (r["VIN"] || "").trim());

  const toInsert = withVin.map((row) => ({
    vin: row["VIN"].trim(),
    sold_date: dateOf(row["SOLD DATE"]),
    year: row["YEAR"]?.trim() || null,
    make: row["MAKE"]?.trim() || null,
    model: row["MODEL"]?.trim() || null,
    state: row["STATE"]?.trim() || null,
    seller: row["SELLER"]?.trim() || null,
    marked_delivered: (row["MARKED DELIVERED?"] || "").trim().toUpperCase() === "YES",
    pickup_date: dateOf(row["PICKUP DATE"]),
  }));

  const chunkSize = 200;
  for (let i = 0; i < toInsert.length; i += chunkSize) {
    await db("driveway_register").insert(toInsert.slice(i, i + chunkSize));
  }

  console.log(`Parsed ${rows.length} rows -> inserted ${toInsert.length} driveway register rows.`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
