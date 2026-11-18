import type { TestCase } from "@/testing/testPlan";

// A chip on every walkthrough step saying where it sits: before the test data exists, the step that creates
// it, after it's created, the step that pulls a feed, after the pull. Worked out from the step's own words, so
// the plan doesn't need extra fields: a step that tells you to press "Create" is the Create step; one that tells
// you to press "Pull now" is the Pull step (but not "do not press Pull now yet"); "Clear" likewise.

export type Phase = "before" | "create" | "after-create" | "pull" | "after-pull" | "clear" | "after-clear";

const LABEL: Record<Phase, string> = {
  before: "Before Create",
  create: "Create test data",
  "after-create": "After Create",
  pull: "Pull now",
  "after-pull": "After Pull now",
  clear: "Clear test data",
  "after-clear": "After Clear",
};
const STYLE: Record<Phase, string> = {
  before: "border border-amber-400 text-amber-800 dark:text-amber-300",
  create: "bg-green-700 text-white",
  "after-create": "border border-green-600 text-green-800 dark:text-green-300",
  pull: "bg-blue-700 text-white",
  "after-pull": "border border-blue-600 text-blue-800 dark:text-blue-300",
  clear: "bg-red-700 text-white",
  "after-clear": "border border-red-600 text-red-800 dark:text-red-300",
};

// What the step itself tells you to do: words in brackets are side notes ("if it was already pulled, press
// Clear and Create again") and don't make the step a Clear or Create step.
const mainText = (text: string) => text.replace(/\([^)]*\)/g, " ");

const says = (raw: string, word: string) => {
  const text = mainText(raw);
  // "Create Payroll if needed …", "Create both scenarios …": a step that starts with Create creates the test data
  if (word === "Create" && (/^\s*create\b/i.test(text) || /(^|[.!?]\s+|then\s+)create\b[^.]*\bon this Testing page/i.test(text))) return true;
  // "On this Testing page create Fleet Command costs first", "As Tech Support, create Fleet Command costs …":
  // create followed by a scenario's name (capitalised) is a Create step too
  if (word === "Create" && /\bcreate\s+(?:"|“)?[A-Z]/.test(text) && !/(do not|don't|never)\s+create/i.test(text)) return true;
  return new RegExp(`press(?:es)?\\s+(?:"|“)?${word}`, "i").test(text) && !new RegExp(`(do not|don't|never)\\s+press(?:\\s+any)?\\s+(?:"|“)?${word}`, "i").test(text);
};

export function stepPhases(c: TestCase): (Phase | null)[] {
  if (!c.scenarios.length) return c.steps.map(() => null);
  // a case whose steps never press Create expects its test data to exist already (made with the Create button
  // above the walkthrough), so its steps start "After Create"
  let state: Phase = c.steps.some((st) => says(st.do, "Create")) ? "before" : "after-create";
  return c.steps.map((st) => {
    if (says(st.do, "Pull now")) {
      state = "after-pull";
      return "pull";
    }
    if (says(st.do, "Create")) {
      state = "after-create";
      return "create";
    }
    if (says(st.do, "Clear")) {
      state = "after-clear";
      return "clear";
    }
    return state;
  });
}

export function PhaseChip({ phase }: { phase: Phase | null }) {
  if (!phase) return null;
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${STYLE[phase]}`}>{LABEL[phase]}</span>;
}

// Which feeds a step pulls, from its own words ("Pull now: Auction", "Open Fleet Command and press Pull now").
// Empty when it doesn't say: the case's own feeds are meant then.
export function stepFeeds(raw: string): ("crm" | "fleet_command" | "auction")[] {
  const text = mainText(raw);
  const out: ("crm" | "fleet_command" | "auction")[] = [];
  if (/\bCRM\b/.test(text)) out.push("crm");
  if (/Fleet Command/i.test(text)) out.push("fleet_command");
  if (/\bAuction\b/.test(text)) out.push("auction");
  return out;
}

// true when the step itself presses Create (it may also be a Pull step)
export const stepCreates = (raw: string) => says(raw, "Create");

// The steps (1-based) that expect the test data not pulled yet: from the start up to the first "Pull now" step,
// in a case that has a Pull step or says "do not pull … yet". Empty when the case never pulls.
export function stepsBeforePull(c: TestCase): number[] {
  const phases = stepPhases(c);
  const firstPull = phases.indexOf("pull");
  const saysNotYet = c.steps.some((st) => /(do not|don't)\s+pull\b/i.test(mainText(st.do)));
  if (firstPull < 0 && !saysNotYet) return [];
  const end = firstPull < 0 ? c.steps.length : firstPull;
  const out: number[] = [];
  for (let i = 0; i < end; i++) if (phases[i] === "create" || phases[i] === "after-create" || phases[i] === "before") out.push(i + 1);
  return out;
}

// true when the case needs test data but none of its steps creates it: create it before step 1
export const needsCreateFirst = (c: TestCase) => c.scenarios.length > 0 && !c.steps.some((st) => says(st.do, "Create"));
