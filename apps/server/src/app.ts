import express from "express";
import cors from "cors";
import healthRouter from "./routes/health.route";
import authRouter from "./routes/auth.route";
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

const app = express();

app.use(cors());
app.use(express.json());

app.use("/api/health", healthRouter);
app.use("/api/auth", authRouter);

// Everything below requires a valid session. Per-role row-level scoping is
// now started (VB-829, wholesale_rep first) - vehicles/reps/payroll do
// their own in-route filtering (a wholesale_rep still needs partial access:
// their own vehicles, their own leaderboard row, their own commissions).
// Dashboard and Buy Center have no such partial case - they're company
// totals / channel roll-ups end to end - so wholesale_rep is blocked at the
// route level instead ("no company totals, no other reps, no channel or
// market roll-ups" per the 8 Sept handoff). admin_title/transportation/
// d2d_admin are deliberately left unrestricted everywhere below - each
// needs its own scoping pass once there's a real user in that role to test
// against (see VB-829's Jira notes) - so this gate allow-lists every role
// except wholesale_rep rather than allow-listing full_admin alone, to avoid
// changing behavior for those three roles as a side effect.
const blockWholesaleRep = requireRole("full_admin", "admin_title", "transportation", "d2d_admin");

app.use("/api/vehicles/import", requireAuth, vehicleImportRouter);
app.use("/api/vehicles", requireAuth, vehicleRouter);
app.use("/api/dashboard", requireAuth, blockWholesaleRep, dashboardRouter);
app.use("/api/reps", requireAuth, repsRouter);
app.use("/api/buy-center", requireAuth, blockWholesaleRep, buyCenterRouter);
app.use("/api/payroll", requireAuth, payrollRouter);
app.use("/api/recon", requireAuth, reconRouter);
app.use("/api/transport", requireAuth, transportRouter);
app.use("/api/dealers", requireAuth, dealersRouter);
app.use("/api/d2d", requireAuth, d2dRouter);
app.use("/api/titles", requireAuth, titlesRouter);
app.use("/api/driveway", requireAuth, drivewayRouter);
app.use("/api/accounts", requireAuth, accountsRouter);
app.use("/api/rules", requireAuth, rulesRouter);

// TODO: /api/cost-lines, /api/commissions, /api/payments, /api/events (the
// CRM-in / Fleet-Command-out webhook endpoints, gated by their own
// inter-service API keys per .env.example) - none built yet, scaffold only.

app.use((_req, res) => {
  res.status(404).json({ error: "Not Found", message: `Route ${_req.originalUrl} not found.` });
});

export default app;
