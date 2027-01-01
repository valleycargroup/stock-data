import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { TableHead } from "@/components/ui/table";
import { withHelp } from "@/components/HelpTerm";

// Sorting by column heading for a list the page already has in full: first click A to Z / oldest / lowest first, second
// click the other way, third click back to the list's own order. Blanks always go last.
type Value = string | number | null | undefined;
type SortState<K extends string> = { key: K; dir: 1 | -1 } | null;
const isBlank = (v: Value) => v === null || v === undefined || v === "";

export function useSort<T, K extends string>(rows: readonly T[], values: Record<K, (row: T) => Value>) {
  const [sort, setSort] = useState<SortState<K>>(null);
  const sorted = useMemo(() => {
    if (!sort) return [...rows];
    const get = values[sort.key];
    return [...rows].sort((a, b) => {
      const x = get(a);
      const y = get(b);
      if (isBlank(x) || isBlank(y)) return Number(isBlank(x)) - Number(isBlank(y));
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true });
      return c * sort.dir;
    });
  }, [rows, sort, values]);
  const toggle = (key: K) => setSort((s) => (s?.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null));
  return { sorted, sort, toggle };
}

export function SortHead<K extends string>({ k, label, sort, onSort }: { k: K; label: string; sort: SortState<K>; onSort: (key: K) => void }) {
  const dir = sort?.key === k ? sort.dir : 0;
  const Icon = dir === 1 ? ArrowUp : dir === -1 ? ArrowDown : ArrowUpDown;
  return (
    <TableHead className="cursor-pointer select-none whitespace-nowrap" onClick={() => onSort(k)} aria-sort={dir === 1 ? "ascending" : dir === -1 ? "descending" : "none"}>
      <span className="inline-flex items-center gap-1">
        {withHelp(label)}
        {/* the click is the heading's; the button is there for the keyboard */}
        <button type="button" aria-label={`Sort by ${label}`} className="rounded focus:outline-none focus-visible:ring-1 focus-visible:ring-ring">
          <Icon className={`h-3.5 w-3.5 ${dir ? "text-foreground" : "opacity-40"}`} />
        </button>
      </span>
    </TableHead>
  );
}
