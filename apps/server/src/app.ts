import express from "express";
import cors from "cors";
import healthRouter from "./routes/health.route";
import authRouter from "./routes/auth.route";
import { requireAuth } from "./middleware/requireAuth";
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

// Everything below requires a valid session. Per-role row-level scoping
// (wholesale reps seeing only their own vehicles, admin-title-only title
// edits, etc.) is NOT applied yet - this is authentication, not the full
// authorization model from the 8 Sept handoff doc. See VB-823.
app.use("/api/vehicles/import", requireAuth, vehicleImportRouter);
app.use("/api/vehicles", requireAuth, vehicleRouter);
app.use("/api/dashboard", requireAuth, dashboardRouter);
app.use("/api/reps", requireAuth, repsRouter);
app.use("/api/buy-center", requireAuth, buyCenterRouter);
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
