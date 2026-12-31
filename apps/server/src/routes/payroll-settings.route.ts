import { Router } from "express";
import { paydayRuleText, payrollRules } from "../lib/payroll/settings";
import { upcomingPaydays } from "../lib/payroll/calendar";
import { bankHolidays } from "../lib/payroll/holidays";
import { businessToday } from "../lib/businessDay";

// The next paydays with today's payroll settings, shown under Payroll on Settings > Book Rules (mounted under
// /api/settings: Tech Support). The payroll settings themselves are changed with the other decisions
// (lib/decisions.ts, PUT /api/settings { setting: "decision" }) since 2026-12-09.

const router = Router();

router.get("/", async (_req, res) => {
  try {
    const rules = await payrollRules();
    const today = businessToday();
    const year = Number(today.slice(0, 4));
    const holidays = [...bankHolidays(year), ...bankHolidays(year + 1)].filter(([d]) => d >= today).slice(0, 8).map(([date, name]) => ({ date, name }));
    return res.json({
      success: true,
      data: {
        rule_text: paydayRuleText(rules.payday),
        upcoming: { wholesale: upcomingPaydays("wholesale", today, 6, rules.payday), bc: upcomingPaydays("bc", today, 6, rules.payday) },
        holidays,
      },
    });
  } catch (error) {
    console.error("Failed to load the next paydays", error);
    return res.status(500).json({ success: false, message: "Failed to load the next paydays" });
  }
});

export default router;
