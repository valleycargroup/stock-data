import { useEffect, useState } from "react";
import { testingHistoryApi, type ResultStatus } from "@/lib/testingApi";

// Every result recorded for this case in the run, oldest first, so a "Fail" followed by "Resolved" shows both
// with their notes.

const LABEL: Record<ResultStatus, string> = { pass: "Pass", fail: "Fail", blocked: "Blocked", skipped: "Skipped", resolved: "Resolved" };
const STYLE: Record<ResultStatus, string> = {
  pass: "text-green-700 dark:text-green-400",
  fail: "text-red-700 dark:text-red-400",
  blocked: "text-amber-700 dark:text-amber-400",
  skipped: "text-muted-foreground",
  resolved: "text-blue-700 dark:text-blue-400",
};

const CaseHistory = ({ runId, caseId }: { runId: string; caseId: string }) => {
  const [rows, setRows] = useState<{ status: ResultStatus; note: string | null; tester_email: string | null; at: string }[]>([]);
  useEffect(() => {
    testingHistoryApi.get(runId, caseId).then(setRows).catch(() => setRows([]));
  }, [runId, caseId]);
  if (rows.length < 2) return null;
  return (
    <div className="flex flex-col gap-1 rounded-md bg-muted/50 p-2 text-sm">
      <div className="text-xs font-medium text-muted-foreground">History in this run</div>
      {rows.map((r, i) => (
        <div key={i}>
          <span className={`font-semibold ${STYLE[r.status]}`}>{LABEL[r.status]}</span>{" "}
          <span className="text-muted-foreground">
            {new Date(r.at).toLocaleString()}
            {r.tester_email ? ` by ${r.tester_email}` : ""}
          </span>
          {r.note ? <span>: {r.note}</span> : null}
        </div>
      ))}
    </div>
  );
};

export default CaseHistory;
