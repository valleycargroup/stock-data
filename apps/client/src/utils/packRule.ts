import { bookConfigNow, expectedPack as expectedPackFrom } from "@/lib/bookConfig";

// Pack rule per Darren's 17 September 2026 handoff (supersedes the earlier
// VB-799 note, which had this wrong): $250 Phoenix wholesale, $350 everywhere
// else, never on D2D. Since 2026-11-10 the amounts are in Settings > Book setup > Pack
// (lib/bookConfig.tsx), set up exactly as that rule.
export function expectedPack(location: string | null, channel: string | null): number {
  return expectedPackFrom(bookConfigNow(), location, channel);
}

export function packMismatch(vehicle: {
  location: string | null;
  channel: string | null;
  pack_amount: number | string | null;
  pack_override: boolean;
}): boolean {
  if (vehicle.pack_override) return false;
  const amount = vehicle.pack_amount === null || vehicle.pack_amount === undefined ? 0 : Number(vehicle.pack_amount);
  return amount !== expectedPack(vehicle.location, vehicle.channel);
}
