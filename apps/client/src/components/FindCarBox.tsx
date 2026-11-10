import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";

// The "Find a car" box on every list of cars or deals that opens from a tile or a count (the same box as the
// Dashboard's CarsBehindDialog). `useFind` holds what is typed and a copy that settles 300 ms after the last
// key, and empties both when `reset` changes (a new list opened).
export function useFind(reset?: unknown) {
  const [q, setQ] = useState("");
  const [find, setFind] = useState("");
  useEffect(() => {
    setQ("");
    setFind("");
  }, [reset]);
  useEffect(() => {
    const t = setTimeout(() => setFind(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  return { q, setQ, find };
}

// true when any of the fields contains what was typed (any case); an empty box matches everything
export function matchesFind(find: string, ...fields: (string | null | undefined)[]): boolean {
  const f = find.trim().toUpperCase();
  if (!f) return true;
  return fields.some((v) => !!v && v.toUpperCase().includes(f));
}

// "105 cars", or with the box filled "1 car matches "043730"" / "39 cars match "FORD""
export const carsCount = (n: number, find: string) =>
  `${n.toLocaleString()} ${n === 1 ? "car" : "cars"}${find ? ` ${n === 1 ? "matches" : "match"} "${find}"` : ""}`;

const FindCarBox =({ id, value, onChange, placeholder = "Find a car: VIN, stock # or dealer", className = "w-80" }: { id: string; value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) => (
  <Input id={id} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} className={className} />
);

export default FindCarBox;
