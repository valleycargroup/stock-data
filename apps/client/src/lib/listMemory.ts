import { useEffect, useState } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { NAV_ITEMS } from "@/lib/nav";

// Going back from a car to the list it was opened from, as the list was left: its search, filters, sorting and page.
// Kept only while this browser tab is open, and only put back by a Back button (the page's or the browser's): opening
// the list from the menu starts fresh.

const CAR_PAGE = /^\/vehicles\/./; // a car, its Edit page, Add Vehicle
let last: { to: string; label: string } = { to: "/vehicles", label: "Vehicles" };

// in the app's frame: remembers the last page that is not a car's
export function useRememberList(): void {
  const { pathname, search } = useLocation();
  useEffect(() => {
    if (CAR_PAGE.test(pathname)) return;
    const tab = NAV_ITEMS.find((n) => pathname === n.to || pathname.startsWith(`${n.to}/`));
    if (tab) last = { to: pathname + search, label: tab.label };
  }, [pathname, search]);
}
export const lastList = () => last;

const kept = new Map<string, unknown>();
// useState that comes back after Back
export function useKept<T>(key: string, start: T) {
  const back = useNavigationType() === "POP" || !!(useLocation().state as { back?: boolean } | null)?.back;
  const [value, setValue] = useState<T>(() => (back && kept.has(key) ? (kept.get(key) as T) : start));
  useEffect(() => void kept.set(key, value), [key, value]);
  return [value, setValue] as const;
}
