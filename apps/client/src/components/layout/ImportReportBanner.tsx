import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { IMPORT_REPORT_EVENT, type ImportReportKind } from "@/lib/api";

// After any upload: what it did not take, with a link to its import report. Shown at the top of every page until
// closed or the next upload (a page's own "Import complete" message still shows as before).
interface Announced {
  reportId?: string;
  reportSheet: string;
  reportCounts?: Partial<Record<ImportReportKind, number>>;
}

const PARTS: { kind: ImportReportKind; one: string; many: string }[] = [
  { kind: "skipped", one: "row not imported", many: "rows not imported" },
  { kind: "unmatched", one: "row whose car is not in the book", many: "rows whose car is not in the book" },
  { kind: "unreadable", one: "value not readable", many: "values not readable" },
  { kind: "kept", one: "value not changed", many: "values not changed" },
];

const ImportReportBanner = () => {
  const [last, setLast] = useState<Announced | null>(null);
  useEffect(() => {
    const on = (e: Event) => setLast((e as CustomEvent<Announced>).detail);
    window.addEventListener(IMPORT_REPORT_EVENT, on);
    return () => window.removeEventListener(IMPORT_REPORT_EVENT, on);
  }, []);
  if (!last) return null;

  const counts = last.reportCounts ?? {};
  const said = PARTS.filter((p) => (counts[p.kind] ?? 0) > 0).map((p) => `${counts[p.kind]} ${counts[p.kind] === 1 ? p.one : p.many}`);
  const clean = said.length === 0;

  return (
    <div
      className={`mb-4 flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm ${
        clean ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"
      }`}>
      <div>
        <b>{last.reportSheet} upload:</b> {clean ? "everything in the file was taken." : `${said.join(", ")}.`}{" "}
        {last.reportId && (
          <Link to={`/import-reports/${last.reportId}`} className="underline" onClick={() => setLast(null)}>
            See what was not taken
          </Link>
        )}
      </div>
      <button type="button" aria-label="Close" onClick={() => setLast(null)} className="opacity-60 hover:opacity-100">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
};

export default ImportReportBanner;
