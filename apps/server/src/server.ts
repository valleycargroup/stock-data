import "dotenv/config";
import app from "./app";
import { assertDevLoginConfigIsSafe } from "./routes/dev-login.route";
import { startFleetCommandSchedule } from "./lib/fleetCommandFeed";
import { startCrmSchedule } from "./lib/crmFeed";
import { startAuctionSchedule } from "./lib/auctionFeed";

assertDevLoginConfigIsSafe();

const PORT = Number(process.env.PORT) || 3002;

app.listen(PORT, () => {
  console.log(`Stock Data server running on http://localhost:${PORT}`);
  startFleetCommandSchedule();
  startCrmSchedule();
  startAuctionSchedule();
});
