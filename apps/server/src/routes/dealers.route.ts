import { Router, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { ensureVehiclePayrollColumns, ensureVehicleSoldToColumn, ensureVehicleTitleColumns } from "../lib/schema";
import { dealerCarsBehind, dealerDetail, dealersSummary, ingestCheckStatusCsv, loadDealerCars } from "../lib/dealerStatements";
import { reportImport } from "../lib/importReport";
import {
  DealerConfirmNeeded,
  DealerMatchError,
  aliasImpact,
  dealerChoices,
  dealerCount,
  dealerMatching,
  dealerReports,
  keepAsLocalDealer,
  linkName,
  relinkDealerCars,
  restoreAlias,
  setNameSkipped,
  unlinkAlias,
} from "../lib/dealerBook";

import { requirePermission } from "../middleware/requireAuth";
import { keepApart, keptApartList, undoKeepApart } from "../lib/dealerNameMerge";
import { sheetErrorMessage } from "../lib/csvSheet";
import { dealerSheet, dealerSheetRows } from "../lib/dealerSheet";
import { setCarDate } from "../lib/carDates";
import { reasonField, sheetPage } from "./costSheetRoutes";
import { can } from "../middleware/requireAuth";
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// The rules (owed, over 30 days, fully exposed, dealers in the book, chase notes) are in
// lib/dealerStatements.ts, ported from Darren's 17 Sept dealer face.
//
// Bug fix 2026-09-29 kept: "fully exposed" checks the title shipped date (or status Clear), not the
// title_status "Sent" that never existed (see title.schema.ts's TITLE_STATUSES).

async function ensureColumns() {
  await ensureVehiclePayrollColumns();
  await ensureVehicleSoldToColumn();
  await ensureVehicleTitleColumns();
}

router.get("/summary", async (_req, res) => {
  try {
    await ensureColumns();
    return res.json({ success: true, data: await dealersSummary() });
  } catch (error) {
    console.error("Failed to build dealers summary", error);
    return res.status(500).json({ success: false, message: "Failed to build dealers summary" });
  }
});

// The cars behind a tile: ?set=owed | exposed | over30
router.get("/cars", async (req, res) => {
  try {
    await ensureColumns();
    return res.json({ success: true, data: await dealerCarsBehind(String(req.query.set || "")) });
  } catch (error) {
    console.error("Failed to list dealer cars", error);
    return res.status(500).json({ success: false, message: "Failed to list the cars" });
  }
});

// Sheet view: every car sold, with the day the dealer paid us (lib/dealerSheet.ts)
router.get("/payments", async (req, res) => {
  const { f, limit, offset } = sheetPage(req);
  try {
    await ensureColumns();
    return res.json({ success: true, data: await dealerSheet(f, limit, offset) });
  } catch (error) {
    console.error("Failed to list the cars dealers pay for", error);
    return res.status(500).json({ success: false, message: "Failed to list the cars" });
  }
});

const paymentSchema = z.object({
  ids: z.array(z.string().uuid()).min(1, "Tick at least one car").max(500, "That is more than 500 cars at once"),
  paid_date: z.string().nullable(),
  reason: reasonField,
});
router.put("/payments", requirePermission("dealers.payments"), async (req, res) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || "Pick the day the dealer paid" });
  const ids = [...new Set(parsed.data.ids)];
  try {
    const result = await setCarDate(req, "dealer_paid_at", ids, parsed.data.paid_date, { reason: parsed.data.reason ?? "", mayChangeAuto: can(req, "vehicles.change_auto_values") });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message, needsReason: result.needsReason, warning: result.warning });
    return res.json({ success: true, data: { lines: await dealerSheetRows(ids) } });
  } catch (error) {
    console.error("Failed to set the day the dealer paid us", error);
    return res.status(500).json({ success: false, message: "Failed to save. Nothing was changed." });
  }
});

