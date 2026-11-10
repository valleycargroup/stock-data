import FindCarBox, { matchesFind, useFind } from "@/components/FindCarBox";

// The filter box on a feed page's difference table. The server sends up to its first 200 rows of each list
// (with the full count in `total`); the box searches every text in the rows it sent (VIN, stock #, the car, both
// sides' values) and the table shows the first SHOW (25, or 50 on the "not in the book" lists) that match.
export function useFeedRows<T extends object>(rows: T[], total: number, id: string, SHOW = 25) {
  const { q, setQ, find } = useFind();
  const matched = find ? rows.filter((r) => matchesFind(find, ...Object.values(r).map((v) => (typeof v === "string" ? v : null)))) : rows;
  const shown = matched.slice(0, SHOW);
  const sentNote = total > rows.length ? ` The box searches the first ${rows.length} of the ${total}.` : "";
  const note = find
    ? `${matched.length} of the ${rows.length} rows ${matched.length === 1 ? "matches" : "match"} "${find}"${matched.length > SHOW ? `, first ${SHOW} shown` : ""}.${sentNote}`
    : total > SHOW
      ? `Showing the first ${SHOW} of ${total}.${sentNote}`
      : null;
  const box = rows.length > 0 ? <FindCarBox id={id} value={q} onChange={setQ} placeholder="Filter: VIN, stock # or car" className="mb-3 w-80" /> : null;
  return { box, shown, note };
}
