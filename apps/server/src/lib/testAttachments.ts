import db from "./db";
import { ensureTestDataTables, TestDataError } from "./testData";

// Screenshots on test results (Testing tab): kept per run and case, separate from test data, so "Clear test
// data" never removes them. Stored in the database (small images; 5 MB each at most).

export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

let ensured = false;
export async function ensureAttachmentTable() {
  if (ensured) return;
  await ensureTestDataTables();
  await db.raw(`
    CREATE TABLE IF NOT EXISTS test_attachment (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      run_id uuid NOT NULL REFERENCES test_run(id) ON DELETE CASCADE,
      case_id text NOT NULL,
      filename text NOT NULL,
      mime text NOT NULL,
      size integer NOT NULL,
      data bytea NOT NULL,
      added_by text,
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_test_attachment_run_case ON test_attachment(run_id, case_id);
  `);
  ensured = true;
}

export async function addScreenshot(runId: string, caseId: string, file: { originalname: string; mimetype: string; size: number; buffer: Buffer }, by: string) {
  await ensureAttachmentTable();
  if (!IMAGE_TYPES.has(file.mimetype)) throw new TestDataError("Only pictures can be added (PNG, JPG, GIF or WebP).", 400);
  if (file.size > MAX_SCREENSHOT_BYTES) throw new TestDataError("That picture is over 5 MB.", 400);
  if (!(await db("test_run").where({ id: runId }).first("id"))) throw new TestDataError("No such test run", 404);
  const [row] = await db("test_attachment")
    .insert({ run_id: runId, case_id: caseId, filename: file.originalname || "screenshot.png", mime: file.mimetype, size: file.size, data: file.buffer, added_by: by })
    .returning(["id", "case_id", "filename", "size", "added_by", "at"]);
  return row;
}

export async function listScreenshots(runId: string, caseId?: string) {
  await ensureAttachmentTable();
  const q = db("test_attachment").where({ run_id: runId }).select("id", "case_id", "filename", "size", "added_by", "at").orderBy("at");
  if (caseId) q.where({ case_id: caseId });
  return q;
}

export async function getScreenshot(id: string) {
  await ensureAttachmentTable();
  const row = await db("test_attachment").where({ id }).first("filename", "mime", "data");
  if (!row) throw new TestDataError("No such screenshot", 404);
  return row as { filename: string; mime: string; data: Buffer };
}

export async function deleteScreenshot(id: string) {
  await ensureAttachmentTable();
  const n = await db("test_attachment").where({ id }).del();
  if (!n) throw new TestDataError("No such screenshot", 404);
}
