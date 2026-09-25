// One-off import of the recon/transport line-item feeds into
// `vehicle_cost_line`. Covers PDI, RETAIL_PDI, IN_TRANS, OUT_TRANS,
// KICKED_TRANS - all five share the same shape (STOCK, a description column
// named either RECON or TRANSPORT, AMOUNT, VENDOR, CHECK #, DATE, INVOICE #).
//   node scripts/import-cost-lines.js pdi          "<path-to-Stock_Data_PDI_.csv>"
//   node scripts/import-cost-lines.js retail_pdi    "<path-to-Stock_Data_RETAIL_PDI_.csv>"
//   node scripts/import-cost-lines.js transport_in   "<path-to-Stock_Data_IN_TRANS_.csv>"
//   node scripts/import-cost-lines.js transport_out  "<path-to-Stock_Data_OUT_TRANS_.csv>"
//   node scripts/import-cost-lines.js kicked_trans    "<path-to-Stock_Data_KICKED_TRANS_.csv>"
//
// cost_type note: the schema's CHECK constraint on vehicle_cost_line has no
// 'kicked_trans' value (recon/transport_in/transport_out/buy_center_comm/
// wholesale_comm/pdi/retail_pdi/auction_pdi/other) - kicked transport lines
// are stored as cost_type 'other' with a "[KICKED]" description prefix so
// they stay identifiable without an ALTER TABLE ... DROP/ADD CONSTRAINT.
// Revisit if kicked transport needs its own reporting (see VB-819).
//
// Matched to `vehicle` by stock_number, same caveat as the BC commission
// import: these feeds carry no VIN column, so stock_number is the only
// available key even though VIN is the documented correct one.

const fs = require("fs");
const { parse } = require("csv-parse/sync");
const knex = require("knex");

const [, , feedArg, csvPath] = process.argv;

const FEEDS = {
  pdi: { costType: "pdi", descCol: "RECON" },
  retail_pdi: { costType: "retail_pdi", descCol: "RECON" },
  transport_in: { costType: "transport_in", descCol: "TRANSPORT" },
  transport_out: { costType: "transport_out", descCol: "TRANSPORT" },
  kicked_trans: { costType: "other", descCol: "TRANSPORT", kicked: true },
};

if (!feedArg || !csvPath || !FEEDS[feedArg]) {
  console.error("Usage: node scripts/import-cost-lines.js <pdi|retail_pdi|transport_in|transport_out|kicked_trans> <csv-path>");
  process.exit(1);
}

const { costType, descCol, kicked } = FEEDS[feedArg];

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

function normalizeKeys(row) {
  const out = {};
  for (const key of Object.keys(row)) {
    out[key.trim()] = row[key];
  }
  return out;
}

async function main() {
  const raw = fs.readFileSync(csvPath, "utf8");
  const rawRows = parse(raw, { columns: true, skip_empty_lines: true });
  const rows = rawRows.map(normalizeKeys);

  const validRows = rows.filter((r) => (r["STOCK"] || "").trim() && money(r["AMOUNT"]) !== null);
  console.log(`[${feedArg}] Parsed ${rows.length} raw rows -> ${validRows.length} lines with stock + amount.`);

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
    const rawDesc = (row[descCol] || "").trim() || null;
    toInsert.push({
      vehicle_id: vehicleId,
      payment_id: null,
      cost_type: costType,
      description: kicked && rawDesc ? `[KICKED] ${rawDesc}` : rawDesc,
      amount: money(row["AMOUNT"]),
      vendor: row["VENDOR"]?.trim() || null,
      invoice_number: row["INVOICE #"]?.trim() || null,
      line_date: dateOf(row["DATE"]),
      source_event_id: null,
    });
  }

  console.log(`[${feedArg}] Matched ${matched}, unmatched ${unmatched} (stock # not found in vehicle table).`);

  const chunkSize = 200;
  for (let i = 0; i < toInsert.length; i += chunkSize) {
    await db("vehicle_cost_line").insert(toInsert.slice(i, i + chunkSize));
  }

  console.log(`[${feedArg}] Inserted ${toInsert.length} cost lines.`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
