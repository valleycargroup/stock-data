import { useEffect, useState } from "react";
import FindCarBox, { matchesFind, useFind } from "@/components/FindCarBox";
import TablePagination from "@/components/layout/TablePagination";

// The filter box and pages on a feed page's difference table. The server sends every row of each list up to its
// cap (5,000; the full count is in `total`); the box searches every text in the rows (VIN, stock #, the car, both
// sides' values) and the table shows them a page at a time (25 rows, or 50 on the "not in the book" lists, to start).
// Michael 2026-12-15: lists like these grow every week, so they page instead of stopping at the first rows.
export function useFeedRows<T extends object>(rows: T[], total: number, id: string, SHOW = 25) {
  const { q, setQ, find } = useFind();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(SHOW);
  const matched = find ? rows.filter((r) => matchesFind(find, ...Object.values(r).map((v) => (typeof v === "string" ? v : null)))) : rows;
  const pages = Math.max(1, Math.ceil(matched.length / size));
  // a new search, or a list that got shorter, starts again from a page that exists
  useEffect(() => setPage(1), [find, size]);
  const current = Math.min(page, pages);
  const start = (current - 1) * size;
  const shown = matched.slice(start, start + size);
  const sentNote = total > rows.length ? ` Only the first ${rows.length} of the ${total} are here to search and page through.` : "";
  const note = find ? `${matched.length} of the ${rows.length} rows ${matched.length === 1 ? "matches" : "match"} "${find}".${sentNote}` : sentNote.trim() || null;
  const box = rows.length > 0 ? <FindCarBox id={id} value={q} onChange={setQ} placeholder="Filter: VIN, stock # or car" className="mb-3 w-80" /> : null;
  const pager =
    matched.length > Math.min(size, SHOW) ? (
      <div className="mt-3">
        <TablePagination
          currentPage={current}
          totalPages={pages}
          itemsPerPage={size}
          totalItems={matched.length}
          startIndex={start}
          endIndex={start + size}
          onPageChange={setPage}
          onItemsPerPageChange={setSize}
          itemsPerPageOptions={[SHOW, 100, 250]}
        />
      </div>
    ) : null;
  return { box, shown, note, pager };
}
