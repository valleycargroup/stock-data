// The "Find a car" box behind the lists that open from a tile or count: keep the cars where any of the
// fields contains what was typed (any case). Filtered before the list is cut to its first N, so a car past
// the cut is still found and the total is the number that matched.
export function findCars<T>(cars: T[], q: unknown, fields: (c: T) => (string | null | undefined)[]): T[] {
  const f = typeof q === "string" ? q.trim().toUpperCase() : "";
  if (!f) return cars;
  return cars.filter((c) => fields(c).some((v) => !!v && String(v).toUpperCase().includes(f)));
}