// Michelle's CHECK_STATUS sheet: only the CHECK STATUS note is kept, by VIN. Each upload replaces the last.
router.post("/import/check-status", requirePermission("dealers.upload_check_status"), upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const { report, ...result } = await ingestCheckStatusCsv(req.file.buffer.toString("utf8"), req.user?.email || "full_admin");
    const kept = await reportImport(req, { sheet: "CHECK_STATUS", page: "Dealers", permission: "dealers.upload_check_status" }, result.rawRows, result.notes, report);
    return res.json({ success: true, data: { ...result, ...kept } });
  } catch (error) {
    console.error("Failed to ingest CHECK_STATUS CSV", error);
    if (error instanceof Error && /CHECK STATUS column/.test(error.message)) {
      return res.status(400).json({ success: false, message: error.message });
    }
    return res.status(sheetErrorMessage(error) ? 400 : 500).json({ success: false, message: sheetErrorMessage(error) ?? "Failed to ingest CSV" });
  }
});

// ---- The dealer table and the "Match dealer names" screen (lib/dealerBook.ts). Same access as the
// rest of the Dealers tab (full admin and Tech Support). Two-part paths, so no dealer name can hide them.

const who = (req: Request) => req.user?.email || "unknown";

function matchError(res: Response, error: unknown, what: string) {
  if (error instanceof DealerMatchError) return res.status(400).json({ success: false, message: error.message });
  console.error(`Failed to ${what}`, error);
  return res.status(500).json({ success: false, message: `Failed to ${what}` });
}

// Whether any dealer exists yet: the Dealers tab shows the matching card only then.
router.get("/names/status", async (_req, res) => {
  try {
    const n = await dealerCount();
    return res.json({ success: true, data: { dealers: n } });
  } catch (error) {
    return matchError(res, error, "read the dealer table");
  }
});

router.get("/names/matching", async (_req, res) => {
  try {
    await ensureColumns();
    const { cars } = await loadDealerCars();
    return res.json({ success: true, data: await dealerMatching(cars) });
  } catch (error) {
    return matchError(res, error, "build the dealer matching list");
  }
});

// Dealer reports: possible duplicate dealers on the Auction, and dealers with no billing email
router.get("/names/reports", async (_req, res) => {
  try {
    await ensureColumns();
    const { cars } = await loadDealerCars();
    return res.json({ success: true, data: await dealerReports(cars) });
  } catch (error) {
    return matchError(res, error, "build the dealer reports");
  }
});

router.get("/names/choices", async (_req, res) => {
  try {
    return res.json({ success: true, data: await dealerChoices() });
  } catch (error) {
    return matchError(res, error, "list the dealers");
  }
});

const linkSchema = z.object({ name: z.string().trim().min(1).max(300), dealerId: z.string().uuid() });
const nameSchema = z.object({ name: z.string().trim().min(1).max(300) });
const skipSchema = z.object({ name: z.string().trim().min(1).max(300), skipped: z.boolean() });

// titles-dealers-reps package (2026-12-04): spellings that differ only by spaces / punctuation / capitals count as one
// dealer (Settings > Book Rules, lib/dealerNameMerge.ts). A person can keep a spelling apart, with a reason, and undo it.
router.get("/names/kept-apart", async (_req, res) => {
  try {
    return res.json({ success: true, data: await keptApartList() });
  } catch (error) {
    console.error("Failed to list kept-apart dealer names", error);
    return res.status(500).json({ success: false, message: "Failed to list the names" });
  }
});
const keepApartSchema = z.object({ name: z.string().trim().min(1).max(300), reason: z.string().trim().min(5, "Say why (a few words)").max(500) });
router.post("/names/keep-apart", requirePermission("dealers.merge_names"), async (req, res) => {
  const parsed = keepApartSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message ?? "A name and a reason are needed" });
  try {
    const r = await keepApart(parsed.data.name, parsed.data.reason, req.user?.email || "full_admin");
    await relinkDealerCars();
    return res.json({ success: true, data: r });
  } catch (error) {
    console.error("Failed to keep a dealer name apart", error);
    return res.status(500).json({ success: false, message: "Failed to save" });
  }
});
router.post("/names/merges/:id/undo", requirePermission("dealers.merge_names"), async (req, res) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!z.string().uuid().safeParse(req.params.id).success) return res.status(400).json({ success: false, message: "Not a kept-apart name" });
  if (reason.length < 5) return res.status(400).json({ success: false, message: "Say why (a few words)" });
  try {
    const ok = await undoKeepApart(req.params.id, reason, req.user?.email || "full_admin");
    if (!ok) return res.status(404).json({ success: false, message: "Already undone" });
    await relinkDealerCars();
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to undo a kept-apart dealer name", error);
    return res.status(500).json({ success: false, message: "Failed to save" });
  }
});

