import { Fragment, type ReactElement } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";

// A page's Import / Export buttons laid out one row per sheet: Imports in the left column, Exports in the right,
// every button the same width with its icon and label lined up. A button the person may not use leaves its cell
// empty so the rows stay aligned; a sheet with neither is left out, and so is a column nobody on the page can use.
type SheetButton = ReactElement<{ permission: string }>;
export interface SheetRow {
  upload?: SheetButton;
  export?: SheetButton;
}

export default function SheetButtons({ rows }: { rows: SheetRow[] }) {
  const { user } = useAuth();
  const allowed = (el?: SheetButton) => (el && can(user, el.props.permission) ? el : null);
  const visible = rows.map((r) => ({ upload: allowed(r.upload), export: allowed(r.export) })).filter((r) => r.upload || r.export);
  if (visible.length === 0) return null;
  const hasUpload = visible.some((r) => r.upload);
  const hasExport = visible.some((r) => r.export);

  return (
    <div className={`grid gap-2 ${hasUpload && hasExport ? "grid-cols-2" : "grid-cols-1"} [&_button]:w-full [&_button]:justify-start`}>
      {visible.map((r, i) => (
        <Fragment key={i}>
          {hasUpload && <div>{r.upload}</div>}
          {hasExport && <div>{r.export}</div>}
        </Fragment>
      ))}
    </div>
  );
}
