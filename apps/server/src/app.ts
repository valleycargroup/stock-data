import express from "express";
import cors from "cors";
import healthRouter from "./routes/health.route";
import authRouter from "./routes/auth.route";
import devLoginRouter, { isDevLoginEnabled } from "./routes/dev-login.route";
import { requireAuth, requirePermission } from "./middleware/requireAuth";
import vehicleRouter from "./routes/vehicle.route";
import dashboardRouter from "./routes/dashboard.route";
import repsRouter from "./routes/reps.route";
import buyCenterRouter from "./routes/buy-center.route";
import payrollRouter from "./routes/payroll.route";
import paymentReviewRouter from "./routes/payment-review.route";
import reconRouter from "./routes/recon.route";
import transportRouter from "./routes/transport.route";
import paidForRouter from "./routes/paid-for.route";
import dealersRouter from "./routes/dealers.route";
import d2dRouter from "./routes/d2d.route";
import titlesRouter from "./routes/titles.route";
import drivewayRouter from "./routes/driveway.route";
import accountsRouter from "./routes/accounts.route";
import rulesRouter from "./routes/rules.route";
import vehicleImportRouter from "./routes/vehicle-import.route";
import importReportsRouter from "./routes/import-reports.route";
import fleetCommandRouter from "./routes/fleet-command.route";
import crmFeedRouter from "./routes/crm-feed.route";
import auctionFeedRouter from "./routes/auction-feed.route";
import feedPingRouter from "./routes/feed-ping.route";
import connectionsRouter from "./routes/connections.route";
import settingsRouter from "./routes/settings.route";
import { getSetting } from "./lib/appSettings";
import { clientBookConfig } from "./lib/bookConfig";
import testingRouter from "./routes/testing.route";
import accessRouter from "./routes/access.route";
import usersRouter from "./routes/users.route";
import activityRouter from "./routes/activity.route";
import mcpIntegrationRouter from "./routes/mcp-integration.route";
import proposalsRouter from "./routes/proposals.route";
import quickBooksRouter, { quickBooksCallbackRouter } from "./routes/quickbooks.route";
import apReportRouter from "./routes/ap-report.route";
import mySettingsRouter from "./routes/my-settings.route";
import exportsRouter from "./routes/exports.route";
import peopleRouter from "./routes/people.route";
import { changeLogMiddleware } from "./lib/activityLog";
import { nameDirectoryMiddleware } from "./lib/nameDirectory";
// dashboard-d2d package (2026-12-04)
import adjustmentsRouter from "./routes/adjustments.route";

const app = express();

app.use(cors());
app.use(express.json());
// Activity > Change log: every write a signed-in person makes is logged after it succeeds (lib/activityLog.ts)
app.use(changeLogMiddleware);
// People directory: who each typed name is (lib/nameDirectory.ts), fresh within 15 s, before anything counts by name
app.use("/api", nameDirectoryMiddleware);

app.use("/api/health", healthRouter);
// The apps' "something changed, pull me" pings (VB-811, lib/feedPings.ts): no session, each app
// has its own key. Ahead of the session-gated routes on purpose.
app.use("/api/feeds", feedPingRouter);
// The Vehicle Buyers MCP: look a car up and propose changes, its own key, no session (lib/proposals.ts)
app.use("/api/integrations/mcp", mcpIntegrationRouter);
// Passwordless sign-in for local development only - see the gate in
// routes/dev-login.route.ts. Mounted ahead of authRouter so /api/auth/dev/*
// resolves here; on any deployed server this block never runs.
if (isDevLoginEnabled()) {
  console.warn("[dev-login] ENABLED - anyone who can reach this server can sign in as any user. Local development only.");
  app.use("/api/auth/dev", devLoginRouter);
}
app.use("/api/auth", authRouter);
// QuickBooks sends the browser back here after Connect (no session; a one-time state ties it to the person who started it)
app.use("/api/quickbooks", quickBooksCallbackRouter);

