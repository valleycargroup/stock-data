import { Router } from "express";
import { z } from "zod";
import { getSetting, setSetting, SETTINGS, type SettingName } from "../lib/appSettings";
import { diffFields, noteChange } from "../lib/activityLog";
import { paydayRuleText, payrollRules } from "../lib/payroll/settings";
import { upcomingPaydays } from "../lib/payroll/calendar";
import { bankHolidays } from "../lib/payroll/holidays";
import { businessToday } from "../lib/businessDay";

// payroll package (2026-12-04): Settings > Payroll (mounted under /api/settings, so Settings' own gate applies:
// Tech Support). The decisions Darren has not made yet, each answered the practical way for now and switchable
// here; read every time a run is built (lib/payroll/settings.ts). Every change is in app_setting_change and in
// Activity > Change log.

const router = Router();

const PAYROLL_SETTINGS: { name: SettingName; label: string; help: string }[] = [
  { name: "payWeekendRule", label: "A payday on a Saturday or Sunday is paid", help: "0 = the Monday after (how it has been), 1 = the Friday before." },
  { name: "payHolidaysMove", label: "Move paydays off US bank holidays", help: "Off: a payday on a bank holiday stays on it. On: it moves the same way as a weekend payday (the Federal Reserve's holidays)." },
  { name: "payNegativeBuyerComm", label: "Take a negative buyer commission off pay", help: "On (how it has been): a car that lost money takes the buyer's negative commission off their pay. Off: it shows as $0 on the run, listed apart, and stays unpaid until this is turned back on." },
  { name: "payRetailLane", label: "Cars with a retail gross pay in the Retail lane", help: "On: a car with RETAIL GROSS pays its buyer and seller commission on the Retail run, once funded. Off: those cars pay on the Wholesale run, as before." },
  { name: "payRetailSalePaidFunded", label: "Sale paid date counts as funded", help: "On: a retail car with no funded date typed counts as funded on its SALE PAID DATE. Off: only a funded date typed on the car counts." },
];

router.get("/", async (_req, res) => {
  try {
    const values = await Promise.all(PAYROLL_SETTINGS.map(async (s) => ({ ...s, key: SETTINGS[s.name].key, default: SETTINGS[s.name].default, value: await getSetting(s.name) })));
    const rules = await payrollRules();
    const today = businessToday();
    const year = Number(today.slice(0, 4));
    const holidays = [...bankHolidays(year), ...bankHolidays(year + 1)].filter(([d]) => d >= today).slice(0, 8).map(([date, name]) => ({ date, name }));
    return res.json({
      success: true,
      data: {
        settings: values,
        rule_text: paydayRuleText(rules.payday),
        upcoming: { wholesale: upcomingPaydays("wholesale", today, 6, rules.payday), bc: upcomingPaydays("bc", today, 6, rules.payday) },
        holidays,
      },
    });
  } catch (error) {
    console.error("Failed to load payroll settings", error);
    return res.status(500).json({ success: false, message: "Failed to load payroll settings" });
  }
});

const body = z.object({
  name: z.enum(PAYROLL_SETTINGS.map((s) => s.name) as [SettingName, ...SettingName[]]),
  value: z.union([z.boolean(), z.number().int().min(0).max(1)]),
});

router.put("/", async (req, res) => {
  const parsed = body.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "That setting or value is not valid" });
  const { name, value } = parsed.data;
  if (typeof value !== typeof SETTINGS[name].default) return res.status(400).json({ success: false, message: "That value does not fit this setting" });
  try {
    const before = await getSetting(name);
    await setSetting(name, value, req.user?.email ?? "full_admin");
    const label = PAYROLL_SETTINGS.find((s) => s.name === name)!.label;
    noteChange(req, { recordType: "setting", recordId: name, recordLabel: `Payroll: ${label}`, changes: diffFields({ value: before }, { value }) });
    return res.json({ success: true });
  } catch (error) {
    console.error("Failed to save payroll setting", error);
    return res.status(500).json({ success: false, message: "Failed to save the setting" });
  }
});

export default router;
