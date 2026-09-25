// One-off backfill of title tracking columns on `vehicle`, from the three
// title feeds (TITLES_SHIPPED, TITLE_PRESENT, TITLES_IN_HOUSE), matched by
// VIN. TITLE_NOTES is free text and not modeled here.
//   node scripts/import-titles.js "<export-dir>"
// where <export-dir> contains Stock_Data_TITLES_SHIPPED_.csv,
// Stock_Data_TITLE_PRESENT_.csv, Stock_Data_TITLES_IN_HOUSE_.csv

const fs = require("fs");
const path = require("path");
const { parse } = require("csv-parse/sync");
const knex = require("knex");

const exportDir = process.argv[2];
if (!exportDir) {
  console.error("Usage: node scripts/import-titles.js <export-dir>");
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

function readCsv(file) {
  const p = path.join(exportDir, file);
  if (!fs.existsSync(p)) return [];
  return parse(fs.readFileSync(p, "utf8"), { columns: true, skip_empty_lines: true });
}

async function main() {
  await db.raw(`
    ALTER TABLE vehicle
    ADD COLUMN IF NOT EXISTS title_shipped_at date,
    ADD COLUMN IF NOT EXISTS title_present_at date,
    ADD COLUMN IF NOT EXISTS title_number text,
    ADD COLUMN IF NOT EXISTS title_state text
  `);

  const shipped = readCsv("Stock_Data_TITLES_SHIPPED_.csv").filter((r) => (r["VIN"] || "").trim());
  const present = readCsv("Stock_Data_TITLE_PRESENT_.csv").filter((r) => (r["VIN"] || "").trim());
  const inHouse = readCsv("Stock_Data_TITLES_IN_HOUSE_.csv").filter((r) => (r["VIN"] || "").trim());

  let shippedUpdated = 0;
  for (const row of shipped) {
    const n = await db("vehicle")
      .where({ vin: row["VIN"].trim() })
      .update({ title_shipped_at: dateOf(row["SHIPPED"]) });
    shippedUpdated += n;
  }

  let presentUpdated = 0;
  for (const row of present) {
    const n = await db("vehicle")
      .where({ vin: row["VIN"].trim() })
      .update({ title_present_at: dateOf(row["DATE"]) });
    presentUpdated += n;
  }

  // TITLES_IN_HOUSE's TITLE column is a certificate number (e.g.
  // "A024854705"), not a date - presence in this feed is what means the
  // physical title is in house, there's no date column for it.
  let inHouseUpdated = 0;
  for (const row of inHouse) {
    const n = await db("vehicle")
      .where({ vin: row["VIN"].trim() })
      .update({ title_number: row["TITLE"]?.trim() || null, title_state: row["STATE"]?.trim() || null });
    inHouseUpdated += n;
  }

  console.log(`Shipped: ${shippedUpdated}/${shipped.length} matched.`);
  console.log(`Present: ${presentUpdated}/${present.length} matched.`);
  console.log(`In house: ${inHouseUpdated}/${inHouse.length} matched.`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
