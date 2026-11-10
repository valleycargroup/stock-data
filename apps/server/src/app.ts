import express from "express";
import cors from "cors";
import healthRouter from "./routes/health.route";
import authRouter from "./routes/auth.route";
import devLoginRouter, { isDevLoginEnabled } from "./routes/dev-login.route";
import { requireAuth, requireRole } from "./middleware/requireAuth";
import vehicleRouter from "./routes/vehicle.route";
import dashboardRouter from "./routes/dashboard.route";
import repsRouter from "./routes/reps.route";
import buyCenterRouter from "./routes/buy-center.route";
import payrollRouter from "./routes/payroll.route";
import reconRouter from "./routes/recon.route";
import transportRouter from "./routes/transport.route";
import dealersRouter from "./routes/dealers.route";
import d2dRouter from "./routes/d2d.route";
import titlesRouter from "./routes/titles.route";
import drivewayRouter from "./routes/driveway.route";
import accountsRouter from "./routes/accounts.route";
import rulesRouter from "./routes/rules.route";
import vehicleImportRouter from "./routes/vehicle-import.route";
import fleetCommandRouter from "./routes/fleet-command.route";
import crmFeedRouter from "./routes/crm-feed.route";
import auctionFeedRouter from "./routes/auction-feed.route";
import feedPingRouter from "./routes/feed-ping.route";
import connectionsRouter from "./routes/connections.route";
import settingsRouter from "./routes/settings.route";
import { getSetting } from "./lib/appSettings";
import { clientBookConfig } from "./lib/bookConfig";
import testingRouter from "./routes/testing.route";

const app = express();

app.use(cors());
app.use(express.json());

app.use("/api/health", healthRouter);
// The apps' "something changed, pull me" pings (VB-811, lib/feedPings.ts): no session, each app
// has its own key. Ahead of the session-gated routes on purpose.
app.use("/api/feeds", feedPingRouter);
// Passwordless sign-in for local development only - see the gate in
// routes/dev-login.route.ts. Mounted ahead of authRouter so /api/auth/dev/*
// resolves here; on any deployed server this block never runs.
if (isDevLoginEnabled()) {
  console.warn("[dev-login] ENABLED - anyone who can reach this server can sign in as any user. Local development only.");
  app.use("/api/auth/dev", devLoginRouter);
}
app.use("/api/auth", authRouter);

// Everything below requires a valid session, and now (VB-830, following
// VB-829's wholesale_rep pass) a role allow-list per feature area, straight
// off the 8 Sept handoff's own Enforcement table: each of the four
// non-full_admin roles "sees" one specific area and nothing else - "They
// cannot see what anyone else is doing, and cannot see the company as a
// whole" is wholesale_rep's line but the same one-area-only shape holds for
// admin_title (titles + the driveway chase list - "the queues that follow
// from" the titles report), transportation (transport only), and d2d_admin
// (d2d only). Recon/dealers/accounts/rules aren't named in ANY of the four
// roles' "Sees" column, so they stay full_admin-only for now.
//
// vehicles/reps/payroll additionally do their own in-route filtering for
// wholesale_rep (own vehicles, own leaderboard row, own commissions) on top
// of this mount-level gate - a wholesale_rep still needs partial access,
// unlike the other three roles who get none of these areas at all.
//
// Note: the handoff doc also says "Payroll additionally requires its own
// permission on top of full admin - the two are separate switches." That's
// not modeled here (no payroll_permission column/flag exists) - flagging as
// a real gap, not silently ignoring it, but not inventing a flag without a
// ticket for it either.
app.use("/api/vehicles/import", requireAuth, requireRole("full_admin"), vehicleImportRouter);
app.use("/api/vehicles", requireAuth, requireRole("full_admin", "wholesale_rep"), vehicleRouter);
app.use("/api/dashboard", requireAuth, requireRole("full_admin"), dashboardRouter);
app.use("/api/reps", requireAuth, requireRole("full_admin", "wholesale_rep"), repsRouter);
app.use("/api/buy-center", requireAuth, requireRole("full_admin"), buyCenterRouter);
app.use("/api/payroll", requireAuth, requireRole("full_admin", "wholesale_rep"), payrollRouter);
app.use("/api/recon", requireAuth, requireRole("full_admin"), reconRouter);
app.use("/api/transport", requireAuth, requireRole("full_admin", "transportation"), transportRouter);
app.use("/api/dealers", requireAuth, requireRole("full_admin"), dealersRouter);
app.use("/api/d2d", requireAuth, requireRole("full_admin", "d2d_admin"), d2dRouter);
app.use("/api/titles", requireAuth, requireRole("full_admin", "admin_title"), titlesRouter);
app.use("/api/driveway", requireAuth, requireRole("full_admin", "admin_title"), drivewayRouter);
app.use("/api/accounts", requireAuth, requireRole("full_admin"), accountsRouter);
app.use("/api/rules", requireAuth, requireRole("full_admin"), rulesRouter);
// The first live feed (VB-811): what Fleet Command says about each car, beside the book.
app.use("/api/fleet-command", requireAuth, requireRole("full_admin"), fleetCommandRouter);
// The second (VB-811): the cars the CRM bought, beside the book.
app.use("/api/crm-feed", requireAuth, requireRole("full_admin"), crmFeedRouter);
// The third (VB-811): the Auction's sales, written into the book.
app.use("/api/auction-feed", requireAuth, requireRole("full_admin"), auctionFeedRouter);
// how each app's feed is doing, for the Connections strip on every page (any signed-in user; health only)
app.use("/api/connections", requireAuth, connectionsRouter);
// Settings are Tech Support's alone (system settings are tech-support only)
app.use("/api/settings", requireAuth, requireRole("tech_support"), settingsRouter);
// whether the label explanations are on for everyone (any signed-in user may ask)
app.get("/api/help-tips", requireAuth, async (_req, res) => {
  res.json({ success: true, data: { everyone: !!(await getSetting("helpTipsEveryone")) } });
});
// the book setup (channels, markets, pack) every page needs for its labels, colours and the pack check;
// any signed-in user may read it, only Tech Support changes it (Settings > Book setup)
app.get("/api/book-config", requireAuth, async (_req, res) => {
  try {
    res.json({ success: true, data: await clientBookConfig() });
  } catch (error) {
    console.error("Failed to load the book setup", error);
    res.status(500).json({ success: false, message: "Failed to load the book setup" });
  }
});
// The Testing tab: test plan results and test data (Tech Support only - requireRole without full_admin
// lets nobody else in; creating test data also needs TEST_DATA_ENABLED=true and a non-production server)
app.use("/api/testing", requireAuth, requireRole("tech_support"), testingRouter);

// TODO: /api/cost-lines, /api/commissions, /api/payments, /api/events (the
// CRM-in / Fleet-Command-out webhook endpoints, gated by their own
// inter-service API keys per .env.example) - none built yet, scaffold only.

app.use((_req, res) => {
  res.status(404).json({ error: "Not Found", message: `Route ${_req.originalUrl} not found.` });
});

export default app;
