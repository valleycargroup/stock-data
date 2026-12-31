import { useEffect, useRef, useState, type ReactElement } from "react";
import { ChevronDown, Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";

// A page's sheet buttons as two small menus, "Import" and "Export", side by side in the page header, each listing
// its sheets. Only the buttons the person may use are listed; a menu with none is left out.
type SheetButton = ReactElement<{ permission: string }>;
export interface SheetRow {
  upload?: SheetButton;
  export?: SheetButton;
}

function SheetMenu({ label, icon, items }: { label: string; icon: ReactElement; items: SheetButton[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <Button variant="outline" size="sm" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
        {icon}
        {label}
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
      </Button>
      {/* Kept mounted while closed (only hidden): an Import's file picker and its upload must outlive the menu closing. */}
      <div
        role="menu"
        className={`${open ? "flex" : "hidden"} absolute right-0 z-50 mt-1 min-w-full flex-col gap-1 rounded-lg border bg-background p-1 shadow-lg [&_button]:w-full [&_button]:justify-start [&_button]:border-transparent`}
        onClick={() => setOpen(false)}
      >
        {items.map((el, i) => (
          <div key={i}>{el}</div>
        ))}
      </div>
    </div>
  );
}

export default function SheetButtons({ rows }: { rows: SheetRow[] }) {
  const { user } = useAuth();
  const allowed = (el?: SheetButton): el is SheetButton => !!el && can(user, el.props.permission);
  const uploads = rows.map((r) => r.upload).filter(allowed);
  const exports = rows.map((r) => r.export).filter(allowed);
  if (uploads.length === 0 && exports.length === 0) return null;

  return (
    <div className="flex items-center gap-2">
      {uploads.length > 0 && <SheetMenu label="Import" icon={<Upload className="h-4 w-4" />} items={uploads} />}
      {exports.length > 0 && <SheetMenu label="Export" icon={<Download className="h-4 w-4" />} items={exports} />}
    </div>
  );
}
