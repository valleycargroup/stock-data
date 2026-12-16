import { useEffect, useState } from "react";
import TablePagination from "@/components/layout/TablePagination";

// Pages for a list that grows every week (Michael 2026-12-15: "go through all lists like this that will most likely get
// very large after weeks"). Returns the rows of the current page and the pager to put under the table (nothing when
// everything fits on one page). `resetKey` (a search, a filter) starts again from page 1 when it changes.
export function usePaged<T>(rows: readonly T[], size = 50, resetKey: unknown = null) {
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(size);
  useEffect(() => setPage(1), [resetKey, perPage]);
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const current = Math.min(page, pages);
  const start = (current - 1) * perPage;
  const pageRows = rows.slice(start, start + perPage);
  const pager =
    rows.length > Math.min(perPage, size) ? (
      <div className="mt-3">
        <TablePagination
          currentPage={current}
          totalPages={pages}
          itemsPerPage={perPage}
          totalItems={rows.length}
          startIndex={start}
          endIndex={start + perPage}
          onPageChange={setPage}
          onItemsPerPageChange={setPerPage}
          itemsPerPageOptions={[size, 100, 250]}
        />
      </div>
    ) : null;
  return { pageRows, pager };
}

// The same as a wrapper, for a list worked out after a page's early returns (where a hook cannot be called):
// <Paged rows={rows} resetKey={search}>{(page) => <Table>…{page.map(…)}…</Table>}</Paged>
export function Paged<T>({ rows, size = 50, resetKey = null, children }: { rows: readonly T[]; size?: number; resetKey?: unknown; children: (pageRows: T[]) => React.ReactNode }) {
  const { pageRows, pager } = usePaged(rows, size, resetKey);
  return (
    <>
      {children(pageRows)}
      {pager}
    </>
  );
}
