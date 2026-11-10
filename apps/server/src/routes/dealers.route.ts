import { Router, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { ensureVehiclePayrollColumns, ensureVehicleSoldToColumn, ensureVehicleTitleColumns } from "../lib/schema";
import { dealerCarsBehind, dealerDetail, dealersSummary, ingestCheckStatusCsv, loadDealerCars } from "../lib/dealerStatements";
import {
  DealerMatchError,
  dealerChoices,
  dealerCount,
  dealerMatching,
  keepAsLocalDealer,
  linkName,
  setNameSkipped,
  unlinkAlias,
} from "../lib/dealerBook";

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

// Michelle's CHECK_STATUS sheet: only the CHECK STATUS note is kept, by VIN. Each upload replaces the last.
router.post("/import/check-status", upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "No file uploaded (expected field 'file')" });
  }
  try {
    const result = await ingestCheckStatusCsv(req.file.buffer.toString("utf8"), req.user?.email || "full_admin");
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error("Failed to ingest CHECK_STATUS CSV", error);
    if (error instanceof Error && /CHECK STATUS column/.test(error.message)) {
      return res.status(400).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: "Failed to ingest CSV" });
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

router.post("/names/link", async (req, res) => {
  const parsed = linkSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "A name and a dealer are needed" });
  try {
    await linkName(parsed.data.name, parsed.data.dealerId, who(req));
    return res.json({ success: true });
  } catch (error) {
    return matchError(res, error, "link the name");
  }
});

router.post("/names/local", async (req, res) => {
  const parsed = nameSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "A name is needed" });
  try {
    const id = await keepAsLocalDealer(parsed.data.name, who(req));
    return res.json({ success: true, data: { id } });
  } catch (error) {
    return matchError(res, error, "keep the name as a local dealer");
  }
});

router.post("/names/skip", async (req, res) => {
  const parsed = skipSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "A name is needed" });
  try {
    await setNameSkipped(parsed.data.name, parsed.data.skipped, who(req));
    return res.json({ success: true });
  } catch (error) {
    return matchError(res, error, "skip the name");
  }
});

router.delete("/names/aliases/:id", async (req, res) => {
  if (!z.string().uuid().safeParse(req.params.id).success) return res.status(400).json({ success: false, message: "Not a name link" });
  try {
    await unlinkAlias(req.params.id, who(req));
    return res.json({ success: true });
  } catch (error) {
    return matchError(res, error, "unlink the name");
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
