import "dotenv/config";
import app from "./app";
import { assertDevLoginConfigIsSafe } from "./routes/dev-login.route";
import { startFleetCommandSchedule } from "./lib/fleetCommandFeed";
import { ensureAccessTables } from "./lib/access";
import { startCrmSchedule } from "./lib/crmFeed";
import { startAuctionSchedule } from "./lib/auctionFeed";

assertDevLoginConfigIsSafe();

const PORT = Number(process.env.PORT) || 3002;

app.listen(PORT, () => {
  console.log(`Stock Data server running on http://localhost:${PORT}`);
  // Settings > Access: sync the permission catalogue and the built-in groups (lib/access.ts)
  ensureAccessTables().catch((e) => console.error("[access] sync failed", e));
  startFleetCommandSchedule();
  startCrmSchedule();
  startAuctionSchedule();
});
