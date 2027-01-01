import "dotenv/config";
import app from "./app";
import { assertDevLoginConfigIsSafe } from "./routes/dev-login.route";
import { startFleetCommandSchedule } from "./lib/fleetCommandFeed";
import { startCrmSchedule } from "./lib/crmFeed";
import { startApReportSchedule } from "./lib/apReport";
import { startAuctionSchedule } from "./lib/auctionFeed";
import { startActivityRetention } from "./lib/activityLog";
import { ensureAllSchema } from "./lib/ensureAllSchema";
import { startQuickBooksSchedule } from "./routes/quickbooks.route";

assertDevLoginConfigIsSafe();

const PORT = Number(process.env.PORT) || 3002;

// Every table and column first (lib/ensureAllSchema.ts: the access catalogue and built-in groups, Activity,
// the title / DELIVERED / dealer-merge extras and the rest), so on a new, empty database no page or feed
// runs before the tables it reads exist. Then take requests and start the timers.
ensureAllSchema()
  .catch((e) => console.error("[schema] start-up failed", e))
  .finally(() => {
    app.listen(PORT, () => {
      console.log(`Stock Data server running on http://localhost:${PORT}`);
      startFleetCommandSchedule();
      startCrmSchedule();
      startAuctionSchedule();
      startQuickBooksSchedule();
      startApReportSchedule();
      // Activity: sign-ins and site activity older than two years removed daily
      startActivityRetention();
    });
  });
