// Every table and column the app makes for itself, made once at start-up in a fixed order.
//
// Each part of the app makes its own tables the first time it is used (the ensure* functions). On a database
// that has grown with the app that is fine, but on a new, empty one (a first deploy) a page could read a
// column another page makes (Accounts reads vehicle.paid_for_at, made by the payroll columns; the CRM page
// reads vehicle.from_raw, made by the Rules columns), and two requests making the same table at the same
// moment collided. So the server runs all of them here, one after another, before anything else; each is
// safe to repeat and remembers it has run, so the later per-page calls cost nothing.
//
// A step that fails is tried once more after the rest (one may need another's table); what still fails is
// logged and the server carries on, as before.
import {
  ensureUserTable,
  ensureVehiclePayrollColumns,
  ensureVehicleSoldToColumn,
  ensureVehicleTitleColumns,
  ensureVehicleAuditColumns,
  ensureVehicleSheetColumns,
  ensureCsvImportSourceSystem,
  ensureDrivewayRegisterTable,
  ensureBankAccountTables,
  ensureCfasTables,
  ensureFleetCommandTables,
  ensureCrmFeedTables,
  ensureVehicleChangeTables,
  ensureAuctionFeedTables,
  ensureD2dDealTable,
} from "./schema";
import { ensureAccessTables } from "./access";
import { ensureActivityTables } from "./activityLog";
import { ensureAppSettingTables } from "./appSettings";
import { ensureBookConfigTables } from "./bookConfig";
import { ensureBookExtras } from "./bookExtras";
import { ensureBcEntryTable } from "./buyCenter";
import { ensureCarAdjustmentTable, ensureD2dCostTable } from "./d2dExtras";
import { ensureDealerTables } from "./dealerBook";
import { ensureDealerChaseNotes } from "./dealerStatements";
import { ensurePayrollRunTables } from "./payroll/schema";
import { ensurePayrollSheetTables, ensureRetailColumns } from "./payroll/sheetTables";
import { ensurePeopleTables } from "./people";
import { ensureAppLoginTable } from "./appLogins";
import { ensureRepColumns } from "./reps";
import { ensureVehicleRetailColumns } from "./retailLeg";
import { ensureLeadSourceTable } from "./rulesBook";
import { ensureAdjRuleTable } from "./adjustments";
import { ensureTitleFeedColumns, ensureDrivewayRegisterColumns } from "./titleBook";
import { ensureTestDataTables } from "./testData";
import { ensureQuickBooksTables } from "./quickbooks/schema";
import { ensureD2dBookColumns } from "./d2dBook";
import { ensureBcRateTables } from "./bcRates";
import { ensureWsRateTables } from "./wholesaleRates";
import { ensureWsEntryTable } from "./wsEntry";
import { ensureCarResaleTable } from "./carResale";
import { ensureCostSetAsideTable } from "./fleetCommandCosts";
import { ensureCostPaymentTable } from "./costPayments";
import { ensureCommissionPaymentTable } from "./payroll/commissionPayments";
import { ensurePaymentReviewTables } from "./paymentReview";
import { ensureApReportTables } from "./apReport";
import { ensureCostCheckTable } from "./costsToCheck";
import { ensurePaymentSentTable } from "./fleetCommandPayments";
import { ensureImportReportTables } from "./importReport";
import { ensurePasswordResetTable } from "./passwordReset";
import { ensureProposalTables } from "./proposals";
import { ensureCrmAutoAddTables } from "./crmAutoAdd";
import { ensureFeedSettingTable } from "./feedPause";
import { ensureAttachmentTable } from "./testAttachments";
import { ensureStepTable } from "./testSteps";

const STEPS: [string, () => Promise<unknown>][] = [
  // people and access first: activity, access and many logs refer to app_user
  ["users", ensureUserTable],
  ["access", ensureAccessTables],
  ["activity", ensureActivityTables],
  ["app settings", ensureAppSettingTables],
  // the book's own columns on vehicle
  ["vehicle payroll columns", ensureVehiclePayrollColumns],
  ["vehicle sold-to column", ensureVehicleSoldToColumn],
  ["vehicle title columns", ensureVehicleTitleColumns],
  ["vehicle audit columns", ensureVehicleAuditColumns],
  ["vehicle retail columns", ensureVehicleRetailColumns],
  ["payroll retail columns", ensureRetailColumns],
  ["title feed columns", ensureTitleFeedColumns],
  ["vehicle sheet columns", ensureVehicleSheetColumns],
  ["rep columns", ensureRepColumns],
  ["csv import source", ensureCsvImportSourceSystem],
  ["vehicle changes", ensureVehicleChangeTables],
  // registers and money
  ["driveway register", ensureDrivewayRegisterTable],
  ["driveway register columns", ensureDrivewayRegisterColumns],
  ["bank accounts", ensureBankAccountTables],
  ["CFAS", ensureCfasTables],
  ["D2D deals", ensureD2dDealTable],
  ["D2D book columns", ensureD2dBookColumns],
  ["D2D cost lines", ensureD2dCostTable],
  ["car adjustments", ensureCarAdjustmentTable],
  ["adjustment rules", ensureAdjRuleTable],
  ["lead source", ensureLeadSourceTable],
  ["book setup", ensureBookConfigTables],
  ["book extras", ensureBookExtras],
  ["Buy Center entries", ensureBcEntryTable],
  ["dealers", ensureDealerTables],
  ["dealer chase notes", ensureDealerChaseNotes],
  ["people", ensurePeopleTables],
  ["app logins", () => ensureAppLoginTable()],
  ["Buy Center rates", ensureBcRateTables],
  ["wholesale rates", ensureWsRateTables],
  ["wholesale lines typed in", ensureWsEntryTable],
  ["import reports", ensureImportReportTables],
  ["proposed changes", ensureProposalTables],
  ["forgot password links", ensurePasswordResetTable],
  ["payroll runs", ensurePayrollRunTables],
  ["QuickBooks", ensureQuickBooksTables],
  ["payroll sheets", ensurePayrollSheetTables],
  // the feeds
  ["feed pause switches", ensureFeedSettingTable],
  ["Fleet Command feed", ensureFleetCommandTables],
  ["CRM feed", ensureCrmFeedTables],
  ["cars the CRM adds", ensureCrmAutoAddTables],
  ["Auction feed", ensureAuctionFeedTables],
  ["cars sold again", ensureCarResaleTable],
  ["Fleet Command cost lines set aside", ensureCostSetAsideTable],
  ["payments typed on recon and transport lines", ensureCostPaymentTable],
  ["payments typed on commission lines", ensureCommissionPaymentTable],
  ["payment review", ensurePaymentReviewTables],
  ["costs to check", ensureCostCheckTable],
  ["Accounts Payable Report", ensureApReportTables],
  ["payments sent to Fleet Command", ensurePaymentSentTable],
  // the Testing tab's tables (no test data is made; that stays switched off on a deployed server)
  ["testing", ensureTestDataTables],
  ["testing screenshots", ensureAttachmentTable],
  ["testing step ticks", ensureStepTable],
];

export async function ensureAllSchema(): Promise<void> {
  const failed: [string, () => Promise<unknown>][] = [];
  for (const step of STEPS) {
    try {
      await step[1]();
    } catch {
      failed.push(step);
    }
  }
  for (const [name, run] of failed) {
    try {
      await run();
    } catch (e) {
      console.error(`[schema] ${name} failed`, e);
    }
  }
}
