import { Router, type Response } from "express";
import { z } from "zod";
import {
  clearAllTestData,
  clearScenario,
  createScenario,
  listRuns,
  recordResult,
  RESULT_STATUSES,
  runResults,
  caseHistory,
  scenarioFigures,
  startRun,
  testDataEnabled,
  testDataStatus,
  TestDataError,
} from "../lib/testData";
import multer from "multer";
import { runSteps, setStep } from "../lib/testSteps";
import { addScreenshot, deleteScreenshot, getScreenshot, listScreenshots, MAX_SCREENSHOT_BYTES } from "../lib/testAttachments";
import { pullCrm } from "../lib/crmFeed";
import { pullFleetCommand } from "../lib/fleetCommandFeed";
import { pullAuction } from "../lib/auctionFeed";

// The Testing tab (Tech Support only: mounted in app.ts with requireRole("tech_support"), which on its own
// does NOT let a full admin in). Test data itself is switched off unless TEST_DATA_ENABLED=true and the
// server is not production (lib/testData.ts).
const router = Router();

const who = (req: { user?: { email?: string } }) => req.user?.email || "tech_support";

function fail(res: Response, error: unknown) {
  const status = error instanceof TestDataError ? error.status : 500;
  const message = error instanceof Error ? error.message : String(error);
  if (status === 500) console.error("[testing]", error);
  return res.status(status).json({ success: false, message });
}

router.get("/status", async (_req, res) => {
  try {
    return res.json({ success: true, data: await testDataStatus() });
  } catch (e) {
    return fail(res, e);
  }
});

// the headline figures when this scenario was created, and now (read only)
router.get("/scenarios/:id/figures", async (req, res) => {
  try {
    return res.json({ success: true, data: await scenarioFigures(req.params.id) });
  } catch (error) {
    console.error("Failed to load test figures", error);
    return res.status(500).json({ success: false, message: "Failed to load the figures" });
  }
});

router.post("/scenarios/:id/create", async (req, res) => {
  try {
    return res.json({ success: true, data: await createScenario(req.params.id, who(req)) });
  } catch (e) {
    return fail(res, e);
  }
});

router.post("/scenarios/:id/clear", async (req, res) => {
  try {
    return res.json({ success: true, data: await clearScenario(req.params.id) });
  } catch (e) {
    return fail(res, e);
  }
});

router.post("/clear-all", async (_req, res) => {
  try {
    return res.json({ success: true, data: await clearAllTestData() });
  } catch (e) {
    return fail(res, e);
  }
});

// "Pull now" for a feed, so a walkthrough can carry on straight after creating cross-app data
router.post("/pull/:feed", async (req, res) => {
  try {
    const s = testDataEnabled();
    if (!s.enabled) throw new TestDataError(`Test data is switched off on this server. ${s.reason}`, 403);
    const by = `testing tab (${who(req)})`;
    const feed = req.params.feed;
    const data =
      feed === "crm" ? await pullCrm(by) : feed === "fleet_command" ? await pullFleetCommand(by) : feed === "auction" ? await pullAuction(by) : null;
    if (!data) throw new TestDataError(`No feed called ${feed}`, 404);
    return res.json({ success: true, data });
  } catch (e) {
    // a paused or unconfigured feed says so in plain words
    if (!(e instanceof TestDataError) && e instanceof Error) return res.status(409).json({ success: false, message: e.message });
    return fail(res, e);
  }
});

router.get("/runs", async (_req, res) => {
  try {
    return res.json({ success: true, data: await listRuns() });
  } catch (e) {
    return fail(res, e);
  }
});

router.post("/runs", async (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Give the run a name" });
  try {
    return res.json({ success: true, data: await startRun(parsed.data.name, who(req)) });
  } catch (e) {
    return fail(res, e);
  }
});

router.get("/runs/:id/results", async (req, res) => {
  try {
    return res.json({ success: true, data: await runResults(req.params.id) });
  } catch (e) {
    return fail(res, e);
  }
});

router.get("/runs/:id/history", async (req, res) => {
  try {
    return res.json({ success: true, data: await caseHistory(req.params.id, String(req.query.caseId || "")) });
  } catch (e) {
    return fail(res, e);
  }
});

router.post("/runs/:id/results", async (req, res) => {
  const parsed = z
    .object({ caseId: z.string().trim().min(1).max(200), status: z.enum(RESULT_STATUSES), note: z.string().max(4000).nullish() })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "caseId and a status (pass, fail, blocked, skipped, resolved) are needed" });
  try {
    return res.json({ success: true, data: await recordResult(req.params.id, parsed.data.caseId, parsed.data.status, parsed.data.note?.trim() || null, who(req)) });
  } catch (e) {
    return fail(res, e);
  }
});


// Screenshots on a result (kept with the run; Clear test data never removes them)
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_SCREENSHOT_BYTES } });
router.get("/runs/:id/screenshots", async (req, res) => {
  try {
    return res.json({ success: true, data: await listScreenshots(req.params.id, typeof req.query.caseId === "string" ? req.query.caseId : undefined) });
  } catch (e) {
    return fail(res, e);
  }
});
router.post("/runs/:id/screenshots", upload.single("file"), async (req, res) => {
  const caseId = typeof req.body?.caseId === "string" ? req.body.caseId.trim() : "";
  if (!req.file || !caseId) return res.status(400).json({ success: false, message: "A picture and the case are needed" });
  try {
    return res.json({ success: true, data: await addScreenshot(req.params.id, caseId, req.file, who(req)) });
  } catch (e) {
    return fail(res, e);
  }
});
router.get("/screenshots/:id", async (req, res) => {
  try {
    const shot = await getScreenshot(req.params.id);
    res.setHeader("Content-Type", shot.mime);
    res.setHeader("Content-Disposition", `inline; filename="${shot.filename.replace(/"/g, "")}"`);
    return res.send(shot.data);
  } catch (e) {
    return fail(res, e);
  }
});
router.delete("/screenshots/:id", async (req, res) => {
  try {
    await deleteScreenshot(req.params.id);
    return res.json({ success: true });
  } catch (e) {
    return fail(res, e);
  }
});


// Ticks on walkthrough steps (OK / failed), per run
router.get("/runs/:id/steps", async (req, res) => {
  try {
    return res.json({ success: true, data: await runSteps(req.params.id) });
  } catch (e) {
    return fail(res, e);
  }
});
router.put("/runs/:id/steps", async (req, res) => {
  const parsed = z
    .object({ caseId: z.string().trim().min(1).max(200), step: z.number().int().min(0).max(200), status: z.enum(["ok", "fail"]).nullable(), text: z.string().max(4000) })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "caseId, step, status (ok, fail or null) and text are needed" });
  try {
    const b = parsed.data;
    return res.json({ success: true, data: await setStep(req.params.id, b.caseId, b.step, b.status, b.text, who(req)) });
  } catch (e) {
    return fail(res, e);
  }
});

export default router;
