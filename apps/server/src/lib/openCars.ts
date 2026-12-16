import { getSetting } from "./appSettings";

// titles-dealers-reps package (2026-12-04): what "open" and "delivered" mean, in one place.
//
// Open car: Darren's book gives three answers (17 Sept, "How many cars are open"); his pipeline uses the first.
// Settings > Book Rules "Which cars count as open" picks one, read at call time:
//   1 = not sold-and-delivered AND the dealer hasn't paid (default, Darren's pipeline)
//   2 = not sold-and-delivered
//   3 = the dealer hasn't paid
// Delivered here means a delivered date OR the DELIVERED sheet's "delivered, no date" (Darren's v.delivered).

export type OpenCarDefinition = 1 | 2 | 3;

export async function openCarDefinition(): Promise<OpenCarDefinition> {
  const n = Number(await getSetting("openCarDefinition"));
  return n === 2 || n === 3 ? n : 1;
}

/** The open test for one car under the chosen definition. */
export function isOpenCar(which: OpenCarDefinition, c: { sold: boolean; delivered: boolean; dealerPaid: boolean }): boolean {
  const notSoldDelivered = !(c.sold && c.delivered);
  return which === 2 ? notSoldDelivered : which === 3 ? !c.dealerPaid : notSoldDelivered && !c.dealerPaid;
}

/** Settings > Book Rules "A rep's own at cost includes pack" (off = without pack, Darren's 7 Sept rule). */
export async function repAtCostWithPack(): Promise<boolean> {
  return !!(await getSetting("repAtCostWithPack"));
}

/** The pay-run / commission "delivered" gate: a date, or a dateless delivery when Settings > Book Rules allows it. */
export async function datelessDeliveryPays(): Promise<boolean> {
  return !!(await getSetting("datelessDeliveryPays"));
}
