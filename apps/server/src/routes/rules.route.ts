import { Router } from "express";
import db from "../lib/db";
import { findCars } from "../lib/findCars";
import { ensureVehicleAuditColumns } from "../lib/schema";
import multer from "multer";
import {
  SELLER_FLAT,
  carRows,
  dataChecks,
  fleetCredit,
  ingestLeadSourceCsv,
  leadSourceUploadInfo,
  leadSourceView,
  loadBook,
  moneyRules,
  salesYears,
} from "../lib/rulesBook";
import { fleetAccountNames, fleetRuleText, isFleet, loadBookConfig, packRuleText } from "../lib/bookConfig";

import { requirePermission } from "../middleware/requireAuth";
import { ingestDeliveredCsv } from "../lib/deliveredRegister";
import { reportImport } from "../lib/importReport";
import { lastUploads } from "../lib/uploadLog";
import { getSetting } from "../lib/appSettings";
const router = Router();
const leadUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Fleet audit: every value seen in the raw FLEET BC column, what our own
// classifyChannel() (scripts/import-stock-data.js) ruled it as, flagged if
// it doesn't match a known fleet account and isn't blank - "ruled" but
// worth a human glance, not a full "unruled, red panel" per the handoff doc
// (that needs the full spelling-variant fold table, not built here).
router.get("/fleet-audit", async (_req, res) => {
  try {
    await ensureVehicleAuditColumns();
    const cfg = await loadBookConfig(); // fleet accounts and channels: Settings > Book setup
    const FLEET_ACCOUNTS = new Set(fleetAccountNames(cfg));
    const rows = await db("vehicle").select("fleet_bc_raw", "from_raw", "channel");

    const byValue = new Map<string, { value: string; count: number; channels: Set<string> }>();
    rows.forEach((r) => {
      const value = r.fleet_bc_raw || "(blank)";
      const entry = byValue.get(value) || { value, count: 0, channels: new Set() };
      entry.count += 1;
      entry.channels.add(r.channel || "Unknown");
      byValue.set(value, entry);
    });

    const values = Array.from(byValue.values())
      .map((v) => ({ value: v.value, count: v.count, channels: Array.from(v.channels) }))
      .sort((a, b) => b.count - a.count);

    const worthReviewing = values.filter(
      (v) => v.value !== "(blank)" && !FLEET_ACCOUNTS.has(v.value.toUpperCase()) && v.channels.some((c) => isFleet(cfg, c)),
    );

    return res.json({ success: true, data: { values, worthReviewing } });
  } catch (error) {
    console.error("Failed to build fleet audit", error);
    return res.status(500).json({ success: false, message: "Failed to build fleet audit" });
  }
});

