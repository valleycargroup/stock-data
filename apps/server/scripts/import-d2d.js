// One-off import of the AUCTION feed (D2D deals - its own book, own VINs,
// not part of the main vehicle table) into `d2d_deal`.
//   node scripts/import-d2d.js "<path-to-Stock_Data_AUCTION_.csv>"

const fs = require("fs");
const { parse } = require("csv-parse/sync");
const knex = require("knex");

const csvPath = process.argv[2];
if (!csvPath) {
  console.error("Usage: node scripts/import-d2d.js <path-to-Stock_Data_AUCTION_.csv>");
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

function dateOf(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

async function main() {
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

  const raw = fs.readFileSync(csvPath, "utf8");
  const rows = parse(raw, { columns: true, skip_empty_lines: true });
  const withVin = rows.filter((r) => (r["VIN"] || "").trim());

  console.log(`Parsed ${rows.length} raw rows -> ${withVin.length} with VIN.`);

  const toInsert = withVin.map((row) => ({
    vin: row["VIN"].trim(),
    stock_number: row["STOCK #"]?.trim() || null,
    enter_date: dateOf(row["ENTER DATE"]),
    sale_date: dateOf(row["SALE DATE"]),
    seller: row["SELLER"]?.trim() || null,
    sold_to: row["SOLD TO"]?.trim() || null,
    vehicle_price: money(row["VEHICLE PRICE"]),
    sale_fee: money(row["SALE FEE"]),
    buy_fee: money(row["BUY FEE"]),
    gross: money(row["GROSS"]),
    net: money(row["NET"]),
    goodwill: money(row["GOODWILL"]),
  }));

  const chunkSize = 200;
  for (let i = 0; i < toInsert.length; i += chunkSize) {
    await db("d2d_deal").insert(toInsert.slice(i, i + chunkSize));
  }

  console.log(`Inserted ${toInsert.length} D2D deals.`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
