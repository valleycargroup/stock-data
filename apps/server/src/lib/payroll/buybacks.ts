import db from "../db";
import { foldName } from "../nameFold";
import { baseVin, buybackNumber } from "../vin";
import { laneOf, NOT_A_PERSON, type BookLine } from "./bookLines";
import type { Lane, Sweep } from "./schema";
import { BUILT_IN_THROUGH, collectedBy, collectedRules, ruleText } from "./chgCollected";

// Michelle Link, 16 Sept 2026 (his CHG_COLLECTED file, a blanket rule): "All the buybacks have
// been deducted from the sellers. Jen has the spreadsheet." A buyback that came back on or before
// this date was already taken off the seller and is never suggested again. Since 4 Dec 2026 the
// CHG_COLLECTED file has its own upload (lib/payroll/chgCollected.ts); until one is uploaded this
// one rule stands.
export const BUYBACKS_COLLECTED_THROUGH = BUILT_IN_THROUGH;

export interface BuybackSuggestion {
  bb_vehicle_id: string;
  bb_vin: string;
  bb_stock: string | null;
  orig_vehicle_id: string;
  orig_stock: string | null;
  staff_id: string;
  amount: number; // negative
  seller_paid_on: string;
  back_from: string | null;
  bought_back: string | null;
  resold_to: string | null;
  resold_on: string | null;
  reason: string;
  status: "suggested" | "applied" | "waived" | "collected";
  waive_id: string | null;
  waive_reason: string | null;
  adjustment_id: string | null;
  collected_note: string | null; // the CHG_COLLECTED row (or Michelle's blanket) that says it was already taken
}

// The $100 buyback chargebacks (his engine, Darren 9 Sept): a seller PAID his flat on a car we then
// bought back owes it back on his next cheque. Three guards: paid, not merely earned; not an
// Overstock pull; the seller's flat only. A kick is never a buyback ("there's not a $100
// chargeback if we just kick the car", 16 Sept). Pending VB-859 (buybacks will come from Fleet
// Command), so these are SUGGESTIONS: nothing comes off a sheet until someone applies one.
export async function buildBuybacks(lines: BookLine[], lane: Lane, sweep: Sweep, window: { start: string; end: string }): Promise<BuybackSuggestion[]> {
  const vehicles: { id: string; vin: string; stock_number: string | null; sold_to: string | null; sale_date: string | null; purchase_date: string | null; paid_for_at: string | null }[] = await db("vehicle").select(
    "id",
    "vin",
    "stock_number",
    "sold_to",
    db.raw("to_char(sale_date, 'YYYY-MM-DD') as sale_date"),
    db.raw("to_char(purchase_date, 'YYYY-MM-DD') as purchase_date"),
    db.raw("to_char(paid_for_at, 'YYYY-MM-DD') as paid_for_at"),
  );
  const byBase = new Map<string, typeof vehicles>();
  for (const v of vehicles) {
    const b = baseVin(v.vin);
    if (b) byBase.set(b, [...(byBase.get(b) ?? []), v]);
  }
  // the sale a buyback undid: the row just before it (for a BB2 that is the BB row, not the first sale)
  const soldBefore = (v: (typeof vehicles)[number]) =>
    (byBase.get(baseVin(v.vin)) ?? [])
      .filter((o) => buybackNumber(o.vin) < buybackNumber(v.vin))
      .sort((a, b) => buybackNumber(b.vin) - buybackNumber(a.vin))[0];
  const sellerLines = new Map<string, BookLine[]>();
  for (const l of lines) {
    if (l.commission_type !== "wholesale_seller") continue;
    const list = sellerLines.get(l.vehicle_id);
    if (list) list.push(l);
    else sellerLines.set(l.vehicle_id, [l]);
  }
  // names kept on waives / chargebacks are who they are now in People (lib/nameDirectory.ts)
  const waives = ((await db("pay_buyback_waive").whereNull("removed_at").select("id", "bb_vehicle_id", "staff_id", "reason")) as { id: string; bb_vehicle_id: string; staff_id: string; reason: string | null }[]).map((w) => ({ ...w, staff_id: foldName(w.staff_id) }));
  const applied = ((await db("pay_adjustment").where({ kind: "buyback" }).whereNull("removed_at").select("id", "bb_vehicle_id", "staff_id")) as { id: string; bb_vehicle_id: string; staff_id: string }[]).map((a) => ({ ...a, staff_id: foldName(a.staff_id) }));
  const rules = await collectedRules();

  const out: BuybackSuggestion[] = [];
  for (const v of vehicles) {
    if (!/BB[2-9]{0,1}$/i.test(v.stock_number ?? "")) continue;
    if ((v.sold_to ?? "").toUpperCase().includes("OVERSTOCK")) continue; // pulled for retail, not a buyback
    const orig = soldBefore(v);
    if (!orig || orig.id === v.id) continue;
    for (const s of sellerLines.get(orig.id) ?? []) {
      if (!s.staff || NOT_A_PERSON.has(s.staff) || !s.amount) continue;
      const paidOn = s.paid_at ?? s.paid_here;
      if (!paidOn) continue; // earned but never run: the gate stops it, nothing to claw back
      const origLane = laneOf(s);
      if (origLane !== lane) continue;
      const cameBack = v.purchase_date; // the BB row's enter date is when the car came back
      if (sweep === "period" && (!cameBack || cameBack < window.start || cameBack > window.end)) continue;
      const waive = waives.find((w: { bb_vehicle_id: string; staff_id: string }) => w.bb_vehicle_id === v.id && w.staff_id === s.staff);
      const adj = applied.find((a: { bb_vehicle_id: string; staff_id: string }) => a.bb_vehicle_id === v.id && a.staff_id === s.staff);
      const rule = collectedBy(rules, { bbVin: v.vin, bbStock: v.stock_number, origStock: orig.stock_number, staff: s.staff, cameBack });
      const collected = !!rule;
      out.push({
        bb_vehicle_id: v.id,
        bb_vin: v.vin,
        bb_stock: v.stock_number,
        orig_vehicle_id: orig.id,
        orig_stock: orig.stock_number,
        staff_id: s.staff,
        amount: -s.amount,
        seller_paid_on: paidOn,
        back_from: orig.sold_to,
        bought_back: v.paid_for_at ?? v.purchase_date,
        resold_to: v.sale_date ? v.sold_to : null,
        resold_on: v.sale_date,
        reason: `Buyback - seller flat paid ${paidOn} on ${orig.stock_number ?? orig.vin}`,
        status: adj ? "applied" : waive ? "waived" : collected ? "collected" : "suggested",
        waive_id: waive?.id ?? null,
        waive_reason: waive?.reason ?? null,
        adjustment_id: adj?.id ?? null,
        collected_note: rule ? ruleText(rule) : null,
      });
    }
  }
  return out.sort((a, b) => (b.bought_back ?? "").localeCompare(a.bought_back ?? ""));
}
