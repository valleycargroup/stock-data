import db from "./db";
import { ensureTestDataTables } from "./testData";

// A tick (OK) or cross (failed) on each walkthrough step, per run, so a case can be left half done and picked
// up later without retesting the steps already checked. The step's text is kept with the tick: if the plan's
// wording for that step changes, the old tick no longer shows.

let ensured = false;
export async function ensureStepTable() {
  if (ensured) return;
  await ensureTestDataTables();
  await db.raw(`
    CREATE TABLE IF NOT EXISTS test_step_result (
      run_id uuid NOT NULL REFERENCES test_run(id) ON DELETE CASCADE,
      case_id text NOT NULL,
      step integer NOT NULL,
      status text NOT NULL CHECK (status IN ('ok', 'fail')),
      step_text text NOT NULL,
      tester_email text,
      at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (run_id, case_id, step)
    );
  `);
  ensured = true;
}

export async function runSteps(runId: string) {
  await ensureStepTable();
  return db("test_step_result").where({ run_id: runId }).select("case_id", "step", "status", "step_text", "tester_email", "at");
}

export async function setStep(runId: string, caseId: string, step: number, status: "ok" | "fail" | null, stepText: string, by: string) {
  await ensureStepTable();
  if (status === null) {
    await db("test_step_result").where({ run_id: runId, case_id: caseId, step }).del();
    return null;
  }
  const [row] = await db("test_step_result")
    .insert({ run_id: runId, case_id: caseId, step, status, step_text: stepText, tester_email: by, at: db.fn.now() })
    .onConflict(["run_id", "case_id", "step"])
    .merge()
    .returning(["case_id", "step", "status", "step_text", "tester_email", "at"]);
  return row;
}