// Re-verifies money rules against whatever's currently loaded, comparing
// OUR computed values against the main sheet's OWN TOTAL COST/GROSS/NET
// columns (source_total_cost/source_gross/source_net, backfilled
// separately) - two independent readings of the same source, not our own
// arithmetic checked against itself.
router.get("/verify", async (_req, res) => {
  try {
    await ensureVehicleAuditColumns();

    const vehicles = await db("vehicle")
      .whereNotNull("sale_price")
      .whereNotNull("source_total_cost")
      .select("id", "purchase_price", "pack_amount", "sale_price", "source_total_cost", "source_gross", "source_net", "buy_fee");

    const vehicleIds = vehicles.map((v) => v.id);
    const costRows = vehicleIds.length
      ? await db("vehicle_cost_line")
          .whereIn("vehicle_id", vehicleIds)
          .whereIn("cost_type", ["recon", "retail_pdi", "pdi", "transport_in", "transport_out", "other"])
          .select("vehicle_id")
          .sum("amount as total")
          .groupBy("vehicle_id")
      : [];
    const otherCostByVehicle = new Map(costRows.map((r) => [r.vehicle_id, Number(r.total)]));

    const commRows = vehicleIds.length
      ? await db("vehicle_commission")
          .whereIn("vehicle_id", vehicleIds)
          .whereIn("commission_type", ["wholesale_buyer", "wholesale_seller"])
          .select("vehicle_id")
          .sum("amount as total")
          .groupBy("vehicle_id")
      : [];
    const commByVehicle = new Map(commRows.map((r) => [r.vehicle_id, Number(r.total)]));

    const TOLERANCE = 1;
    let totalCostChecked = 0;
    let totalCostMatch = 0;
    let grossChecked = 0;
    let grossMatch = 0;
    let netChecked = 0;
    let netMatch = 0;

    for (const v of vehicles) {
      const otherCosts = otherCostByVehicle.get(v.id) || 0;
      const computedTotalCost = Number(v.purchase_price || 0) + Number(v.pack_amount || 0) + otherCosts;

      totalCostChecked++;
      if (Math.abs(computedTotalCost - Number(v.source_total_cost)) <= TOLERANCE) totalCostMatch++;

      if (v.source_gross !== null) {
        grossChecked++;
        const computedGross = Number(v.sale_price) - computedTotalCost - Number(v.buy_fee || 0);
        if (Math.abs(computedGross - Number(v.source_gross)) <= TOLERANCE) grossMatch++;
      }

      if (v.source_net !== null) {
        netChecked++;
        const commTotal = commByVehicle.get(v.id) || 0;
        const computedGross = Number(v.sale_price) - computedTotalCost - Number(v.buy_fee || 0);
        const computedNet = computedGross - commTotal;
        if (Math.abs(computedNet - Number(v.source_net)) <= TOLERANCE) netMatch++;
      }
    }

    return res.json({
      success: true,
      data: {
        rules: [
          { name: "TOTAL COST = purchase + pack + recon + in/out trans", checked: totalCostChecked, matched: totalCostMatch },
          { name: "GROSS = SALE PRICE - TOTAL COST - BUY FEE", checked: grossChecked, matched: grossMatch },
          { name: "NET = GROSS - SELLER COMM - BUYER COMM", checked: netChecked, matched: netMatch },
        ],
      },
    });
  } catch (error) {
    console.error("Failed to run rules verification", error);
    return res.status(500).json({ success: false, message: "Failed to run rules verification" });
  }
});

// Data-quality checks re-run against whatever's currently in the db -
// deliberately live queries, not stats cached from import time.
router.get("/data-check", async (_req, res) => {
  try {
    await ensureVehicleAuditColumns();

    const totalVehicles = await db("vehicle").count("* as n").first();
    const duplicateVins = await db("vehicle").select("vin").count("* as n").groupBy("vin").having(db.raw("count(*) > 1"));
    const missingOrigin = await db("vehicle").whereNull("origin").count("* as n").first();
    const missingChannel = await db("vehicle").whereNull("channel").count("* as n").first();
    const placeholderTitleDates = await db("vehicle")
      .where({ title_shipped_at: "2001-01-01" })
      .orWhere({ title_present_at: "2001-01-01" })
      .count("* as n")
      .first();
    const noPaymentRecord = await db("vehicle")
      .whereNotNull("sale_price")
      .whereNull("dealer_paid_at")
      .whereNull("delivered_at")
      .count("* as n")
      .first();

    return res.json({
      success: true,
      data: {
        totalVehicles: Number(totalVehicles?.n ?? 0),
        duplicateVinCount: duplicateVins.length,
        missingOrigin: Number(missingOrigin?.n ?? 0),
        missingChannel: Number(missingChannel?.n ?? 0),
        placeholderTitleDates: Number(placeholderTitleDates?.n ?? 0),
        soldNoDeliveryOrPaymentSignal: Number(noPaymentRecord?.n ?? 0),
      },
    });
  } catch (error) {
    console.error("Failed to run data check", error);
    return res.status(500).json({ success: false, message: "Failed to run data check" });
  }
});

// ---------------------------------------------------------------- Darren's Rules / Data check / Fleet audit, rebuilt
// (lib/rulesBook.ts holds every rule and its source in his files). The whole route is full admin only (app.ts).

