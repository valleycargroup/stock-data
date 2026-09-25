// One-off import of wholesale buyer/seller commission lines, read out of the
// SAME main STOCK_DATA export already used for the vehicle import (it carries
// BUYER, SELLER, BUYER COMM, SELLER COMM, BUYER COMM PD, SELLER COMM PD
// columns directly - no separate feed for this).
//   node scripts/import-wholesale-comm.js "<path-to-Stock_Data_STOCK_DATA_.csv>"
//
// Only inserts a line when the commission amount is > 0, which naturally
// excludes the two documented placeholder cases (Darren as BUYER on Buy
// Center cars, Darren as SELLER meaning no rep wholesaled it) - both are
// $0.00 by the handoff doc's own account, so no separate filter is needed.
//
// staff_id stores the raw typed name - same stopgap/limitation as
// import-buy-center-comm.js (no staff master table yet).

const fs = require("fs");
const { parse } = require("csv-parse/sync");
const knex = require("knex");

const csvPath = process.argv[2];
if (!csvPath) {
  console.error("Usage: node scripts/import-wholesale-comm.js <path-to-Stock_Data_STOCK_DATA_.csv>");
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

  const withVin = rows.filter((r) => (r["VIN"] || "").trim() && (r["MAKE"] || "").trim().toUpperCase() !== "DUMMY");
  const vins = Array.from(new Set(withVin.map((r) => r["VIN"].trim())));
  const vehicles = await db("vehicle").whereIn("vin", vins).select("id", "vin");
  const vehicleByVin = new Map(vehicles.map((v) => [v.vin, v.id]));

  const toInsert = [];
  let unmatched = 0;

  for (const row of withVin) {
    const vehicleId = vehicleByVin.get(row["VIN"].trim());
    if (!vehicleId) {
      unmatched++;
      continue;
    }

    const buyerComm = money(row["BUYER COMM"]);
    if (buyerComm && buyerComm > 0 && (row["BUYER"] || "").trim()) {
      toInsert.push({
        vehicle_id: vehicleId,
        payment_id: null,
        commission_type: "wholesale_buyer",
        staff_id: row["BUYER"].trim(),
        amount: buyerComm,
        eligible_at: null,
        paid_at: dateOf(row["BUYER COMM PD"]),
      });
    }

    const sellerComm = money(row["SELLER COMM"]);
    if (sellerComm && sellerComm > 0 && (row["SELLER"] || "").trim()) {
      toInsert.push({
        vehicle_id: vehicleId,
        payment_id: null,
        commission_type: "wholesale_seller",
        staff_id: row["SELLER"].trim(),
        amount: sellerComm,
        eligible_at: null,
        paid_at: dateOf(row["SELLER COMM PD"]),
      });
    }
  }

  console.log(`${withVin.length} rows with VIN, ${unmatched} unmatched against vehicle table.`);
  console.log(`Inserting ${toInsert.length} wholesale commission lines.`);

  const chunkSize = 200;
  for (let i = 0; i < toInsert.length; i += chunkSize) {
    await db("vehicle_commission").insert(toInsert.slice(i, i + chunkSize));
  }

  console.log("Done.");
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
