import "dotenv/config";
import app from "./app";
import { assertDevLoginConfigIsSafe } from "./routes/dev-login.route";
import { startFleetCommandSchedule } from "./lib/fleetCommandFeed";
import { ensureAccessTables } from "./lib/access";
import { startCrmSchedule } from "./lib/crmFeed";
import { startAuctionSchedule } from "./lib/auctionFeed";
import { ensureActivityTables, startActivityRetention } from "./lib/activityLog";
import { ensureBookExtras } from "./lib/bookExtras";

assertDevLoginConfigIsSafe();

const PORT = Number(process.env.PORT) || 3002;

app.listen(PORT, () => {
  console.log(`Stock Data server running on http://localhost:${PORT}`);
  // Settings > Access: sync the permission catalogue and the built-in groups (lib/access.ts)
  ensureAccessTables().catch((e) => console.error("[access] sync failed", e));
  startFleetCommandSchedule();
  startCrmSchedule();
  startAuctionSchedule();
  // Activity: tables at start, then sign-ins and site activity older than two years removed daily
  ensureActivityTables().catch((e) => console.error("[activity] tables failed", e));
  startActivityRetention();
  // titles-dealers-reps package (2026-12-04): title notes, DELIVERED register, unmatched cost lines, dealer merges
  ensureBookExtras().catch((e) => console.error("[book extras] tables failed", e));
});