// GET /rules/commission - the seven money rules with hit rates, and the two folds:
// "What the build applies" and "Open — not ruled" (part5_checks.js renderRules()).
router.get("/commission", async (_req, res) => {
  try {
    const [book, cfg] = await Promise.all([loadBook(), loadBookConfig()]);
    const rules = moneyRules(book).map(({ missIds, ...r }) => ({ ...r, misses: missIds.length }));
    // RETAIL PDI sheet lines with no paid date are not counted as unpaid unless Settings > Book Rules says so
    const retailNoDateUnpaid = !!(await getSetting("retailPdiNoPaidDateUnpaid"));
    const vendorOpen: { n?: string | number; amt?: string | number } | undefined = await db("vehicle_cost_line")
      .whereIn("cost_type", ["pdi", "retail_pdi", "recon", "transport_in", "transport_out", "other"])
      .whereNull("paid_date")
      .modify((q) => {
        if (!retailNoDateUnpaid) q.whereNot((w) => w.where("cost_type", "retail_pdi").whereNull("source_event_id"));
      })
      .count({ n: "*" })
      .sum({ amt: "amount" })
      .first();
    const n = Number(vendorOpen?.n ?? 0);
    const amt = Math.round(Number(vendorOpen?.amt ?? 0));
    const applies = [
      `Pack: ${packRuleText(cfg)}. A rep never sees pack; his numbers are plain GPU.`,
      "Gross = sale price − total cost − buy fee. Total cost = purchase + pack + recon + inbound, outbound and kicked transport.",
      "Buyer commission = half of (gross − the seller's $100 flat). A losing car goes down the same path: the buyer carries half the loss.",
      "Seller flat: $100 when two different people are on the car; none when the buyer sold it himself; none when the owner is the seller.",
      fleetRuleText(cfg),
      "Trade is its own lane: no buyer, no buyer commission.",
      "Kicks come from the sheet's KICKED date and from Fleet Command. A car that ends at Overstock was pulled for retail — neither a kick nor a buyback, however it came back.",
      "Buyback chargeback: a seller paid his flat on a car we then bought back owes it back on his next cheque, only where the flat was actually paid, never on an Overstock pull. The buyer's side is not charged back — no rule set. Payroll suggests it on the pay run; nothing comes off until someone presses Take it.",
      "D2D: 10% of each fee to its side. An unwind is a reversal, not a loss.",
      "Owed to CFAS = CFAS funded (flag or CFAS PMT date) with no paid-for date.",
      "Commission pays when the car is delivered and the dealer has paid. Buy Center pays on the purchase date. Paid means a date in BUYER COMM PD / SELLER COMM PD.",
      "Recon and transport are read from the line items (the sheet's PDI and TRANS tabs, and Fleet Command's lines), not the per-car columns.",
      "Age counts from the purchase date: the book doesn't hold the ENTER DATE.",
      "A feed fills a blank and keeps its own value up to date; a value from the sheet or typed by hand is never overwritten.",
      "Money questions never filter on delivered — that once hid $2.6M.",
      "Every year with sales is shown; sales before 1 Feb 2026 are no longer held out (Michael, 10 Nov).",
    ];
    const open = [
      "Does a kick charge the seller or the buyer?",
      "Which cars count as open is chosen in Settings > Book Rules (see \"How many cars are open\" in the data check for all three answers).",
      "Is there a bonus rung above 21 cars?",
      "How much of the last fortnight of buying CFAS funded — no payment is keyed on those yet, so the book cannot say.",
      `${n.toLocaleString("en-US")} vendor lines worth $${amt.toLocaleString("en-US")} show no payment run — billed and unpaid, or just unkeyed?`,
    ];
    return res.json({ success: true, data: { rules, applies, open, sellerFlat: SELLER_FLAT } });
  } catch (error) {
    console.error("Failed to build the commission rules", error);
    return res.status(500).json({ success: false, message: "Failed to build the commission rules" });
  }
});

// GET /rules/checks - Darren's data check, as many of his ~40 lines as the book can answer.
router.get("/checks", async (_req, res) => {
  try {
    const book = await loadBook();
    const lines = (await dataChecks(book)).map(({ ids, ...l }) => ({ ...l, cars: ids ? ids.length : null }));
    return res.json({ success: true, data: { lines, asOf: new Date().toISOString() } });
  } catch (error) {
    console.error("Failed to run the data check", error);
    return res.status(500).json({ success: false, message: "Failed to run the data check" });
  }
});

// GET /rules/fleet-credit?year= - who is credited on Buy Center fleet cars that year.
router.get("/fleet-credit", async (req, res) => {
  try {
    const book = await loadBook();
    const years = salesYears(book);
    const year = Number(req.query.year) || years[0] || new Date().getFullYear();
    const f = fleetCredit(book, year);
    return res.json({ success: true, data: { years, year, rows: f.rows.map(({ ids, ...r }) => r), fleetSold: f.fleetSold, nobody: f.nobody } });
  } catch (error) {
    console.error("Failed to build fleet credit", error);
    return res.status(500).json({ success: false, message: "Failed to build fleet credit" });
  }
});

