// Pack rule per Darren's 17 September 2026 handoff (supersedes the earlier
// VB-799 note, which had this wrong): $250 Phoenix wholesale, $350 everywhere
// else, never on D2D.
export function expectedPack(location: string | null, channel: string | null): number {
  if (channel === "D2D") return 0;
  const loc = (location ?? "").toUpperCase();
  const isPhoenix = loc.includes("PHOENIX");
  if (channel === "Wholesale" && isPhoenix) return 250;
  return 350;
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
