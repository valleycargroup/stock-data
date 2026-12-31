import { getSetting } from "../appSettings";

// The payroll decisions Darren has not made yet (Michael, 2026-12-04: "do what's logical and most practical now,
// we ask Darren later and tell him how we handled it; code it so it can be undone"). Each is a setting on
// Settings > Book Rules (Payroll) (lib/appSettings.ts), read when a run is built, so a change applies from the next page load
// and nothing has to be released. Every change is in Settings > Change log and Activity > Change log.

export interface PayDayRule {
  weekend: "after" | "before"; // a Saturday / Sunday payday: the Monday after, or the Friday before
  holidays: boolean; // move a payday off a US bank holiday the same way
}

// what the calendar did before these settings existed
export const DEFAULT_PAYDAY_RULE: PayDayRule = { weekend: "after", holidays: false };

export interface PayrollRules {
  payday: PayDayRule;
  negativeBuyerCounts: boolean; // a losing car's negative buyer commission comes off pay
  retailLane: boolean; // a car with RETAIL GROSS pays in the Retail lane
  retailSalePaidFunded: boolean; // no funded date typed: the SALE PAID DATE counts as funded
  bcSellerWaits: boolean; // a Buy Center car's seller commission waits for delivered + dealer paid
}

export async function payrollRules(): Promise<PayrollRules> {
  const [weekend, holidays, negative, retailLane, salePaid, bcSellerWaits] = await Promise.all([
    getSetting("payWeekendRule"),
    getSetting("payHolidaysMove"),
    getSetting("payNegativeBuyerComm"),
    getSetting("payRetailLane"),
    getSetting("payRetailSalePaidFunded"),
    getSetting("payBcSellerWaits"),
  ]);
  return {
    payday: { weekend: Number(weekend) === 1 ? "before" : "after", holidays: !!holidays },
    negativeBuyerCounts: !!negative,
    retailLane: !!retailLane,
    retailSalePaidFunded: !!salePaid,
    bcSellerWaits: !!bcSellerWaits,
  };
}

/** the calendar rule in plain words, for the Pay run card */
export function paydayRuleText(rule: PayDayRule): string {
  const way = rule.weekend === "after" ? "the Monday after" : "the Friday before";
  return rule.holidays
    ? `A payday on a Saturday, Sunday or US bank holiday is paid on the working day ${rule.weekend === "after" ? "after" : "before"} (a Saturday or Sunday: ${way}).`
    : `A payday on a Saturday or Sunday is paid ${way}. Bank holidays are not moved.`;
}
