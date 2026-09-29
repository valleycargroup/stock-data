// One-off import of the daily STOCK_DATA export into the `vehicle` table.
// Run from the host (not inside Docker) against the host-mapped db port:
//   node scripts/import-stock-data.js "<path-to-Stock_Data_STOCK_DATA_.csv>"
//
// This is deliberately a standalone script, not an API route yet - the real
// ingestion path (CSV upload endpoint per the handoff doc's "how data gets
// in" section) is future work. This just gets real data into dev.
//
// Rules applied, per the 17 Sept 2026 handoff doc:
// - VIN is the join key. STOCK # is display-only (it's just the last 8 of
//   the VIN) and never used for matching.
// - A row is a vehicle only if VIN is non-blank - the export pads to ~9,950
//   rows, only ~3,900 carry a VIN.
// - MAKE = DUMMY rows are chargeback accruals, not vehicles - excluded here
//   (they don't fit this table; a real `adjustment` record is future work).
// - On a repeat VIN (buyback/repurchase), keep the most current row: latest
//   ENTER DATE, tie-broken on row order (later row in the file wins).
// - channel classification is a simplified version of the documented rule
//   (FLEET BC = DRIVEWAY -> BC driveway; FLEET BC names a fleet account ->
//   BC fleet; FROM contains BUY CENTER -> BC regular; FROM = TRADE -> Trade;
//   otherwise Wholesale) - the full spelling-variant folding table from the
//   handoff doc is not reproduced here, so a handful of typo'd fleet-account
//   names will fall through to Wholesale until that's ported too.
// - pack_override is never touched on a re-import (only set at insert time,
//   default false) - it's a manually-set field, and a side feed must never
//   overwrite a keyed value.

const fs = require("fs");
const { parse } = require("csv-parse/sync");
const knex = require("knex");

const csvPath = process.argv[2];
if (!csvPath) {
  console.error("Usage: node scripts/import-stock-data.js <path-to-Stock_Data_STOCK_DATA_.csv>");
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

const FLEET_ACCOUNTS = new Set(["UNITED RENTALS", "EZ K LIQUIDATORS", "HERC RENTALS", "GOLF CART FARM"]);
const FLEET_NAME_FOLDS = {
  "UNTIED RENTALS": "UNITED RENTALS",
  "EZK LIQUIDATOR": "EZ K LIQUIDATORS",
  "EZK LIQUIDATORS": "EZ K LIQUIDATORS",
  "HERCRENTALS": "HERC RENTALS",
};

function foldFleetName(name) {
  const up = (name || "").trim().toUpperCase();
  return FLEET_NAME_FOLDS[up] || up;
}

function classifyChannel(row) {
  const from = (row["FROM"] || "").trim().toUpperCase();
  const fleetBc = foldFleetName(row["FLEET BC"]);
  // Order matters: a fleet-account car can ALSO have "BUY CENTER" in its
  // FROM column, so the fleet check must run first or it never fires -
  // found live via the Rules tab (VB-822), which showed UNITED
  // RENTALS/EZ K LIQUIDATORS/HERC RENTALS folding into "BC regular"
  // instead of "BC fleet" under the old order.
  if (fleetBc === "DRIVEWAY") return "BC driveway";
  if (FLEET_ACCOUNTS.has(fleetBc)) return "BC fleet";
  if (from.includes("BUY CENTER")) return "BC regular";
  if (from === "TRADE") return "Trade";
  return "Wholesale";
}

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

  const byVin = new Map();
  rows.forEach((row) => {
    const vin = (row["VIN"] || "").trim();
    if (!vin) return;
    if ((row["MAKE"] || "").trim().toUpperCase() === "DUMMY") return;
    const enterDate = dateOf(row["ENTER DATE"]) || "";
    const existing = byVin.get(vin);
    if (!existing || enterDate >= existing.enterDate) {
      byVin.set(vin, { row, enterDate });
    }
  });

  console.log(`Parsed ${rows.length} raw rows -> ${byVin.size} unique vehicles by VIN.`);

  const values = Array.from(byVin.values()).map(({ row }) => ({
    vin: row["VIN"].trim(),
    stock_number: row["STOCK #"]?.trim() || null,
    location: row["LOCATION"]?.trim() || null,
    channel: classifyChannel(row),
    origin: row["ORIGIN"]?.trim() || null,
    purchase_price: money(row["PURCHASE PRICE"]),
    purchase_date: dateOf(row["ENTER DATE"]),
    pack_amount: money(row["PACK"]),
    pack_override: false,
    sale_price: money(row["SALE PRICE"]),
    sale_date: dateOf(row["SALE DATE"]),
    // Deliberately NOT set from TITLE CLEAR/TITLE IN HOUSE/DATE TITLE SENT -
    // unreliable checkboxes per the 8 Sept handoff, and "Sent" isn't even a
    // real status (confirmed with Darren - see title.schema.ts). title_status
    // is now hand-maintained via the Titles tab; a book re-upload must not
    // clobber that, so it's excluded from mergeColumns too.
  }));

  const mergeColumns = [
    "stock_number",
    "location",
    "channel",
    "origin",
    "purchase_price",
    "purchase_date",
    "pack_amount",
    "sale_price",
    "sale_date",
    "updated_at",
  ];

  const chunkSize = 200;
  let processed = 0;
  for (let i = 0; i < values.length; i += chunkSize) {
    const chunk = values.slice(i, i + chunkSize).map((v) => ({ ...v, updated_at: db.fn.now() }));
    await db("vehicle").insert(chunk).onConflict("vin").merge(mergeColumns);
    processed += chunk.length;
    console.log(`  ${processed}/${values.length}`);
  }

  const channelCounts = await db("vehicle").select("channel").count("* as n").groupBy("channel");
  console.log("By channel:", channelCounts);

  await db.destroy();
  console.log("Done.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
