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

const says = (text: string, word: string) =>
  new RegExp(`press(?:es)?\\s+(?:"|“)?${word}`, "i").test(text) && !new RegExp(`(do not|don't|never)\\s+press(?:\\s+any)?\\s+(?:"|“)?${word}`, "i").test(text);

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

// true when the case needs test data but none of its steps creates it: create it before step 1
export const needsCreateFirst = (c: TestCase) => c.scenarios.length > 0 && !c.steps.some((st) => says(st.do, "Create"));
