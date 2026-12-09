import { Router } from "express";
import { z } from "zod";
import { SETTINGS, getSetting, setSetting, type SettingName } from "../lib/appSettings";
import { diffFields, noteChange } from "../lib/activityLog";

// dashboard-d2d package (2026-12-04): Settings > Connections > "How the book decides". Each is a choice made for
// something Darren has not settled yet, coded so it can be undone with one switch: the default is the behaviour
// chosen, and every change is in the Change log (app_setting_change) and Activity. Mounted under /api/settings
// (settings.view, Tech Support by default).
const router = Router();

interface Decision {
  name: SettingName;
  label: string;
  explain: string; // plain words: what On does, what Off does
}
export const DECISIONS: Decision[] = [
  {
    name: "d2dAuctionCostsAgainstGross",
    label: "Count the D2D deals' own transport and PDI",
    explain:
      "The four sheets AUCTION_IN_TRANS, AUCTION_OUT_TRANS, AUCTION_KICK_TRANS and AUCTION_PDI are read as the D2D deals' own transport and PDI bills, matched to the deal by VIN or stock #. " +
      "On: an inbound or outbound transport line stands in for the deal's IN TRANS or OUT TRANS only where the AUCTION sheet left it blank (so the same bill is never counted twice), and PDI and kicked-transport lines come off the deal's gross. " +
      "Off: the lines are only listed on the deal and counted nowhere.",
  },
  {
    name: "d2dFillBlanks",
    label: "Work out a D2D deal's blank transport margin and commission",
    explain:
      "On: where the AUCTION sheet leaves TRANS PROFIT blank, it is worked out as CHARGED TRANS less IN TRANS less OUT TRANS (the sheet's own formula), and where one side's commission is recorded and the other side's is blank, the blank side is 10% of its own fee if that side has a rep. " +
      "A value typed in the sheet or on the deal is never replaced, and every worked-out value is marked \"worked out\" on the deal page. Gross and net are always worked out from their parts. " +
      "Off: a blank margin counts as $0 and a blank commission on one side as $0 (Darren's spreadsheet). When neither commission is recorded, both are 10% of their fee either way.",
  },
  {
    name: "d2dUnwindBothHalves",
    label: "Take both halves of a D2D unwind out of the figures",
    explain:
      "An unwind is a D2D deal that came back through arbitration: a second row ending in BB with the dealers swapped. " +
      "Off (Darren's rule): only the BB row is left out of the D2D figures; the original deal still counts. " +
      "On: the original deal it reverses is left out too (it moves to the Unwinds card on Dealer to Dealer), so an unwound deal counts nowhere. Either way both rows stay in the book.",
  },
];

router.get("/", async (_req, res) => {
  try {
    const list = await Promise.all(
      DECISIONS.map(async (d) => ({ name: d.name, key: SETTINGS[d.name].key, label: d.label, explain: d.explain, value: await getSetting(d.name), default: SETTINGS[d.name].default })),
    );
    return res.json({ success: true, data: list });
  } catch (error) {
    console.error("Failed to load the decision settings", error);
    return res.status(500).json({ success: false, message: "Failed to load the settings" });
  }
});

const body = z.object({ setting: z.string(), enabled: z.boolean() });
router.put("/", async (req, res) => {
  const parsed = body.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.message });
  const d = DECISIONS.find((x) => x.name === parsed.data.setting);
  if (!d) return res.status(400).json({ success: false, message: "Unknown setting" });
  try {
    const before = { enabled: await getSetting(d.name) };
    await setSetting(d.name, parsed.data.enabled, req.user?.email ?? "tech_support");
    noteChange(req, { recordType: "setting", recordId: d.name, recordLabel: d.label, changes: diffFields(before, { enabled: parsed.data.enabled }) });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to save a decision setting", error);
    return res.status(500).json({ success: false, message: "Failed to save the setting" });
  }
});

export default router;
