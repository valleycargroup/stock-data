// One-off import of the BUY_CENTER_COMM feed into `vehicle_commission`.
// Run from the host against the host-mapped db port:
//   node scripts/import-buy-center-comm.js "<path-to-Stock_Data_BUY_CENTER_COMM_.csv>"
//
// Columns: STOCK, COMMISSIONS (person name), AMOUNT, CHECK #, DATE PAID, VENDOR
// (VENDOR here is actually a region code - AZ/TX/SOCAL/NORCAL/NV/FL/NM - not a
// vendor name; kept as-is, not modeled specially).
//
// Limitations, deliberate for this first pass (see VB-817):
// - commission_type is always 'bc_buyer' - the feed has no booker/buyer role
//   field (confirmed absent in the original prototype review too, VB-800).
// - staff_id stores the raw typed name (e.g. "JULIO PALACIOS"), not a real
//   person ID - there's no staff master table yet. The handoff doc is
//   explicit that this is exactly the kind of typo-prone field that costs
//   someone a bonus (STEPEHN vs STEPHEN RUSSO) - matching on this string is
//   a stopgap, not the real fix.
// - Matched to `vehicle` by stock_number (verified unique in the current
//   import - 3,858 vehicles, 3,858 distinct stock numbers). VIN is the
//   correct long-term join key per the handoff spec; stock_number is used
//   here only because this feed doesn't carry a VIN column at all.
// - No `payment` row is created for the CHECK # / DATE PAID pair yet -
//   payment_id is left null. Future work once payment ingestion exists.
// - Re-running this script will insert duplicate commission lines - it does
//   not upsert (unlike the vehicle import). No natural unique key exists in
//   this feed to dedupe on safely yet.

const fs = require("fs");
const { parse } = require("csv-parse/sync");
const knex = require("knex");

const csvPath = process.argv[2];
if (!csvPath) {
  console.error("Usage: node scripts/import-buy-center-comm.js <path-to-Stock_Data_BUY_CENTER_COMM_.csv>");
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
  const raw = fs.readFileSync(csvPath, "utf8");
  const rows = parse(raw, { columns: true, skip_empty_lines: true });

  const validRows = rows.filter((r) => (r["STOCK"] || "").trim() && (r["COMMISSIONS"] || "").trim());
  console.log(`Parsed ${rows.length} raw rows -> ${validRows.length} commission lines with stock + person.`);

  const stockNumbers = Array.from(new Set(validRows.map((r) => r["STOCK"].trim())));
  const vehicles = await db("vehicle").whereIn("stock_number", stockNumbers).select("id", "stock_number");
  const vehicleByStock = new Map(vehicles.map((v) => [v.stock_number, v.id]));

  let matched = 0;
  let unmatched = 0;
  const toInsert = [];

  for (const row of validRows) {
    const vehicleId = vehicleByStock.get(row["STOCK"].trim());
    if (!vehicleId) {
      unmatched++;
      continue;
    }
    matched++;
    toInsert.push({
      vehicle_id: vehicleId,
      payment_id: null,
      commission_type: "bc_buyer",
      staff_id: row["COMMISSIONS"].trim(),
      amount: money(row["AMOUNT"]) ?? 0,
      eligible_at: null,
      paid_at: dateOf(row["DATE PAID"]),
    });
  }

  console.log(`Matched ${matched} lines to a vehicle, ${unmatched} unmatched (stock # not found in vehicle table).`);

  const chunkSize = 200;
  for (let i = 0; i < toInsert.length; i += chunkSize) {
    await db("vehicle_commission").insert(toInsert.slice(i, i + chunkSize));
  }

  console.log(`Inserted ${toInsert.length} commission lines.`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
