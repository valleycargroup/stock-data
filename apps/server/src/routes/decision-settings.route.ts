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