router.post("/names/link", requirePermission("dealers.match_names"), async (req, res) => {
  const parsed = linkSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "A name and a dealer are needed" });
  try {
    await linkName(parsed.data.name, parsed.data.dealerId, who(req));
    return res.json({ success: true });
  } catch (error) {
    return matchError(res, error, "link the name");
  }
});

router.post("/names/local", requirePermission("dealers.match_names"), async (req, res) => {
  const parsed = nameSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "A name is needed" });
  try {
    const id = await keepAsLocalDealer(parsed.data.name, who(req));
    return res.json({ success: true, data: { id } });
  } catch (error) {
    return matchError(res, error, "keep the name as a local dealer");
  }
});

router.post("/names/skip", requirePermission("dealers.match_names"), async (req, res) => {
  const parsed = skipSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "A name is needed" });
  try {
    await setNameSkipped(parsed.data.name, parsed.data.skipped, who(req));
    return res.json({ success: true });
  } catch (error) {
    return matchError(res, error, "skip the name");
  }
});

// What unlinking a name would do (cars and money), shown before the person confirms
router.get("/names/aliases/:id/impact", async (req, res) => {
  if (!z.string().uuid().safeParse(req.params.id).success) return res.status(400).json({ success: false, message: "Not a name link" });
  try {
    await ensureColumns();
    const { cars } = await loadDealerCars();
    return res.json({ success: true, data: await aliasImpact(req.params.id, cars) });
  } catch (error) {
    return matchError(res, error, "work out what unlinking would do");
  }
});

// Unlinking moves cars, so it is never done on a bare request: the body must carry `confirm` (the exact
// name) and a `reason` (5+ characters), or the answer is 409 with the impact. The link is archived, not
// deleted (Restore below brings it back), and the reason goes into the change log.
const unlinkSchema = z.object({ confirm: z.string().max(300).optional(), reason: z.string().max(1000).optional() });
async function unlinkHandler(req: Request, res: Response) {
  if (!z.string().uuid().safeParse(req.params.id).success) return res.status(400).json({ success: false, message: "Not a name link" });
  const body = unlinkSchema.safeParse(req.body ?? {});
  try {
    await ensureColumns();
    const { cars } = await loadDealerCars();
    const impact = await unlinkAlias(req.params.id, who(req), body.success ? body.data.confirm : undefined, body.success ? body.data.reason : undefined, cars);
    return res.json({ success: true, data: impact });
  } catch (error) {
    if (error instanceof DealerConfirmNeeded) return res.status(409).json({ success: false, message: error.message, impact: error.impact });
    return matchError(res, error, "unlink the name");
  }
}
router.post("/names/aliases/:id/unlink", requirePermission("dealers.match_names"), unlinkHandler);
router.delete("/names/aliases/:id", requirePermission("dealers.match_names"), unlinkHandler); // same rules; kept for anything still calling it

router.post("/names/aliases/:id/restore", requirePermission("dealers.match_names"), async (req, res) => {
  if (!z.string().uuid().safeParse(req.params.id).success) return res.status(400).json({ success: false, message: "Not a name link" });
  try {
    return res.json({ success: true, data: await restoreAlias(req.params.id, who(req)) });
  } catch (error) {
    return matchError(res, error, "restore the name");
  }
});

// A dealer's whole position: every car they owe on (with the chase note), all-time figures, and the
// cars behind each tile. A dealer with nothing owed still opens (Darren's search reaches every dealer).
router.get("/:dealer", async (req, res) => {
  try {
    await ensureColumns();
    const data = await dealerDetail(req.params.dealer);
    if (!data) return res.status(404).json({ success: false, message: "No cars sold to this dealer" });
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Failed to load dealer detail", error);
    return res.status(500).json({ success: false, message: "Failed to load dealer detail" });
  }
});

export default router;