// GET /rules/lead-sources - where the Buy Center cars came from (fleet account / lead / nothing recorded).
router.get("/lead-sources", async (_req, res) => {
  try {
    const book = await loadBook();
    const view = leadSourceView(book);
    const upload = await leadSourceUploadInfo();
    return res.json({ success: true, data: { ...view, rows: view.rows.map(({ ids, ...r }) => r), upload } });
  } catch (error) {
    console.error("Failed to build lead sources", error);
    return res.status(500).json({ success: false, message: "Failed to build lead sources" });
  }
});

// POST /rules/lead-source/import - Darren's LEAD_SOURCE sheet (VIN, STOCK, LEAD SOURCE, CRM PURCHASE DATE,
// BOOKER, CRM BUYER). Replaces the previous upload. Where it names no source, the CRM feed's source is used.
router.post("/lead-source/import", requirePermission("rules.upload_lead_sources"), leadUpload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: "Choose the LEAD_SOURCE CSV file" });
    const { report, ...result } = await ingestLeadSourceCsv(req.file.buffer.toString("utf8"), req.user?.email ?? null);
    // what it did not take, and why (Import Reports, lib/importReport.ts)
    const kept = await reportImport(req, { sheet: "LEAD_SOURCE", page: "Rules & Data Check", permission: "rules.upload_lead_sources" }, result.rows, result.loaded, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to import LEAD_SOURCE", error);
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : "Failed to import LEAD_SOURCE" });
  }
});

// GET /rules/cars?set=... - the cars behind any number on the page. Sets:
//   rule:<key> (cars that miss the rule) · check:<key> · credit:<year>:<person> | credit:<year>:__nobody | credit:<year>:__all
//   lead:<group key>
router.get("/cars", async (req, res) => {
  try {
    const set = String(req.query.set || "");
    const [kind, ...restParts] = set.split(":");
    const rest = restParts.join(":");
    const book = await loadBook();
    let ids: string[] | undefined;
    if (kind === "rule") ids = moneyRules(book).find((r) => r.key === rest)?.missIds;
    else if (kind === "check") ids = (await dataChecks(book)).find((l) => l.key === rest)?.ids;
    else if (kind === "credit") {
      const [y, ...who] = rest.split(":");
      const f = fleetCredit(book, Number(y));
      const name = who.join(":");
      ids = name === "__nobody" ? f.nobodyIds : name === "__all" ? f.fleetSoldIds : f.rows.find((r) => r.key === name)?.ids;
    } else if (kind === "lead") ids = leadSourceView(book).rows.find((r) => r.key === rest)?.ids;
    if (!ids) return res.status(404).json({ success: false, message: "Nothing to list for that number" });
    const cars = findCars(carRows(book, ids), req.query.q, (c) => [c.vin, c.stock_number, c.sold_to]);
    return res.json({ success: true, data: { total: cars.length, cars: cars.slice(0, 500) } });
  } catch (error) {
    console.error("Failed to list the cars", error);
    return res.status(500).json({ success: false, message: "Failed to list the cars" });
  }
});

// ---------------------------------------------------------------- titles-dealers-reps package (2026-12-04)

// POST /rules/delivered/import - Darren's DELIVERED sheet (STOCK, VIN, DELIVERED, SOURCE): deliveries the book has no
// date for. A date fills a blank delivered date (who wins: a person's or Fleet Command's date stays); no date marks
// the car "delivered, no date" (lib/deliveredRegister.ts). Replaces the previous upload.
router.post("/delivered/import", requirePermission("rules.upload_delivered"), leadUpload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: "Choose the DELIVERED CSV file" });
    const { report, ...result } = await ingestDeliveredCsv(req.file.buffer.toString("utf8"), { by: req.user?.email ?? null });
    // what it did not take, and why (Import Reports, lib/importReport.ts)
    const kept = await reportImport(req, { sheet: "DELIVERED", page: "Rules & Data Check", permission: "rules.upload_delivered" }, result.rawRows, result.rows, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to import DELIVERED", error);
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : "Failed to import DELIVERED" });
  }
});

// GET /rules/uploads - Darren's MANIFEST: every sheet, where it comes from, and when it was last uploaded (lib/uploadLog.ts)
router.get("/uploads", async (_req, res) => {
  try {
    return res.json({ success: true, data: await lastUploads() });
  } catch (error) {
    console.error("Failed to list the uploads", error);
    return res.status(500).json({ success: false, message: "Failed to list the uploads" });
  }
});

export default router;
