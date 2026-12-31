import { Router } from "express";
import multer from "multer";
import db from "../lib/db";
import { ensureD2dDealTable } from "../lib/schema";
import { d2dDealCreateSchema, d2dDealUpdateSchema } from "../schemas/d2d.schema";
import { ingestD2dCsv } from "../lib/ingestD2d";
import { reportImport } from "../lib/importReport";
import { ensureD2dAuctionColumns } from "../lib/auctionD2d";
import { buildD2dBook, ensureD2dBookColumns, workedDeal, type D2dPeriod } from "../lib/d2dBook";

import { requirePermission } from "../middleware/requireAuth";
import { carLabel, diffFields, noteChange } from "../lib/activityLog";
import { sheetErrorMessage } from "../lib/csvSheet";

const dealLabel = (d: { vin?: string | null; stock_number?: string | null; year?: unknown; make?: string | null; model?: string | null; from_dealer?: string | null; sold_to?: string | null }) =>
  [carLabel(d), d.from_dealer && d.sold_to ? `${d.from_dealer} → ${d.sold_to}` : null].filter(Boolean).join(" · ") || null;
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// D2D: 10% of each fee to its side (per the handoff doc); this reports the
// fees themselves rather than computing the commission split, since no
// commission_type exists yet for d2d_rep against this separate deal book.
router.get("/summary", async (_req, res) => {
  try {
    await ensureD2dAuctionColumns();

    const deals = await db("d2d_deal").orderBy("sale_date", "desc");

    const totalSaleFee = deals.reduce((s, d) => s + Number(d.sale_fee || 0), 0);
    const totalBuyFee = deals.reduce((s, d) => s + Number(d.buy_fee || 0), 0);
    const totalGoodwill = deals.reduce((s, d) => s + Number(d.goodwill || 0), 0);

    const monthBuckets = new Map<string, { count: number; saleFee: number; buyFee: number }>();
    deals.forEach((d) => {
      if (!d.sale_date) return;
      const date = new Date(d.sale_date);
      const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
      const entry = monthBuckets.get(key) || { count: 0, saleFee: 0, buyFee: 0 };
      entry.count += 1;
      entry.saleFee += Number(d.sale_fee || 0);
      entry.buyFee += Number(d.buy_fee || 0);
      monthBuckets.set(key, entry);
    });
    const monthly = Array.from(monthBuckets.entries())
      .map(([month, v]) => ({ month, ...v }))
      .sort((a, b) => a.month.localeCompare(b.month));

    return res.json({
      success: true,
      data: {
        dealCount: deals.length,
        totalSaleFee,
        totalBuyFee,
        totalGoodwill,
        monthly,
        deals: deals.map((d) => ({
          id: d.id,
          vin: d.vin,
          stock_number: d.stock_number,
          seller: d.seller,
          sold_to: d.sold_to,
          sale_date: d.sale_date,
          vehicle_price: d.vehicle_price,
          sale_fee: d.sale_fee,
          buy_fee: d.buy_fee,
          goodwill: d.goodwill,
          // filled in from the Auction (lib/auctionD2d.ts); the sale fee and goodwill are still typed in
          from_auction: Array.isArray(d.auction_fields) && d.auction_fields.length > 0,
        })),
        fromAuctionMissingFee: deals.filter((d) => Array.isArray(d.auction_fields) && d.auction_fields.length > 0 && d.sale_fee === null).length,
      },
    });
  } catch (error) {
    console.error("Failed to build D2D summary", error);
    return res.status(500).json({ success: false, message: "Failed to build D2D summary" });
  }
});

// Real ingestion path for the AUCTION feed (see lib/ingestD2d.ts), replacing
// scripts/import-d2d.js's insert-only manual run. Upserts by VIN so a
// re-upload (a refreshed export) can't create duplicate deals.
router.post("/import", requirePermission("d2d.upload"), upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    await ensureD2dDealTable();
    const { report, ...result } = await ingestD2dCsv(req.file.buffer.toString("utf8"));
    const kept = await reportImport(req, { sheet: "AUCTION (D2D)", page: "Dealer to Dealer", permission: "d2d.upload" }, result.rawRows, result.inserted + result.updated, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest AUCTION (D2D) CSV", error);
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

// The D2D book worked out by Darren's rules (lib/d2dBook.ts): gross, net, value moved, not collected, the
// commission per rep with its match check, by dealer with the loss ratio, unwinds, grouping, month-to-date /
// year-to-date, and the book's own data check. ?period=all|ytd|mtd
router.get("/book", async (req, res) => {
  try {
    const p = String(req.query.period || "all");
    const period: D2dPeriod = p === "ytd" || p === "mtd" ? p : "all";
    return res.json({ success: true, data: await buildD2dBook(period) });
  } catch (error) {
    console.error("Failed to build the D2D book", error);
    return res.status(500).json({ success: false, message: "Failed to build the D2D book" });
  }
});

router.get("/:id", async (req, res) => {
  try {
    await ensureD2dBookColumns();
    const deal = await db("d2d_deal").where({ id: req.params.id }).first();
    if (!deal) {
      return res.status(404).json({ success: false, message: "Deal not found" });
    }
    // the worked-out values sit beside the typed ones
    return res.json({ success: true, data: { ...deal, worked: await workedDeal(deal) } });
  } catch (error) {
    console.error("Failed to load D2D deal", error);
    return res.status(500).json({ success: false, message: "Failed to load D2D deal" });
  }
});

// "D2D needs its own registration with editing capability - full access to
// view and edit dealer-to-dealer sales: the deal, the fees on both sides,
// and the goodwill fields, which are entered by hand per deal." The mount
// gate in app.ts already limits this router to full_admin + d2d_admin.
router.post("/", requirePermission("d2d.edit"), async (req, res) => {
  const parsed = d2dDealCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.message });
  }

  try {
    await ensureD2dBookColumns();
    const [deal] = await db("d2d_deal").insert(parsed.data).returning("*");
    noteChange(req, { recordType: "d2d_deal", recordId: deal.id, recordLabel: dealLabel(deal), changes: diffFields(null, deal, Object.keys(parsed.data)) });
    return res.status(201).json({ success: true, data: deal });
  } catch (error) {
    console.error("Failed to create D2D deal", error);
    return res.status(500).json({ success: false, message: "Failed to create D2D deal" });
  }
});

router.put("/:id", requirePermission("d2d.edit"), async (req, res) => {
  const parsed = d2dDealUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.message });
  }

  try {
    await ensureD2dBookColumns();
    // a field edited by hand is the person's from now on: the Auction feed stops updating it
    const before = await db("d2d_deal").where({ id: req.params.id }).first();
    const edited = Object.keys(parsed.data).filter((k) => (parsed.data as Record<string, unknown>)[k] !== undefined);
    const auctionFields = (before?.auction_fields || []).filter((f: string) => !edited.includes(f));
    const [deal] = await db("d2d_deal").where({ id: req.params.id }).update({ ...parsed.data, auction_fields: auctionFields, updated_at: db.fn.now() }).returning("*");
    if (!deal) {
      return res.status(404).json({ success: false, message: "Deal not found" });
    }
    noteChange(req, { recordType: "d2d_deal", recordId: deal.id, recordLabel: dealLabel(deal), changes: diffFields(before, deal, edited) });
    return res.json({ success: true, data: deal });
  } catch (error) {
    console.error("Failed to update D2D deal", error);
    return res.status(500).json({ success: false, message: "Failed to update D2D deal" });
  }
});

export default router;