// Everything below requires a valid session and one permission per feature area (Settings > Access,
// lib/permissions.ts). The six built-in groups start with exactly the access the old fixed roles had (the
// 8 Sept handoff Enforcement table, VB-829 / VB-830): each non-admin group sees one area. Tech Support always
// has every permission. Row scoping stays in code: someone with "Only their own cars" (vehicles.own_only) or
// "Only their own payroll row" (payroll.own_row_only) is narrowed inside vehicles / reps / payroll.
app.use("/api/vehicles/import", requireAuth, requirePermission("vehicles.upload_stock_data"), vehicleImportRouter);
app.use("/api/import-reports", requireAuth, importReportsRouter);
app.use("/api/vehicles", requireAuth, requirePermission("vehicles.view"), vehicleRouter);
app.use("/api/dashboard", requireAuth, requirePermission("dashboard.view"), dashboardRouter);
app.use("/api/reps", requireAuth, requirePermission("reps.view"), repsRouter);
app.use("/api/buy-center", requireAuth, requirePermission("buy_center.view"), buyCenterRouter);
// Payroll is gated inside (payroll.view for the totals, payroll.run for pay runs, settings.access for the old
// payroll access list), because the pay run is its own permission (Darren, 8 Sept)
app.use("/api/payroll", requireAuth, payrollRouter);
app.use("/api/recon", requireAuth, requirePermission("recon.view"), reconRouter);
app.use("/api/transport", requireAuth, requirePermission("transport.view"), transportRouter);
// Seller Payments: cars bought with no "date we paid for the car" (Accounts Payable)
app.use("/api/payment-review", requireAuth, requirePermission("payment_review.review"), paymentReviewRouter);
// Accounts Payable Report: what there is to pay, and what is new or changed since each person last looked
app.use("/api/ap-report", requireAuth, requirePermission("ap_report.view"), apReportRouter);
app.use("/api/paid-for", requireAuth, requirePermission("paid_for.view"), paidForRouter);
app.use("/api/dealers", requireAuth, requirePermission("dealers.view"), dealersRouter);
app.use("/api/d2d", requireAuth, requirePermission("d2d.view"), d2dRouter);
app.use("/api/titles", requireAuth, requirePermission("titles.view"), titlesRouter);
// the Driveway register is part of the Titles tab
app.use("/api/driveway", requireAuth, requirePermission("titles.view"), drivewayRouter);
app.use("/api/accounts", requireAuth, requirePermission("accounts.view"), accountsRouter);
app.use("/api/rules", requireAuth, requirePermission("rules.view"), rulesRouter);
// The first live feed (VB-811): what Fleet Command says about each car, beside the book.
app.use("/api/fleet-command", requireAuth, requirePermission("fleet_command.view"), fleetCommandRouter);
// The second (VB-811): the cars the CRM bought, beside the book.
app.use("/api/crm-feed", requireAuth, requirePermission("crm_feed.view"), crmFeedRouter);
// The third (VB-811): the Auction's sales, written into the book.
app.use("/api/auction-feed", requireAuth, requirePermission("auction_feed.view"), auctionFeedRouter);
// how each app's feed is doing, for the Connections strip on every page (any signed-in user; health only)
app.use("/api/connections", requireAuth, connectionsRouter);
// Settings > Access: its own permission, mounted ahead of Settings so it does not also need Open Settings
app.use("/api/settings/access", requireAuth, requirePermission("settings.access"), accessRouter);
// Settings > Users: adding a person means giving them a group, so it is the same permission as Access
app.use("/api/settings/users", requireAuth, requirePermission("settings.access"), usersRouter);
// Settings (Tech Support by default)
app.use("/api/settings", requireAuth, requirePermission("settings.view"), settingsRouter);
// whether the label explanations are on for everyone (any signed-in user may ask)
app.get("/api/help-tips", requireAuth, async (_req, res) => {
  res.json({ success: true, data: { everyone: !!(await getSetting("helpTipsEveryone")) } });
});
// the book setup (channels, markets, pack) every page needs for its labels, colours and the pack check;
// any signed-in user may read it, only Settings changes it (Settings > Book setup)
app.get("/api/book-config", requireAuth, async (_req, res) => {
  try {
    res.json({ success: true, data: await clientBookConfig() });
  } catch (error) {
    console.error("Failed to load the book setup", error);
    res.status(500).json({ success: false, message: "Failed to load the book setup" });
  }
});
// The Testing tab: test plan results and test data (Tech Support by default; creating test data also needs
// TEST_DATA_ENABLED=true and a non-production server)
app.use("/api/testing", requireAuth, requirePermission("testing.view"), testingRouter);
// People: the directory of everyone who buys, sells, books or is paid (lib/people.ts)
app.use("/api/people", requireAuth, requirePermission("people.view"), peopleRouter);
// Activity: who is on now, sign-ins, each person's use, and the change log (read-only)
app.use("/api/activity", requireAuth, requirePermission("activity.view"), activityRouter);
// Proposed changes from outside Stock Data, approved or rejected here (lib/proposals.ts)
app.use("/api/proposals", requireAuth, requirePermission("proposals.review"), proposalsRouter);
// QuickBooks (read-only): payment dates for the book (lib/quickbooks/payments.ts); each route names its permission
app.use("/api/quickbooks", requireAuth, quickBooksRouter);
// a person's own page settings (any signed-in user, only their own)
app.use("/api/my-settings", requireAuth, mySettingsRouter);
// Exports: each of Darren's sheets in the shape its upload reads; each sheet has its own "Export …" permission
app.use("/api/exports", requireAuth, exportsRouter);
// dashboard-d2d package (2026-12-04): standing adjustments, the goodwill register and the D2D deals' own transport
// and PDI; each route names its own permission
app.use("/api/adjustments", requireAuth, adjustmentsRouter);

// TODO: /api/cost-lines, /api/commissions, /api/payments, /api/events (the
// CRM-in / Fleet-Command-out webhook endpoints, gated by their own
// inter-service API keys per .env.example) - none built yet, scaffold only.

app.use((_req, res) => {
  res.status(404).json({ error: "Not Found", message: `Route ${_req.originalUrl} not found.` });
});

export default app;
