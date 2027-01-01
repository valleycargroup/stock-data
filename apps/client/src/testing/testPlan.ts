// The Stock Data test plan: every tab and feature in docs/stock-data-tab-guide.html, the feeds end to end, and
// what each role must and must not see. Shown on the Testing tab (Tech Support only), one case at a time: create
// the case's test data, follow the steps, mark it Pass / Fail / Blocked / Skip.
//
// Written for a non-technical tester: every step says where (sidebar tab, card or tile by its on-screen title)
// and what to click, type or move the mouse over, in the page's own words; every expectation says what should be
// on screen, with real example values (no placeholders). Several cars in one expectation go one per line
// ("\n• "), each value named by its column.
//
// The values the steps expect (VINs, stock numbers, dealers, reps, amounts, days) are the ones the scenarios in
// apps/server/src/lib/testScenarios.ts create. Change one and change the other.
//
// Reading the values: every test VIN is TEST + a 4-letter scenario code + 9 digits (TESTOWED000000001), its stock
// number T + code + 3 digits (TOWED001); a buyback / unwind adds BB. Test data is dated from the "test date": the
// book's own as-of date (the newest date in the book, never after today), shown on each scenario's box as
// "dates count from …" (2026-09-30 on the local copy of Darren's book). "20 days before the test date" means 20 days
// before that date. Where a step says "+4" or "up by", read the Change column in the "Before and now" box on the
// Testing page (saved when the test data was created; press its Refresh button after a Pull now). For a figure that
// box does not cover, the step says to write it down before pressing Create.

export type ScenarioId =
  | "crm-purchase" // a car marked Purchased in the CRM (CRM local DB), not in the book
  | "fc-waiting" // a car in Fleet Command (FC local DB) the book doesn't have: "waiting for purchase details"
  | "fc-costs" // a book car + its Fleet Command car with a completed, locked, paid recon job, an approved unpaid one, inbound + outbound transport, and a kick with its old transport
  | "fc-kick-buyback" // VB-859: three sold book cars that came back, entered in Fleet Command: a kick before delivery, a buyback back on the ground, a buyback on its way back
  | "auction-own-sale" // a book car (bought, unsold) + an Auction vehicle and a completed purchase order for it (Auction local DB)
  | "auction-d2d-sale" // an Auction vehicle that is not our stock with a completed purchase order (a D2D sale)
  | "owed-exposed" // book cars sold to a test dealer: owed > 30 days, delivered + title sent (fully exposed), and one paid
  | "payroll-run" // wholesale + Buy Center cars with commission lines: some due (gates met), some waiting, one paid; plus a BB buyback row for the $100 chargeback suggestion
  | "rep-cars" // cars bought/sold by the test rep and by another rep, for rep scoping, look-up and no-pack checks
  | "d2d-unwind" // D2D deals in the book: normal, losing, and an original + its BB unwind
  | "titles-driveway" // title cases: paid for no title, in the post, title sent; driveway register rows (standing, gone)
  | "payroll-extra" // retail cars (funded typed, funded by the sale paid date, not funded) and a losing wholesale car, for Settings > Book Rules (Payroll)
  // dashboard-d2d package (2026-12-04)
  | "retail-leg" // two cars sold this year that went on to retail, with the sheet's retail columns
  | "adjustments" // two standing adjustment rules with TEST DEALER ADJ (one running, one ended) and three cars sold to it
  | "goodwill-register" // a D2D deal and a book car with rows in the goodwill and assistance list, plus a row that matches nothing
  | "d2d-costs" // two D2D deals with AUCTION_ transport / PDI lines (one with its own IN / OUT TRANS typed), plus a line that matches no deal
  | "d2d-blanks" // D2D deals with a blank transport margin, one blank commission side, and an unwind, for the worked-out values and the unwind setting
  // titles-dealers-reps package (2026-12-04)
  | "delivered-sheet" // sold cars with no delivered date for the DELIVERED upload (one dealer-paid with a waiting commission)
  | "proposals"; // a Buy Center car with two changes proposed from outside Stock Data, waiting for review

export interface TestStep {
  do: string;
  expect: string;
}
export interface TestCase {
  id: string; // stable, e.g. "dashboard-street-owed30"
  tab: string; // the sidebar tab, e.g. "Dashboard", or "Cross-app" for end-to-end cases
  title: string; // what is being tested, plain words
  roles?: string[]; // which login to use if not Tech Support, e.g. ["wholesale_rep"]
  scenarios: ScenarioId[]; // test data to create first (may be empty)
  steps: TestStep[]; // the walkthrough: what to do, what you should see
}

const s = (d: string, e: string): TestStep => ({ do: d, expect: e });

// Where the test date is shown, said once in the first dated step of a case.
const TD =
  'the test date (shown on the scenario\'s box on this Testing page after "dates count from"; on the local copy of the book it is 2026-09-30, so "15 days before" is 2026-09-15)';

// Signing in as another role: the box "Local dev: sign in as" at the bottom of the left sidebar lists every local
// user as "<role> — <name>" (DevUserSwitcher.tsx). Picking one signs you in as them and jumps to the first tab that
// role can open.
const SIGN_IN = (who: string, lands: string) =>
  s(
    `At the bottom of the left sidebar, find the box "Local dev: sign in as". Click its drop-down and pick "${who}".`,
    `The page jumps to ${lands}; you are now signed in as that user (their email shows under the box, above "Log out").`,
  );
const BACK_TO_SUPPORT = s(
  'At the bottom of the left sidebar, in "Local dev: sign in as", pick "Tech Support — Dev Tech Support". Then click Testing in the sidebar to come back to this case.',
  "You are Tech Support again: Settings and Testing are back at the end of the sidebar list, and you can record the result.",
);
const ADMIN = "Full admin — Dev Admin";
const REP = "Wholesale rep — Casey Aragon (dev)";
const TITLE = "Title admin — Dev Title Admin";
const TRANSPORT = "Transportation — Dev Transportation";
const D2D = "D2D admin — Dev D2D Admin";
const ONLY = (name: string) =>
  s(
    `Before you start: near the top of this Testing page, in the "Test data" box, press "Show all scenarios". Every scenario except ${name} must say "Not created"; press "Clear" on any other one that says Created.`,
    `Only ${name} says Created, so no other test data can change this case's numbers.`,
  );
// Typing a page address: the tester changes the end of the address, after the site name.
const ADDR = (path: string) =>
  `click the browser's address bar at the very top of the window, change the end of the address (everything after the site name, e.g. after "localhost:5173") to ${path} and press Enter`;
const CREATE = (label: string) =>
  `Press "Create" on ${label} above (if it already says Created, press "Clear" and then "Create", so the Before figures are fresh).`;

export const TEST_PLAN: TestCase[] = [
  // ───────────────────────────── Dashboard ─────────────────────────────
  {
    id: "dashboard-year-tiles",
    tab: "Dashboard",
    title: "Year buttons and the six headline tiles",
    scenarios: [],
    steps: [
      s(
        "Click Dashboard in the left sidebar.",
        "At the top right, one button per year (e.g. 2024, 2025, 2026), the newest filled in dark (picked). Under the heading, a row of six tiles: SALES, REVENUE, GROSS, GROSS WITH PACK, GPU, GPU WITH PACK. (GPU = gross per unit: gross per car sold.)",
      ),
      s(
        "Read the GROSS WITH PACK tile (the fourth tile from the left).",
        'Under its big number a small line, e.g. "$1,304,450 pack". Pack is the company\'s fixed charge per car ($250 or $350), added back here. GROSS WITH PACK minus the GROSS tile equals that amount.',
      ),
      s(
        "Check the GPU tile with a calculator: divide the Gross tile by the Sales tile (for example $3,912,229 ÷ 3,727 cars). Then do the same with Gross with pack ÷ Sales.",
        "The first answer equals the GPU tile (here $1,050) and the second equals the GPU with pack tile, give or take $1 for rounding. GPU is simply gross per car sold.",
      ),
      s(
        "Click the year button just left of the picked one (top right), e.g. 2025.",
        "That button turns dark and every tile, the Channel mix bar and the GPU by month chart change to that year's figures. Click the newest year again before moving on.",
      ),
    ],
  },
  {
    id: "dashboard-test-sales-move-tiles",
    tab: "Dashboard",
    title: "New sales move the headline tiles by exactly their figures",
    scenarios: ["owed-exposed"],
    steps: [
      s(
        CREATE("Dealers owing us (owed-exposed)"),
        'A toast in the corner: "Dealers owing us: test data created". The scenario\'s box now says e.g. "Created Nov 10, 2:15 PM by support@stockdata.local (dates count from 2026-09-30)", and a box "Before and now: Dealers owing us" appears below it. The test data is 4 TEST cars sold to TEST DEALER 1 and 2 (stock numbers TOWED001 to TOWED004).',
      ),
      s(
        'In the "Before and now: Dealers owing us" box, read the Change column (right) on the rows Dashboard 2026 · Sales, Revenue, Gross and Gross with pack. Then open Dashboard: its tiles show the Now figures.',
        "Change column:\n• Sales +4\n• Revenue +$46,300 (12,500 + 13,000 + 11,000 + 9,800)\n• Gross +$7,200 (2,250 + 1,750 + 1,650 + 1,550)\n• Gross with pack +$8,300 (the four cars' pack, $250 + $250 + $350 + $250 = $1,100, added back)",
      ),
      s(
        'Open Dashboard. On the Sales tile (top left), click the blue words "See the cars". A list of cars opens; type TOWED in its "Find a car" box.',
        'Four rows (read the "Stock #", "Sale" and "Gross" columns):\n• TOWED001: Sale $12,500, Gross $2,250\n• TOWED002: Sale $13,000, Gross $1,750\n• TOWED003: Sale $11,000, Gross $1,650\n• TOWED004: Sale $9,800, Gross $1,550',
      ),
    ],
  },
  {
    id: "dashboard-tile-cars",
    tab: "Dashboard",
    title: "Clicking a tile lists the cars behind it",
    scenarios: [],
    steps: [
      s(
        'Open Dashboard. On the SALES tile (top left), click the blue words "See the cars".',
        'A list opens over the page, titled e.g. "Sales in 2026". Under the title the number of cars, e.g. "3,727 cars … Click a VIN to open the car." That number equals the SALES tile.',
      ),
      s("Read the list's column headings.", "VIN, Stock #, Market, Channel, Bought, Sold, Sold to, Cost, Sale, Buy fee, Gross, Days Waiting, each heading on one line."),
      s("Click any VIN in the first column (e.g. 1FTFW1E50MFA12345).", "The list closes and that car's own page opens, with the VIN as its heading."),
    ],
  },
  {
    id: "dashboard-channel-mix-gpu-month",
    tab: "Dashboard",
    title: "Channel mix bar and GPU by month",
    scenarios: [],
    steps: [
      s(
        'Open Dashboard and find the card "Channel mix" (below the six tiles). Move your mouse over the blue part of the coloured bar.',
        'The bar is split into coloured parts: blue = Wholesale, orange = BC regular, green = BC fleet, yellow = BC driveway, grey = Trade. Under the bar each one is listed with its number of cars. With the mouse on the blue part, a small box appears, for example "Wholesale: 2,764 units (74.1%)": the channel, how many cars sold, and its share of the year.',
      ),
      s(
        'In the "GPU by month" card below it, move your mouse over one month\'s blue bar (the month names run along the bottom: Jan, Feb, Mar …).',
        'A small box above the bar, e.g. "Mar", "$1,050 GPU", "312 units": that month\'s gross per car and how many cars sold.',
      ),
      s(
        "If one of the year buttons (top right) is a year with no sales, click it. (If every year has sales, skip this step.)",
        'Both cards say "No sales in this year yet." instead of an empty or broken chart.',
      ),
    ],
  },
  {
    id: "dashboard-street-owed",
    tab: "Dashboard",
    title: "Money on the street: owed, over 30 days and fully exposed",
    scenarios: ["owed-exposed"],
    steps: [
      s(
        'Open Dashboard and scroll to the card "Money on the street".',
        'Four tiles: "Unsold — we own it", "Owed to us", "Owed over 30 days", "Fully exposed". Each has the blue words "See the cars".',
      ),
      s(
        'Click the "Owed to us" tile. In the list that opens, type TOWED in the "Find a car" box.',
        'Three test cars, one row each (read the "Stock #", "Sold to" and "Sale" columns):\n• TOWED001: Sold to TEST DEALER 1, Sale $12,500\n• TOWED002: Sold to TEST DEALER 1, Sale $13,000\n• TOWED004: Sold to TEST DEALER 2, Sale $9,800\nTOWED003 is NOT there, because its dealer has paid. The "Dealer paid" column reads "not paid" for all three. Close the list with the X (top right).',
      ),
      s(
        'Click the "Owed over 30 days" tile and type TOWED in "Find a car".',
        'Two test cars: TOWED001 (Days Waiting 45) and TOWED004 (Days Waiting 35). TOWED002 is NOT there: it has only been waiting 20 days. Close the list.',
      ),
      s(
        'Click the "Fully exposed" tile and type TOWED in "Find a car". ("Fully exposed" means the dealer has the car and its title but hasn\'t paid.)',
        'Only TOWED002. Its row shows Delivered 15 days before the book\'s latest date and Title sent 10 days before it (on the local copy of the book: Delivered 2026-09-15, Title sent 2026-09-20), Dealer paid "not paid", Days Waiting 20. The other TOWED cars are not here because they were not delivered or their title was not sent.',
      ),
      s(
        'Close the list. Click the "Owed to us" tile again, type TOWED001, and click its VIN (the first column).',
        'The car\'s own page opens (TESTOWED000000001, Stock #TOWED001). In the "Sale" card: Sale price $12,500, Sold to TEST DEALER 1, and Delivered and Date dealer paid us both show "missing" in red, because this car hasn\'t been delivered or paid for. Two more fields are red too, and that is expected: "Date we paid for the car" (Purchase card) and "Title status" (Location & channel card), because the test car was made without them. Red "missing" just means the book has no value for that field yet.',
      ),
    ],
  },
  {
    id: "dashboard-street-unsold",
    tab: "Dashboard",
    title: "Unsold stock and its cost, before and after an Auction sale",
    scenarios: ["auction-own-sale"],
    steps: [
      s(
        `${CREATE("Auction sale of our car (auction-own-sale)")} Do not press any Pull now yet.`,
        'In the "Before and now: Auction sale of our car" box, Change column:\n• Money on the street · Unsold cars +1\n• Money on the street · Unsold at cost +$16,250 (TAOWN001: $16,000 bought + $250 pack)\n• Dashboard 2026 · Sales +1 (TAOWN002 is already sold in the book)',
      ),
      s(
        'Open Dashboard. In "Money on the street" click the "Unsold — we own it" tile and type TAOWN in the list\'s "Find a car" box.',
        'One car: TESTAOWN000000001 (Stock # TAOWN001), Cost $16,250, Days Waiting 15 (days since it was bought). TAOWN002 is not listed: the book already has it sold.',
      ),
      s(
        'Come back to this Testing page. On the scenario\'s box press "Pull now: Auction", then press "Refresh" (top right of the "Before and now" box, just above this walkthrough). Open Dashboard again and repeat the Unsold search.',
        'Toast "Pulled from Auction". In the box, the Unsold cars and Unsold at cost rows have gone (no change any more; "Show every figure" shows them at $0 / 0): TAOWN001 is now sold. On Dashboard the Unsold list finds no TAOWN car.',
      ),
    ],
  },
  {
    id: "dashboard-channel-market-months",
    tab: "Dashboard",
    title: "By channel, by market and month by month",
    scenarios: [],
    steps: [
      s(
        'Open Dashboard and scroll past "Money on the street" to the two cards side by side, "By channel" (left) and "By market" (right).',
        "Each has a row per channel (Wholesale, BC regular …) or market (PHOENIX, DALLAS …) with the columns Units, Revenue, Gross, GPU. In each card the Units add up to the SALES tile.",
      ),
      s(
        'On the Dashboard, find the card "By channel". Click the blue word "Wholesale" in its first column.',
        'A list titled "Wholesale sales in 2026" opens. The number of cars at the top of the list equals the Units shown for Wholesale in the "By channel" card.',
      ),
      s(
        'Close the list (X, top right). In the "Month by month" card below, click a month\'s blue name, e.g. March.',
        'A box opens under the table headed "March 2026" with blue words such as "See the 312 cars" (its own count) and two small tables, by Channel and by Market. Their Units add up to March\'s Units in the table above.',
      ),
      s('Click the blue words "See the … cars" in that box. (The numbers inside the two small tables are not clickable.)', 'A list "Sales in March 2026" opens with that many cars.'),
    ],
  },
  {
    id: "dashboard-pipeline",
    tab: "Dashboard",
    title: "Pipeline: unsold cars by market and age",
    scenarios: ["auction-own-sale"],
    steps: [
      s(
        'Create Auction sale of our car on this Testing page but do not pull the Auction yet (if it was already pulled, press "Clear" and "Create" again). Open Dashboard and scroll to the card "Pipeline".',
        "One row per market (PHOENIX, DALLAS …) with the columns Unsold, 0–30 days, 31–60 days, Over 60 days, Cost. The grey note under the title says age counts from the purchase date.",
      ),
      s('In the PHOENIX row, click the number under "0–30 days". Type TAOWN in the list\'s "Find a car" box.', 'A list "PHOENIX: unsold 0-30 days" that includes TAOWN001 with Days Waiting 15.'),
      s('Close it and click any red number under "Over 60 days".', "Every car in that list has Days Waiting over 60."),
    ],
  },
  {
    id: "dashboard-buy-fees",
    tab: "Dashboard",
    title: "Buy fees: charged, collected, owed and tiers",
    scenarios: ["auction-own-sale"],
    steps: [
      s(
        `${CREATE("Auction sale of our car")} Then press "Pull now: Auction" on its box. Then, in the "Before and now: Auction sale of our car" box just above this walkthrough, press "Refresh" (top right of that box).`,
        'Change column:\n• Dashboard 2026 · Buy fees charged +$725 (the buy fee is what the buying dealer pays us on top of the price):\n  TAOWN001 $325, the buying dealership\'s own fee (the car has none)\n  TAOWN002 $400, the car\'s own fee, which beats the dealership\'s\n• Dashboard 2026 · Buy fees owed +$725, because neither dealer has paid\n• Buy fees collected: no change (it shows only after you press "Show every figure")',
      ),
      s('Open Dashboard and find the "Buy fees" card (bottom row, left).', "Three figures side by side: Charged, Collected, Owed. Charged = Collected + Owed."),
      s(
        'Under "Tiers" in that card, click the round chip that starts "$325 ×". Type TAOWN in the list\'s "Find a car" box.',
        'A list "2026 sales with a $325 buy fee" saying "1 car" with TAOWN001 only (not TAOWN002). Its row reads across: Cost $16,250, Sale $20,575, Buy fee $325, Gross $4,000 (20,575 − 16,250 − 325).',
      ),
      s(
        'Close it, click the chip that starts "$400 ×" and type TAOWN in its "Find a car" box.',
        'A list "2026 sales with a $400 buy fee" with TAOWN002 only (not TAOWN001): Cost $17,250, Sale $19,000, Buy fee $400, Gross $1,350 (19,000 − 17,250 − 400).',
      ),
    ],
  },
  {
    id: "dashboard-kicks-d2d",
    tab: "Dashboard",
    title: "Kicks and buybacks, and the Dealer to dealer fold",
    scenarios: ["fc-costs", "d2d-unwind"],
    steps: [
      s(
        'On this Testing page create Fleet Command costs first. Then, before pressing Create on D2D deals and an unwind, open Dashboard, find the "Dealer to dealer" card (bottom row, right) and write down its Goodwill (the Before and now box does not track it). Then come back and create D2D deals and an unwind.',
        'You have a Goodwill figure written down. Under "Test data for this case" both boxes (Fleet Command costs, D2D deals and an unwind) say "Created" in green instead of "Not created". Two new boxes appear above the Walkthrough: "Before and now: Fleet Command costs" and "Before and now: D2D deals and an unwind" (each compares the Dashboard figures from when that test data was created with today\'s; steps 2 and 3 read them).',
      ),
      s(
        'Press "Pull now: Fleet Command" on the Fleet Command costs box, then "Refresh" in "Before and now: Fleet Command costs".',
        'Dashboard 2026 · Kicks +1: TFCCO002 was kicked back (a kick = the buying dealer sent the car back before paying) by TEST DEALER KICKED. On Dashboard, the "Kicks and buybacks" card shows the same Kicks, and under "Kicked by" TEST DEALER KICKED is listed.',
      ),
      s(
        'Read "Before and now: D2D deals and an unwind" (created last, so it shows only its own change). Then look at the Dashboard\'s "Dealer to dealer" card.',
        "Box, Change column:\n• Dealer to Dealer (all deals) · Deals +3\n• Sale fees +$800\n• Buy fees +$950\n• Unwound +1\nThe Dashboard card's Deals, Sale fees and Buy fees are up by the same 3 / $800 / $950, and Goodwill is $600 more than you wrote down. The unwind TD2DU003BB (a reversed deal) is not counted as a deal.",
      ),
      s('Click Dealer to Dealer in the sidebar and press the "Year to date" pill (top left, under the heading). Compare its DEALS tile with Deals on the Dashboard\'s Dealer to dealer card.', "They match."),
    ],
  },
  {
    id: "dashboard-gross-buy-fee",
    tab: "Dashboard",
    title: "Gross takes off the buy fee",
    scenarios: ["auction-own-sale"],
    steps: [
      s(
        'Create Auction sale of our car if needed. Click Auction in the sidebar and press "Pull now" (top right). Then click Vehicles, type TESTAOWN000000001 in the search box and click the VIN.',
        "The car's Sale card: Sale price $20,575, Buy fee $325, Sold to TEST DEALER AUCTION.",
      ),
      s(
        'Scroll to the card "What the company made".',
        "Rows, top to bottom:\n• Sale price $20,575.00\n• less total cost −$16,250.00 ($16,000 + $250 pack)\n• less buy fee −$325.00\n• Gross on the car $4,000.00\nNobody has a commission on this car, so The company keeps $4,000.00 (19% of the sale).",
      ),
    ],
  },

  // ───────────────────────────── Vehicles ─────────────────────────────
  {
    id: "vehicles-search",
    tab: "Vehicles",
    title: "Search by VIN, stock #, dealer, buyer or seller",
    scenarios: ["owed-exposed", "rep-cars"],
    steps: [
      s(
        'Create Dealers owing us and Rep cars on this Testing page. Click Vehicles in the sidebar and type TEST in the search box at the top (its grey hint reads "VIN, stock #, dealer, make, model, buyer, seller or FROM").',
        'Only test cars (VIN starting TEST). With just these two scenarios: the 4 TOWED and 7 TREPS cars, and the bottom of the list reads "Showing 1-11 of 11". Other created scenarios add their own cars, and TESTADDV000000001 shows if the Add Vehicle case was run (until "Clear all test data").',
      ),
      s("Replace the search with TOWED003.", "Just TESTOWED000000003."),
      s("Replace it with TEST DEALER 2.", "Just TESTOWED000000004 (Stock # TOWED004). Searching by dealer works for admins."),
      s("Replace it with TEST REP D.", "Just TESTREPS000000006 (Stock # TREPS006): TEST REP D bought it."),
      s(
        "Replace it with just TE (two letters), then move your mouse over the search box and keep it still for a second.",
        'A tip appears: "Dealer, make, model, buyer, seller and FROM need 3 characters or more". The list only shows cars whose VIN or stock # contains TE.',
      ),
    ],
  },
  {
    id: "vehicles-filters",
    tab: "Vehicles",
    title: "Location, channel and title status pick-lists",
    scenarios: [],
    steps: [
      s('Open Vehicles. Click the drop-down "Location: all" just right of the search box.', "It lists only locations that are in the book (e.g. DALLAS, PHOENIX). Pick PHOENIX: every row's Location column shows PHOENIX."),
      s('Click "Channel: all" and pick BC fleet (BC = Buy Center).', 'Every row\'s Channel is BC fleet; the total at the bottom ("Showing 1-25 of …") drops.'),
      s('Click "Title status: all" and pick In House.', 'Every row\'s Title is In House. Then set all three drop-downs back to "Location: all", "Channel: all" and "Title status: all".'),
      s('At the bottom of the list, next to "Rows per page:", pick 50; then click the page button "2".', 'The bottom reads "Showing 51-100 of …" with the same total as before.'),
    ],
  },
  {
    id: "vehicles-ws-hand-entry",
    tab: "Vehicles",
    title: "Type in a wholesale commission on a car, and remove it",
    scenarios: [],
    steps: [
      s("Open any sold car's page (Vehicles, click its VIN) and press Add wholesale commission on the Commissions card.", 'A window "Add wholesale commission" with two buttons, Seller (sold it to the dealer) and Buyer (bought it for us), and boxes Person, Amount ($) and Note. If the car already has a line on that side, a grey line says "This car already has ... Saving replaces it." with its person and amount filled in.'),
      s("Pick Seller, type TEST HAND SELLER, amount 125, note \"test\", and press Save.", 'Toast "Wholesale seller commission saved". The Commissions card has a wholesale_seller line TEST HAND SELLER $125 marked "typed in" with a Remove button, in place of any seller line the car had.'),
      s("Open Fleet Command or Auction and press Pull now, then open the car again.", "The typed line is still TEST HAND SELLER $125: a pull never changes a typed line."),
      s("Press Remove on that line and confirm.", 'Toast "Wholesale commission removed". The line is gone; if "Wholesale commission lines from the apps" is on and the car has a seller rep in the Auction, the rule\'s seller line is back. Activity > Change log shows both the typed-in and the removed entry.'),
    ],
  },
  {
    id: "vehicles-summary",
    tab: "Vehicles",
    title: "A car page opens with a summary and an Edit title button",
    scenarios: [],
    steps: [
      s(
        "Click Vehicles in the sidebar and click any sold car's VIN.",
        'At the top, a box with Purchase price, Costs (e.g. "$425 recon and transport (2 lines) + $350 pack"), Sale price (buyer and date under it) and Gross (red when below zero, with "company keeps ..." under it). Under them the steps Bought, Paid for, Sold, Delivered, Dealer paid us: green with a tick and the date once done, grey with a circle while not.',
      ),
      s("Check the box against the cards below it.", "Purchase price, sale price and dates match the Purchase and Sale cards; Costs equals the Cost lines added up plus the pack."),
      s("Press Edit title on the Location & channel card.", "The car's title page opens (title status, number, state, dates and notes)."),
    ],
  },
  {
    id: "vehicles-car-page",
    tab: "Vehicles",
    title: "The car's page: cards and missing fields in red",
    scenarios: ["owed-exposed"],
    steps: [
      s(
        "Create Dealers owing us if needed. Open Vehicles, type TOWED001 in the search box and click its VIN.",
        'Cards from the top: Purchase, Location & channel, Sale, Cost lines, Commissions (then "What the company made" and "Across the apps"). Purchase price $10,000, Pack amount $250 (pack = the company\'s fixed charge per car), Location PHOENIX, Channel Wholesale.',
      ),
      s(
        "Read the Sale card.",
        'Sale price $12,500, Sold to TEST DEALER 1; "Delivered" and "Date dealer paid us" read "missing" in red, because the car is sold. (Title status on the Location & channel card is red "missing" too: a sold car with no title status.)',
      ),
      s(`Go back to Vehicles, search TOWED003 and open it. Dates count back from ${TD}.`, "Delivered is 35 days before the test date (2026-08-26 locally) and Date dealer paid us is the test date itself (2026-09-30); nothing on the Sale card is red."),
      s(
        "Read TOWED003's Purchase card.",
        '"Date we paid for the car" is red "missing": the scenario sets no paid-for date and the car is not CFAS-funded (CFAS is the lender that pays for some cars).',
      ),
    ],
  },
  {
    id: "vehicles-waterfall",
    tab: "Vehicles",
    title: "The money waterfall, with a rule broken",
    scenarios: ["payroll-run"],
    steps: [
      s("Create Payroll (payroll-run) if needed. Open Vehicles, search TPAYR001 and click its VIN.", 'Below the Commissions card: a card "What the company made · gross, less the flat, then split with the buyer".'),
      s(
        "Read its rows from top to bottom.",
        'Rows ("Seller flat" is the seller\'s fixed $100; "not run" means not paid on a pay run yet):\n• Sale price $12,000.00\n• less total cost −$10,250.00 ($10,000 + $250 pack)\n• less buy fee $0.00\n• Gross on the car $1,750.00\n• less seller flat −$100.00, with "TEST REP B · not run"\n• to split $1,650.00\n• less the buyer\'s half −$150.00, with "TEST REP A · not run"\n• The company keeps $1,500.00, with "13% of the sale"',
      ),
      s(
        "Read the red box under the table.",
        '"Buyer commission is $150.00; the rule gives $825.00 (half of gross less the flat)." The test line breaks the rule on purpose.',
      ),
    ],
  },
  {
    id: "vehicles-edit-wins",
    tab: "Vehicles",
    title: "Editing a figure saves and is logged",
    scenarios: ["owed-exposed"],
    steps: [
      s(
        'Create Dealers owing us if needed. Open TOWED003 (Vehicles, search, click the VIN) and press the dark "Edit" button at the top right.',
        'Page "Edit Vehicle" with the car\'s values; Sale price 11000. The VIN box is greyed out: a VIN can\'t be changed once the car exists.',
      ),
      s('Change Sale price to 11100 and press "Save changes" (bottom left).', 'Toast "Vehicle updated"; the car page shows Sale price $11,100.'),
      s(
        'Scroll to the bottom of the car page, to the "History" card under "Across the apps".',
        'A row for the change: What "sale price", From 11000.00, To 11100, Source "edited here · support@stockdata.local" (your email).',
      ),
      s('Press "Edit" again, set Sale price back to 11000 and press "Save changes". (The "VIN is required" check is in the Add Vehicle case, since the VIN can\'t be blanked here.)', "Sale price $11,000 again, and a second History row for it."),
    ],
  },
  {
    id: "vehicles-add",
    tab: "Vehicles",
    title: "Add Vehicle with Bought from and channel",
    scenarios: [],
    steps: [
      s(
        'Open Vehicles and press "Add Vehicle" (dark button, top right).',
        'Page "Add Vehicle" with boxes VIN, Stock #, Title status, Location, Channel, Origin, Bought from, Purchase price, Purchase date, Sale price, Sale date, Pack amount, a "Pack override" tick box, and the buttons "Create vehicle" and "Cancel".',
      ),
      s('Leave every box empty and press "Create vehicle".', 'A red toast "Check the form" with "VIN is required". Nothing is saved.'),
      s(
        'Type VIN TESTADDV000000001, Stock # TADDV001, Location PHOENIX, Channel Wholesale (pick it from the suggestions), Bought from TEST AUCTION, Purchase price 10000, Purchase date today, Pack amount 250. Press "Create vehicle".',
        'Under Pack amount it says "Expected: $250" while you type. Then toast "Vehicle created" and the new car\'s page opens with those values.',
      ),
      s(
        "Go back to Vehicles and search TESTADDV.",
        'The car is listed. Stock Data has no delete button; the red "Clear all test data" on this Testing page removes it (it clears every car whose VIN starts with TEST, including ones typed in by hand).',
      ),
      s(
        'Click TESTADDV000000001, press "Edit", and check the "Purchase date" box. Then empty it (click it and press Delete on the month, day and year) and press "Save changes".',
        'Before you empty it, the box shows today\'s date. After saving: toast "Vehicle updated" and on the car page Purchase date reads "missing" in red, so the date was removed (an emptied box used to be ignored).',
      ),
      s('Press "Edit" again, put today back in "Purchase date" and press "Save changes".', "Purchase date shows today again."),
    ],
  },
  {
    id: "vehicles-pack-rule",
    tab: "Vehicles",
    title: "The pack-rule check",
    scenarios: ["owed-exposed"],
    steps: [
      s(
        'Create Dealers owing us if needed. Open TOWED001 (a PHOENIX Wholesale car), press "Edit" and change Pack amount to 999.',
        'While you type, a red box appears under the boxes: "Pack amount doesn\'t match the location/channel rule (Phoenix wholesale $250, $350 everywhere else, $0 on D2D). Check the value or set "Pack override" if this is intentional." Under the Pack amount box: "Expected: $250".',
      ),
      s('Press "Save changes".', 'The car page has a red banner at the top: "Pack amount doesn\'t match the location/channel rule (Phoenix wholesale $250, $350 everywhere else, $0 on D2D)." Pack amount $999.'),
      s("Go back to Vehicles and search TOWED.", 'In the Pack column, TOWED001 says "Pack mismatch" in red; the other TOWED cars say OK.'),
      s('Press "Edit" at the right end of TOWED001\'s row, tick "Pack override" and press "Save changes".', 'No red banner (an override may differ from the rule); the Purchase card shows Pack override "Yes".'),
      s('Press "Edit" again, untick "Pack override", set Pack amount back to 250 and save.', 'No banner, Pack override "No"; the Vehicles list says OK for TOWED001.'),
    ],
  },
  {
    id: "vehicles-waiting-fc",
    tab: "Vehicles",
    title: "Cars in Fleet Command waiting for purchase details",
    scenarios: ["fc-waiting"],
    steps: [
      s(
        'Create Fleet Command car not in the book (fc-waiting). Click Fleet Command in the sidebar, write down the number on the NOT IN THE BOOK tile (third tile), then press "Pull now" (top right).',
        'Toast "Pulled from Fleet Command", e.g. "412 vehicles read; 0 delivered dates written." NOT IN THE BOOK is now 1 higher (TESTFCWT000000001).',
      ),
      s("Click Vehicles in the sidebar.", 'An amber-edged card above the list, e.g. "1 car in Fleet Command waiting for purchase details", with a "Show" button at its right.'),
      s(
        `Press "Show". Dates count back from ${TD}.`,
        'A row with these columns:\n• Car: 2020 Honda Accord\n• VIN: TESTFCWT000000001\n• Stock #: TFCWT001\n• Bought from: TEST AUCTION SOURCE · PHOENIX, AZ\n• Date: 3 days before the test date (2026-09-27 locally)\n• Fleet Command status: active\nand an "Add" button.',
      ),
      s('Press "Add".', "Add Vehicle opens already filled in: VIN TESTFCWT000000001, Stock # TFCWT001, Origin PHOENIX, AZ, Bought from TEST AUCTION SOURCE, Purchase date 3 days before the test date, Channel Wholesale. Location is empty."),
      s('Type Purchase price 8500 and Location PHOENIX, then press "Create vehicle".', 'Toast "Vehicle created"; the car\'s page opens.'),
      s("Click Vehicles in the sidebar again.", "TESTFCWT000000001 has left the amber card (the card is gone if it was the only car)."),
    ],
  },
  {
    id: "vehicles-add-bc-commission",
    tab: "Vehicles",
    title: "Add a Buy Center commission from the car",
    scenarios: ["payroll-run"],
    steps: [
      s(
        'Create Payroll if needed. Open TPAYR005 (a BC regular car). On the Commissions card, press "Add Buy Center commission" (right end of the card\'s title).',
        'A box "Add a Buy Center commission" opens with the car already found: under "Car: VIN, stock # or last six" it reads e.g. "TESTPAYR000000005 · stock TPAYR005 · BC regular · bought 2026-09-16".',
      ),
      s('Leave Person empty and press "Save commission".', 'Red text "Enter the person\'s name." Nothing is saved.'),
      s(
        'Type Person TEST REP B, Amount 75 and press "Save commission".',
        'Toast "Commission saved" with "$75 for TEST REP B on TPAYR005."; the box closes and the Commissions card lists (columns Type, Staff, Amount):\n• bc_buyer, TEST REP A, $200\n• bc_buyer, TEST REP B, $75',
      ),
    ],
  },
  {
    id: "vehicles-across-apps",
    tab: "Vehicles",
    title: "Across the apps: the car in Fleet Command and the Auction",
    scenarios: ["fc-costs", "auction-own-sale"],
    steps: [
      s(
        'Create both scenarios. Open Fleet Command (sidebar) and press "Pull now"; then open Auction and press "Pull now".',
        'Two toasts, "Pulled from Fleet Command" and "Pulled from the Auction"; no red "Pull failed".',
      ),
      s(
        `Open TFCCO001 (Vehicles, search, click the VIN) and scroll to "Across the apps". Dates count back from ${TD}.`,
        'Card "2. Recon and transport  from Fleet Command" (recon = reconditioning work): Status delivered, On the ground "yes, 2026-09-12" (18 days before), Delivered to dealer "yes, 2026-09-27" (3 days before). Its cost table (columns Cost, Vendor, Amount, Paid):\n• Detail, TEST VENDOR DETAIL, $300, "paid 2026-09-24, check #TEST1001"\n• Mechanical, TEST VENDOR MECH, $400, "approved, not paid yet"\n• Mechanical (retail), TEST VENDOR MECH, $100, "approved, not paid yet"\n• Inbound transport, TEST TRANSPORT IN, $450\n• Outbound transport, TEST TRANSPORT OUT, $275',
      ),
      s('Read the card "4. Money in the book".', 'Recon and transport $1,425; Costs came from "Fleet Command $1,425"; Retail PDI (comes off retail gross) $100; Pack $250; Sale price $18,000; Gross $1,325.'),
      s(
        'Open TAOWN001 and scroll to "Across the apps".',
        '"3. Sold  from Auction": Buyer TEST DEALER AUCTION, Final price $20,000, Buy fee $325, Transport $250, PO status completed (PO = purchase order), Stands yes. "1. Bought" says "Not in the CRM: bought at auction or traded in (entered here or from the sheet)."',
      ),
      s('Read the "History" card at the bottom.', 'Rows for sale price, sale date, buy fee and sold to, each with Source "Auction".'),
    ],
  },
  {
    id: "vehicles-story-bands",
    tab: "Vehicles",
    title: "Kicked and buyback bands on the car",
    scenarios: ["fc-costs", "payroll-run"],
    steps: [
      s(
        `Create both scenarios, open Fleet Command and press "Pull now". Then open TFCCO002 (Vehicles, search). Dates count back from ${TD}.`,
        'A card "Kicked · the deal came apart — what it cost" (a kick = the dealer sent the car back before paying):\n• Date kicked: "not on the sheet"\n• Kicked by: TEST DEALER FC (the book\'s Sold to)\n• Return transport: $500 in red (the two loads from before the kick)\nUnder "Fleet Command": "Kicked 2026-09-05 by TEST DEALER KICKED — TEST kick: frame damage" (25 days before the test date).',
      ),
      s(
        "Open TPAYR007BB (a buyback: we took the car back after the dealer had paid; its row ends BB).",
        'A card "Buyback · the car came back to us — and so does the commission":\n• The line this undid: TPAYR007 (a blue link)\n• Sold to originally: TEST DEALER PAYROLL\n• Seller on that line: TEST REP B\n• Seller flat paid: "$100.00 on 2026-08-26" (35 days before)\n• Buyer commission on the original: "$150.00 — not charged back, no rule set"',
      ),
    ],
  },
  {
    id: "vehicles-import-button",
    tab: "Vehicles",
    title: "STOCK_DATA upload is there for admins",
    scenarios: [],
    steps: [
      s("Open Vehicles.", 'Two buttons at the top right: "Import STOCK_DATA CSV" (white, with an upload arrow) and "Add Vehicle" (dark).'),
      s(
        '(Optional, only with a real STOCK_DATA export file.) Press "Import STOCK_DATA CSV" and pick the file.',
        'Toast "Import complete", e.g. "3,912 vehicles processed from 3,950 rows." A car already in the book is updated, never added twice. Skip this step if you have no export.',
      ),
    ],
  },

  // ───────────────────────────── Buyers & Sellers ─────────────────────────────
  {
    id: "reps-board",
    tab: "Buyers & Sellers",
    title: "The board: bought, sold, GPU",
    scenarios: ["rep-cars"],
    steps: [
      s(
        'Before pressing Create on Rep cars: click Buyers & Sellers in the sidebar and write down CASEY ARAGON\'s Bought and Sold on "The board" (or note he is not on it). Then create Rep cars on this Testing page.',
        "The board's columns: Rep, Bought, GPU on buys, with pack, Sold, GPU on sales, with pack, Pack on his buys, Open cars.",
      ),
      s(
        "Open Buyers & Sellers (the newest year is picked at the top right) and find TEST REP C on The board.",
        'His row (GPU is greyed when fewer than 5 cars are behind it):\n• Bought: 2\n• GPU on buys: "$1,250 (2 cars)" in grey; with pack $1,500\n• Sold: 4\n• GPU on sales: "$1,500 (4 cars)" in grey; with pack $1,750\n• Pack on his buys: $500\n• Open cars: 1\nHe is on the board because he has a commission on 6 cars (5 or more needed).',
      ),
      s(
        'The board\'s Bought number is not clickable: click the name TEST REP C instead, then on his page click "See the cars" on the BOUGHT tile (first tile).',
        'A list "TEST REP C: bought" with exactly TREPS004 and TREPS005.',
      ),
      s("Go back to Buyers & Sellers and find CASEY ARAGON.", "His Bought is 3 higher and his Sold 2 higher than what you wrote down (he bought TREPS001 to TREPS003 and sold TREPS004 and TREPS005)."),
    ],
  },
  {
    id: "reps-not-on-board",
    tab: "Buyers & Sellers",
    title: "Not on the board, and Phoenix against Dallas",
    scenarios: ["rep-cars"],
    steps: [
      s(
        'Create Rep cars if needed. On Buyers & Sellers, click the heading "▸ Not on the board" to open it (it is only there if somebody is listed).',
        "TEST REP D is NOT listed, and he is not on The board either: this list only names people on 5 or more cars sold this year with no commission on any of them, and TEST REP D has 1 car with a commission.",
      ),
      s(
        'Find the card "Phoenix against Dallas" (open by default).',
        'Wholesale channel only. A table per market with the columns Market, Bought, GPU, with pack, Pack, Sold, GPU, with pack; then "Where the gap comes from" and, if anyone buys in both markets, "The same buyer in both markets".',
      ),
      s(
        'Click the blue Bought number in the "Phoenix (AZ)" row. In the list, type TREPS in the box "Find a car: VIN, stock # or dealer" under the title.',
        'A list "Phoenix (AZ): bought, wholesale"; the line under the title reads "5 cars match "TREPS"" and the rows are TREPS001 to TREPS005 (bought by people on the board). Not TREPS006: its buyer TEST REP D is not on the board.',
      ),
    ],
  },
  {
    id: "reps-rep-page",
    tab: "Buyers & Sellers",
    title: "A rep's page",
    scenarios: ["rep-cars"],
    steps: [
      s(
        "Create Rep cars if needed. On Buyers & Sellers click the name TEST REP C on The board.",
        'Page "TEST REP C · 2026". Tiles:\n• BOUGHT 2\n• SOLD 4\n• GROSS ON BUYS $2,500\n• GROSS ON SALES $6,000\n• OPEN CARS 1 (TREPS003: sold, but not delivered and not paid)',
      ),
      s(
        'Read the row "Still coming in". Each tile\'s blue "See the cars" lists its cars.',
        "Tiles:\n• SOLD, NOT PAID FOR: 2, $23,500 (TREPS002 and TREPS003)\n• SOLD, NOT DELIVERED: 1, $10,000 (TREPS003)\n• OWED, TITLE NOT SENT: 2, $23,500",
      ),
      s(
        'Read the row "His commission" (the gate = the car delivered and the dealer paid).',
        'Tiles:\n• PAID TO DATE: $0\n• ON THE NEXT RUN: $500, "4 sides past the gate" (as seller TREPS001 and TREPS006, $100 each; as buyer TREPS004 and TREPS005, $150 each)\n• WAITING ON THE GATE: $200, "2 sides" (TREPS002 and TREPS003 as seller)',
      ),
      s(
        'Scroll down: "By month", then the two "Commission lines" cards.',
        'There is no "GPU on buys by market" card: he only bought in Phoenix (it shows with 2 or more markets). "By month" lists his buys by the month they sold (Sep locally).\n• "Commission lines as buyer (2)": TREPS004 and TREPS005, Commission $150 each\n• "Commission lines as seller (4)": TREPS001, TREPS002, TREPS003 and TREPS006, Commission $100 each',
      ),
    ],
  },
  {
    id: "reps-commission-upload",
    tab: "Buyers & Sellers",
    title: "Commission upload button (admins)",
    scenarios: [],
    steps: [
      s("Open Buyers & Sellers.", 'A button "Import STOCK_DATA CSV (commissions)" at the top right, next to the year buttons.'),
      s(
        "(Optional, only with a real STOCK_DATA export.) Press it and pick the file.",
        'Toast "Import complete", e.g. "120 new, 3,400 updated (12 rows had no matching vehicle)." Negative buyer commissions (losses charged back) are loaded too.',
      ),
    ],
  },

  // ───────────────────────────── Buy Center ─────────────────────────────
  {
    id: "bc-board",
    tab: "Buy Center",
    title: "Buy Center board by person",
    scenarios: [],
    steps: [
      s(
        "Click Buy Center in the sidebar.",
        'A grey box starting "Where these numbers come from." and a card "By person" with the columns Person, Cars, GPU, GPU with pack, Pack, Regular, Fleet, Driveway, Commission. Under the table a line like "Named on 1,850 of 2,010 BC cars (92%)."',
      ),
      s("Read the end of the grey box.", 'It says who is held off the board (fewer than 3 cars), e.g. "(4 held off, 7 cars)", or "(nobody held off)".'),
      s(
        'Click a blue number in the Cars column. In the list, note the first row\'s Stock # and type it in the box "Find a car: VIN, stock # or dealer" under the title.',
        'A list named after that person, e.g. "MARIA LOPEZ: cars", opens. After typing, the line under the title reads e.g. "1 car matches "NFB79849"" and only that car is left.',
      ),
      s(
        "Look for James Onken.",
        'He is not in By person; the grey box names him ("left off: a manager on almost every Buy Center car, not a buyer"). His lines still count on Payroll (his name is in Payroll\'s By person).',
      ),
    ],
  },
  {
    id: "bc-person-page",
    tab: "Buy Center",
    title: "A Buy Center person's page",
    scenarios: ["payroll-run"],
    steps: [
      s(
        "Click any person's name on the Buy Center board.",
        'Tiles: CARS, GROSS, GPU, GPU WITH PACK, COMMISSION and a month-to-date tile such as "SEP MONTH TO DATE" (its small text ends e.g. "book\'s last sale 2026-09-30").',
      ),
      s(
        'Read the cards "By month (month the car sold)" and "Bonus ladder (reference only)".',
        'By month has the columns Month, Cars, Gross, GPU. The ladder has Month, Ladder-eligible cars, Ladder pays; the note says "15 cars = $500, 21 = $1,500, in a calendar month, fleet excluded."',
      ),
      s(
        `Create Payroll if needed. Then ${ADDR("/buy-center/TEST REP A")}.`,
        'Page "TEST REP A · 2026" with the note "Fewer than 3 Buy Center cars sold in 2026, so not on the board." In "Commission lines, every year", one line:\n• Stock # TPAYR005, Sale date —, Commission $200, Paid "due" (we have paid for the car, the line is not paid yet), Entered "upload"',
      ),
    ],
  },
  {
    id: "bc-add-remove-commission",
    tab: "Buy Center",
    title: "Typing a Buy Center commission in and removing it",
    scenarios: ["payroll-run"],
    steps: [
      s('Create Payroll if needed. On Buy Center press "Add a commission" (top right).', 'A box "Add a Buy Center commission" with the boxes "Car: VIN, stock # or last six", Person, Amount, "Paid on (leave blank if not paid yet)", "Note (optional)".'),
      s("Type TPAYR001 in the Car box and press Enter.", 'A grey line under it, e.g. "TESTPAYR000000001 · stock TPAYR001 · Wholesale · bought 2026-08-31 · not a Buy Center channel car".'),
      s("Replace it with xxxxxx and press Enter.", 'Red text "No car in the book matches that."'),
      s('Replace it with TPAYR006 and press Enter (the car is picked). Type Person TEST REP B, Amount 0 and press "Save commission".', 'Red text "Enter an amount other than zero."'),
      s('Change Amount to 50, type Note test and press "Save commission".', 'Toast "Commission saved" with "$50 for TEST REP B on TPAYR006."'),
      s(
        `Now ${ADDR("/buy-center/TEST REP B")}.`,
        'Under "Commission lines, every year", two lines for TPAYR006:\n• Commission $100, Paid "waiting", Entered "upload"\n• Commission $50, Entered e.g. "by hand: support@stockdata.local, 2026-11-10 · test", with a red "Remove" button at the right',
      ),
      s(
        'Press "Remove" on the $50 line and press OK in the browser box.',
        'The browser box asks "Remove this commission line? Only lines typed in by hand can be removed." After OK: toast "Commission line removed". The $100 line has no Remove button.',
      ),
    ],
  },

  // ───────────────────────────── Payroll ─────────────────────────────
  {
    id: "payroll-summary",
    tab: "Payroll",
    title: "Earned, paid, due and waiting per person",
    scenarios: ["payroll-run"],
    steps: [
      ONLY("Payroll (payroll-run)"),
      s(
        "Click Payroll in the sidebar.",
        'Tiles EARNED, PAID, DUE, WAITING and a "By person" table with the columns Person, Earned, Paid, Due, Waiting. (Earned = all commission; Paid = already paid; Due = its gate is met, not paid yet; Waiting = gate not met yet.)',
      ),
      s("Find TEST REP A in By person.", "Earned $950, Paid $300, Due $350, Waiting $300."),
      s("Find TEST REP B.", "Earned $500, Paid $200, Due $100, Waiting $200."),
    ],
  },
  {
    id: "payroll-wholesale-gate",
    tab: "Payroll",
    title: "Wholesale lane: delivered and the dealer paid",
    scenarios: ["payroll-run"],
    steps: [
      s(
        'Create Payroll if needed. On Payroll scroll down to "Pay run", click the round "Wholesale" pill and, under Include, "Everything outstanding".',
        'Right of the pills in grey: "Gate: delivered AND the buying dealer paid" (the gate is what must have happened before a commission is paid). Under Cycle: "Semi-monthly, the 1st and the 15th · this run covers …".',
      ),
      s(
        `Find the pay sheet cards titled TEST REP A and TEST REP B (press Ctrl+F and type TEST REP). Dates show as month/day/year and count back from ${TD}.`,
        "Lines (columns Stock, Role, Sold to, Delivered, Collected, Commission):\n• TEST REP A's sheet: TPAYR001, buyer, TEST DEALER PAYROLL, Delivered 9/15/26, Collected 9/20/26, $150.00\n• TEST REP B's sheet: TPAYR001, seller, TEST DEALER PAYROLL, Delivered 9/15/26, Collected 9/20/26, $100.00",
      ),
      s(
        'In the card "Waiting — earned, gate not met · …" press "Show" (right end of its title), then type TPAYR in its "Find a stock #, VIN or person" box.',
        'Beside the box e.g. "3 of 1,912 match". Lines (columns Stock, Person, Role, Waiting on, Commission):\n• TPAYR002, TEST REP A, buyer, "delivery + dealer payment", $150.00\n• TPAYR002, TEST REP B, seller, "delivery + dealer payment", $100.00\n• TPAYR003, TEST REP A, buyer, "dealer payment", $150.00',
      ),
      s(
        "Clear the find box. If the list is longer than 250, read the line under it.",
        'It says "Showing 250 of …" with a "Show all …" link. Press it: every line is listed and the link reads "Show the first 250".',
      ),
      s("Type TPAYR004 in the find box, then TPAYR007. Press Ctrl+F and look for both on the pay sheets too.", 'The find box says "0 of … match" for each, and neither is on a pay sheet: both were already paid.'),
    ],
  },
  {
    id: "payroll-bc-lane",
    tab: "Payroll",
    title: "Buy Center lane: we paid for the car",
    scenarios: ["payroll-run"],
    steps: [
      s('Create Payroll if needed. In "Pay run" click the round "Buy Center" pill.', 'Gate: "we paid for the vehicle". Cycle: "Biweekly, Wednesday to Tuesday, paid the Friday".'),
      s(
        "Find TEST REP A's pay sheet (Ctrl+F TEST REP A).",
        'One line (the columns here read Stock, Role, Bought from, We paid, Commission):\n• TPAYR005, buy center, TEST SELLER, 9/18/26 (12 days before the test date), $200.00\nThe car does not need to be sold.',
      ),
      s('In "Waiting — earned, gate not met" press "Show" and type TPAYR in its find box.', 'One line:\n• TPAYR006, TEST REP B, buy center, Waiting on "we have not paid for it yet", $100.00'),
      s('Click the "Retail" pill.', 'Gate: funded. No TPAYR car is on it (none has a RETAIL GROSS). If the book has no retail cars yet, a grey note says "The book has no retail data yet: no car has a RETAIL GROSS from the Stock Data upload, so there is nothing to pay in this lane." The Retail run itself is tested in "Retail run: funded, sale paid date, waiting".'),
    ],
  },
  {
    id: "payroll-pay-date",
    tab: "Payroll",
    title: "Pay date, this period only, weekend paydays",
    scenarios: ["payroll-run"],
    steps: [
      s(
        'In "Pay run" click "Wholesale". Under "Pay date", click one of the small blue dates under the date box (e.g. 11/16/26).',
        'The run reloads and the Cycle line ends with that run\'s window, e.g. "this run covers 11/1/26 to 11/14/26".',
      ),
      s(
        'Under Include, click "This period only"; then click "Everything outstanding".',
        'This period only keeps just the lines whose gate cleared inside that window (or says "Nothing eligible."); Everything outstanding brings the rest back.',
      ),
      s(
        "In the Pay date box type a 1st or 15th that falls on a weekend: 11/15/2026 (a Sunday).",
        'The Cycle line adds "· scheduled Sunday 11/15/26, paid Monday 11/16/26": a weekend payday moves to the Monday after (marked "Working assumption" in the note under it).',
      ),
      s("Type a date that is not a payday: 11/10/2026.", 'The Cycle line adds "11/10/26 is not a scheduled payday (window of …)".'),
    ],
  },
  {
    id: "payroll-bonus-chargeback",
    tab: "Payroll",
    title: "Bonus and chargeback on a pay sheet",
    scenarios: ["payroll-run"],
    steps: [
      s(
        'Create Payroll if needed. In "Pay run" pick Wholesale and Everything outstanding. On TEST REP A\'s sheet ("Pays this period · $150.00" at its bottom right), in the Bonus row type 200 in the small box (grey hint "500.00"), leave "What the bonus is for" empty and press "+ Add bonus".',
        'A red toast "Say what the bonus is for — it prints on the sheet". Nothing is added.',
      ),
      s('Type "test bonus" in the reason box and press "+ Add bonus" again.', 'A green "bonus" line "test bonus" $200.00 on the sheet; "Pays this period · $350.00". The RUN TOTAL tile goes up $200 and says "includes bonus".'),
      s(
        'In the Chargeback row (money taken back for a car he was already paid on) type TPAYR004 in "Stock # or VIN", 50 in Amount, leave "Why (required)" empty and press "+ Charge it back".',
        'Red text under it: "Say why — it is required and prints on the sheet."',
      ),
      s('Type "test chargeback" in Why and press "+ Charge it back".', 'A red "chargeback" line "test chargeback" -$50.00 (TPAYR004 was paid 8/16/26, 45 days before the test date); "Pays this period · $300.00".'),
      s('Try a chargeback on TPAYR002 (amount 50, why "test").', 'Red text: "TEST REP A has never been paid on that car, so it can\'t be charged back. If the commission hasn\'t gone out, pull it instead."'),
      s('Click the small blue "remove" on the bonus line and on the chargeback line.', 'TEST REP A\'s sheet is back to "Pays this period · $150.00".'),
    ],
  },
  {
    id: "payroll-buyback-suggestion",
    tab: "Payroll",
    title: "$100 buyback chargeback suggestion: take it or waive",
    scenarios: ["payroll-run"],
    steps: [
      s(
        `Create Payroll if needed. In "Pay run" pick Wholesale and find the card "$100 buyback chargebacks — suggested" (a buyback = we took a car back after the dealer paid, so the seller's $100 flat comes back off his pay). Dates count back from ${TD}.`,
        'One row:\n• Seller: TEST REP B\n• Buyback: TPAYR007BB\n• Original: TPAYR007 "flat paid 8/26/26"\n• Back from: TEST DEALER PAYROLL\n• Bought back: 9/23/26 (7 days before)\n• Resold: "not resold yet"\n• Amount: -$100.00\nand the blue words "Take it" / "Waive".',
      ),
      s('Click "Take it".', 'The row says "on the sheet" with "undo". TEST REP B\'s sheet has a red "buyback" line -$100.00 and "Pays this period · $0.00".'),
      s('Click "undo".', "Back to Take it / Waive; TEST REP B's sheet is $100.00 again."),
      s(
        'Click "Waive". In the browser box type "test waive" and press OK.',
        'The box asks "Waive the -$100.00 buyback chargeback on TPAYR007BB for TEST REP B? Say why (optional):". After OK the row says "waived" (moving your mouse over it shows the reason) with "undo"; nothing comes off the sheet.',
      ),
      s('Click "undo".', "Take it / Waive again: it is only suggested."),
    ],
  },
  {
    id: "payroll-payment-details-close",
    tab: "Payroll",
    title: "Payment details, print / CSV / copy, and Close the run",
    scenarios: ["payroll-run"],
    steps: [
      s(
        `Read first: closing a run marks EVERY due line in that lane as paid, real local lines included. So: in "Pay run" pick "Buy Center" and "This period only", then type pay dates (Fridays) in the Pay date box until the Cycle line "this run covers … to …" includes the day 12 days before ${TD} (2026-09-18 locally: when we paid for TPAYR005). If any sheet other than TEST REP A appears, mark this case Skipped.`,
        "The run shows only TEST REP A's sheet, with one line: TPAYR005, $200.00.",
      ),
      s('Leave "How they\'re paid" (grey row at the bottom of the sheet) on "— pick —" and press "Close the run" (dark button in the card under the sheets).', 'A red toast "The run can\'t close yet" with "1 pay sheet is missing payment details."; a red line "TEST REP A: how they\'re paid".'),
      s(
        'Set "How they\'re paid" to Check; type a Check number (e.g. 30412), a "Date written", and pick an account in "From which account" (the list comes from the Accounts tab; if it is empty, mark this case Blocked).',
        'The text under the sheet reads "1099: a check gets written." and no longer says "Missing before the run can close".',
      ),
      s('Press "Print / save all sheets", then "Export CSV", then "Copy as text".', 'A print window with TEST REP A\'s sheet; toasts "Copied" with "The run is on the clipboard as CSV." and then "The run is on the clipboard as text."'),
      s('Press "Close the run", then "Close the run" again in the box that opens.', 'Toast "Run closed", e.g. "1 pay sheets, $200.00. 1 commission lines stamped paid 9/25/26."'),
      s("Reload the page (F5).", "By person: TEST REP A Paid $500, Due $150. TPAYR005 is no longer on the Buy Center run."),
      s(
        'In the card "Runs already paid", open the drop-down "Look back at a run already paid…" and pick the pay date you closed (it ends "· closed here").',
        'TEST REP A\'s sheet with the TPAYR005 line and e.g. "Check 30412 · 9/25/26 · Operating ****1234"; the note starts "Car lines come from the commission paid dates; bonuses, chargebacks and payment details come from the run closed in Stock Data." "Copy this run as text" gives a toast "Copied".',
      ),
    ],
  },
  {
    id: "payroll-past-runs",
    tab: "Payroll",
    title: "Runs already paid: lookback",
    scenarios: [],
    steps: [
      s('On Payroll scroll to the card "Runs already paid".', 'A table with the columns Paid, Lines, Paid out, Closed in Stock Data; at the top right the drop-downs "Look back at a run already paid…" and "Last 24 paid dates" (also "Last 60" and "All").'),
      s("Click an older date in the table (blue, e.g. 9/1/26).", 'Its people and car lines, rebuilt from the commission paid dates, with the note that bonuses and chargebacks paid outside Stock Data are not in the book. "Back to the list" returns to the table.'),
    ],
  },

  // ───────────────────────────── Recon ─────────────────────────────
  {
    id: "recon-tiles-market",
    tab: "Recon",
    title: "Recon tiles and the market picker",
    scenarios: [],
    steps: [
      s(
        "Click Recon in the sidebar (recon = reconditioning work on a car before it is sold).",
        'Tiles SPENT, WHOLESALE, RETAIL, CARS TOUCHED (e.g. "$410 a car"). Then sections: "When the vendors were paid", "Recon by month" (both open), "What the money went on", "Vendors" (Spent, Paid, Not paid), "Heaviest cars" (closed: click a heading to open it), and "Every recon line".',
      ),
      s('Click the market buttons at the top right one by one: Phoenix, Dallas, Other, then "All markets".', "The picked button turns dark and every number changes with the market; SPENT for All markets equals Phoenix + Dallas + Other."),
      s(
        'Click the CARS TOUCHED tile. Then type ZZZZ in the box "Find a car: VIN, stock # or dealer" under the title.',
        'A list "Cars with a recon line", most recon first, with the columns Sold to, Recon, Total cost and Gross. With ZZZZ the line under the title reads "0 cars match "ZZZZ"" and the table is empty.',
      ),
    ],
  },
  {
    id: "recon-narrow-lines",
    tab: "Recon",
    title: "Clicking a month, vendor, kind of work or run narrows the lines",
    scenarios: [],
    steps: [
      s('In "Recon by month", click a month\'s row (e.g. 2026-09).', 'The page scrolls to "Every recon line", which now shows only that month, with a grey chip "Month: 2026-09" above the table.'),
      s(
        'Scroll up, click the heading "Vendors" to open it and click a vendor\'s row.',
        'The chip now reads e.g. "Vendor: ABC DETAIL": a click elsewhere on the page replaces the earlier filter (it does not add to it). The small x on a chip clears it; "Clear filters" clears everything.',
      ),
      s(
        'Use the three drop-downs above the lines: "Wholesale and retail" (pick Wholesale PDI or Retail PDI), "Paid and not paid" (Vendor paid / Not paid) and "Sheet and Fleet Command" (Sheet only / Fleet Command only).',
        'Each narrows the table and they combine with each other and with a chip. The count line reads e.g. "1,204 lines on 830 cars, $492,310"; 100 lines a page with Previous / Next.',
      ),
    ],
  },
  {
    id: "recon-fc-lines",
    tab: "Recon",
    title: "Fleet Command recon jobs, with approved / paid / check number",
    scenarios: ["fc-costs"],
    steps: [
      s('Create Fleet Command costs. Open Fleet Command and press "Pull now".', 'Toast "Pulled from Fleet Command".'),
      s(
        `Open Recon. In "Every recon line" type TEST VENDOR DETAIL in the search box (grey hint "Stock #, VIN, vendor, check, invoice…"). ("Vendors" only lists the top vendors by spend, so use the search.) Dates count back from ${TD}.`,
        'Two lines:\n• Stock TFCCO001 tagged FC, Amount $300, Check TEST1001, Vendor paid 2026-09-24 (6 days before)\n• Stock TFCCO002 tagged FC, Amount $250, Vendor paid "not paid" in red (Fleet Command wins over the sheet for this car\'s recon)',
      ),
      s("Replace the search with TEST VENDOR MECH.", 'Two lines on TFCCO001:\n• Amount $400, Vendor paid "not paid" in red\n• Amount $100, tagged RETAIL, Vendor paid "not paid" in red'),
      s('Set the third drop-down to "Sheet only" and search TEST SHEET VENDOR.', 'No lines: the sheet\'s $200 PDI line on TFCCO002 is set aside (kept, not counted) because Fleet Command has that car\'s recon.'),
      s('Press "Clear filters" and search TFCCO001.', 'The count line reads "3 lines on 1 cars, $800".'),
      s(
        'Scroll up, make sure "All markets" is picked, click the CARS TOUCHED tile and type TFCCO001 in the box "Find a car: VIN, stock # or dealer".',
        'The line under the title reads "1 car matches "TFCCO001"". One row: TESTFCCO000000001, Stock # TFCCO001, Recon $800.',
      ),
    ],
  },
  {
    id: "export-sheet-round-trip",
    tab: "Recon",
    title: "Export a sheet, upload it again, and who may export",
    scenarios: ["fc-costs"],
    steps: [
      s('Create Fleet Command costs. Open Fleet Command and press "Pull now".', 'Toast "Pulled from Fleet Command".'),
      s(
        "Open Recon (signed in as Tech Support). Look at the buttons at the top right.",
        'Beside "Import PDI" and "Import RETAIL_PDI" there are two more: "Export PDI" and "Export RETAIL_PDI". Every tab with an Import button has a matching Export button (Vehicles, Buyers & Sellers, Buy Center, Recon, Transport, Dealers, Dealer to Dealer, Titles, Accounts, Rules & Data Check).',
      ),
      s(
        'Press "Export PDI" and open the downloaded file PDI.csv in Excel.',
        'Toast "PDI exported" with the number of rows. The headings, left to right:\n• STOCK, VIN, DATE, VENDOR, INVOICE #, RECON, AMOUNT, CHECK #, PAID DATE, SOURCE\nFind TFCCO001 and TFCCO002:\n• TFCCO001, TEST VENDOR DETAIL, AMOUNT 300.00, CHECK # TEST1001, SOURCE FLEET COMMAND\n• TFCCO002, TEST SHEET VENDOR, AMOUNT 200.00, SOURCE empty (the sheet\'s own line)',
      ),
      s(
        'Close Excel without saving. Press "Import PDI" and choose that same PDI.csv. Then in "Every recon line" search TFCCO001.',
        'Toast "Import complete". The count line still reads "3 lines on 1 cars, $800": the Fleet Command lines were skipped, not added twice.',
      ),
      s('Search TEST SHEET VENDOR with the third drop-down on "Sheet only".', "Still no lines: the $200 line is set aside again, because Fleet Command has that car's recon."),
      s(
        'In the sidebar box switch to "Full admin — Dev Admin" and open Recon.',
        'Only "Import PDI" and "Import RETAIL_PDI". No Export buttons: nobody but Tech Support can export until it is given.',
      ),
      s(
        'Switch back to Tech Support. Open Settings > Access. Under the Recon heading find the row "Export the recon sheets", tick it in the Full admin column and save with the reason "Test of exports".',
        'The Full admin column is ticked on that row. The other Export rows (e.g. "Export STOCK_DATA", "Export the D2D sheet") are still ticked only for Tech Support.',
      ),
      s('Switch to "Full admin — Dev Admin" and open Recon.', 'Now "Export PDI" and "Export RETAIL_PDI" are there. Transport still has no Export buttons.'),
      s(
        'Switch back to Tech Support. In Settings > Access untick "Export the recon sheets" for Full admin again (reason "Test of exports done"). Then open Activity > Change log.',
        'The take-away warning (type the word) says "This takes away access that people have now. Read who is affected before you go on." and "This changes people\'s access, not cars" (nothing about linked cars). In the change log the newest rows include "Exported PDI" (tab Exports, by you) with the number of rows, and exactly two "Changed access" rows, each with its reason. Opening a tick box\'s preview is not a change and is not listed.',
      ),
    ],
  },

  // ───────────────────────────── Transport ─────────────────────────────
  {
    id: "transport-legs",
    tab: "Transport",
    title: "Inbound, outbound and kicked kept apart",
    scenarios: [],
    steps: [
      s(
        "Click Transport in the sidebar.",
        'Tiles INBOUND, OUTBOUND, KICKED, ALL TRANSPORT, each like "2,310 loads · $420 each", split by market, with blue "See the loads". Then "When the haulers were paid", "Each leg, month by month", "Haulers" (Spent, Paid, Not paid), "Lanes", "Kicked transport: what the unwinds cost" (only when there are kicked loads), and "Every load".',
      ),
      s("Click the market buttons at the top right: Phoenix, Dallas, Other, All markets.", "Every number follows the market."),
      s(
        'Click a month row in "Each leg, month by month". Then click the heading "Haulers" to open it and click a hauler; then open "Lanes" and click a lane.',
        '"Every load" narrows each time, with a grey chip (Month, then Vendor, then What; each click replaces the last). "Clear filters" brings everything back.',
      ),
      s('Click "See the loads" on the KICKED tile.', 'Every load shows only kicked loads (Leg column "Kicked" in red, Leg drop-down on "Kicked").'),
    ],
  },
  {
    id: "transport-fc-lines",
    tab: "Transport",
    title: "Fleet Command transport, and the transport kept from before a kick",
    scenarios: ["fc-costs"],
    steps: [
      s(
        'Create Fleet Command costs, open Fleet Command and press "Pull now". Open Transport and in "Every load" type TEST TRANSPORT IN in the search box.',
        "Two Inbound loads tagged FC (columns Stock, Amount):\n• TFCCO001, $450\n• TFCCO002, $350",
      ),
      s("Replace the search with TEST TRANSPORT OUT.", "Two Outbound loads:\n• TFCCO001, $275\n• TFCCO002, $225"),
      s(
        'Replace the search with TFCCO002 and set the Leg drop-down ("Every leg") to Kicked.',
        "TFCCO002's transport from before its kick (columns Hauler, Amount):\n• TEST TRANSPORT KICK IN, $300\n• TEST TRANSPORT KICK OUT, $200",
      ),
      s('Click the heading "Kicked transport: what the unwinds cost" to open it and type TFCCO002 in its own search box.', "The same two loads, $500 together."),
    ],
  },

  // ───────────────────────────── Dealers ─────────────────────────────
  {
    id: "dealers-tiles",
    tab: "Dealers",
    title: "Dealers owing, fully exposed, over 30 days",
    scenarios: ["owed-exposed"],
    steps: [
      s(
        `${CREATE("Dealers owing us")} Then read the Dealers rows of the "Before and now: Dealers owing us" box.`,
        "Change column:\n• Dealers owing amount +$35,300\n• Dealers owing vehicles +3\n• Fully exposed vehicles +1\n• Fully exposed amount +$13,000\n• Over 30 days vehicles +2\n• Over 30 days amount +$22,300\n• Dealers in the book +2",
      ),
      s(
        'Click Dealers in the sidebar and find TEST DEALER 1 in the "By dealer" table.',
        "Its row: Bought 3, Owes on 2, Owed $25,500, Exposed $13,000, Oldest 45d, Chase notes 1 (a chase note is Michelle's note on chasing the payment).",
      ),
      s("Find TEST DEALER 2.", "Its row: Bought 1, Owes on 1, Owed $9,800, Exposed —, Oldest 35d."),
      s(
        'Click the OVER 30 DAYS tile. In the list "Owed more than 30 days", type TOWED in the box "Find a car: VIN, stock # or dealer" under the title.',
        'The line under the title starts "2 of" and says the cars "match "TOWED"". Two cars (columns Stock #, Dealer, Days):\n• TOWED001, TEST DEALER 1, 45\n• TOWED004, TEST DEALER 2, 35',
      ),
      s(
        'Close it, click the FULLY EXPOSED tile ("Car and title gone, still not paid") and type TOWED in its "Find a car" box.',
        "Only TOWED002 (delivered, title gone), its row shaded pink. Not TOWED001.",
      ),
      s(
        "Replace TOWED in the box with TEST DEALER 1.",
        'The box also searches the Dealer column: TOWED002 is still the only row (its dealer is TEST DEALER 1), and the line under the title starts "1 of".',
      ),
    ],
  },
  {
    id: "dealers-search-detail",
    tab: "Dealers",
    title: "Find a dealer and the dealer's page",
    scenarios: ["owed-exposed"],
    steps: [
      s(
        'Create Dealers owing us if needed. On Dealers type TEST DEALER in the "Find a dealer" box (right end of the "By dealer" title). Then replace it with ZZZZ.',
        'TEST DEALER 1 and TEST DEALER 2 (plus any other TEST DEALER from other created scenarios). With ZZZZ: "No dealer in the book matches that."',
      ),
      s(
        "Clear the box and click the blue name TEST DEALER 1.",
        'Heading TEST DEALER 1, and under it "3 bought · GPU $1,883 · days owed counted to 2026-09-30" (the test date). Tiles:\n• OWES ON 2, $25,500\n• OVER 30 DAYS 1, $12,500\n• CAR AND TITLE GONE 1, "$13,000 · no leverage left"\n• OLDEST 45d\n• ALL TIME 3, "$36,500 revenue"',
      ),
      s(
        'Read the table "Owed (2)".',
        'Two cars (columns Stock #, Days, Owed, Car delivered, Title):\n• TOWED001: Days 45, Owed $12,500, Car delivered "not delivered"; under it a row "CHASE TEST: promised a check Friday"\n• TOWED002: Days 20, Owed $13,000, Car delivered 2026-09-15 in red, Title Clear; row shaded\nTotal row: "2 vehicles", "45d oldest", $25,500, "1 of them, $13,000, car and title both gone". TOWED003 (paid) is not listed.',
      ),
      s('Click "← Dealers" at the top left.', "Back on Dealers."),
    ],
  },
  {
    id: "dealers-statement",
    tab: "Dealers",
    title: "Send a statement under three billing rules",
    scenarios: ["owed-exposed"],
    steps: [
      s(
        'Create Dealers owing us if needed. Open TEST DEALER 1 (Dealers, click the name) and scroll to "Send a statement".',
        'Three rows under "What to bill for" (columns Vehicles, Total), each with "Email text" and "Copy as text":\n• Delivered and title sent: 1, $13,000\n• Delivered: 1, $13,000\n• Everything sold: 2, $25,500',
      ),
      s('Press "Copy as text" on Delivered and title sent, and paste into Notepad.', 'Toast "Statement copied" with "Delivered and title sent: paste it anywhere. It includes the chase notes." The pasted text lists TOWED002 only, total $13,000.'),
      s(
        'Press "Email text" on Everything sold.',
        'A box: "Subject: Outstanding balance — TEST DEALER 1 — $25,500.00 (everything sold)", with TOWED001 and TOWED002 in the text. The chase note is NOT in it (Email text leaves chase notes out). Under it: "Paste this into your own email to the dealer. Stock Data does not send it."',
      ),
    ],
  },
  {
    id: "dealers-chase-notes",
    tab: "Dealers",
    title: "Michelle's chase notes (CHECK_STATUS)",
    scenarios: ["owed-exposed"],
    steps: [
      s("Create Dealers owing us if needed. On Dealers find TEST DEALER 1 in By dealer.", "Its Chase notes column says 1."),
      s(
        'Scroll to the card "Michelle\'s chase notes (CHECK_STATUS)".',
        'Either a line like "1 notes from the upload of 11/10/2026, 2:15 PM by support@stockdata.local. …" or "No CHECK_STATUS file has been uploaded. Use Import CHECK_STATUS above; each upload replaces the last."',
      ),
      s(
        '(Optional, only with a real CHECK_STATUS file.) Press "Import CHECK_STATUS" (top right) and pick it.',
        'Toast "Import complete", e.g. "212 chase notes loaded from 230 rows (205 match a car in the book, 160 on cars still owed), replacing the 1 from the last upload."',
      ),
    ],
  },

  // ───────────────────────────── Dealer to Dealer ─────────────────────────────
  {
    id: "d2d-tiles",
    tab: "Dealer to Dealer",
    title: "D2D tiles and where the money comes from",
    scenarios: ["d2d-unwind"],
    steps: [
      s(
        `${CREATE("D2D deals and an unwind (d2d-unwind)")} Then read the Dealer to Dealer rows of its "Before and now" box. (D2D = we move one dealer's car to another dealer and earn fees; an unwind = a deal reversed.)`,
        "Change column:\n• Deals +3\n• Unwound +1\n• Gross +$1,150\n• Net +$975\n• Value moved +$56,000\n• Sale fees +$800\n• Buy fees +$950\n• Losing deals +1",
      ),
      s(
        'Click Dealer to Dealer in the sidebar (the "All deals" pill is picked). On the DEALS tile click "See the deals"; type TD2DU in the box "Find a deal: VIN, stock #, dealer or rep" under the title.',
        'A list "Every dealer-to-dealer deal"; the line under the title starts "3 of" and says the deals "match "TD2DU"". The rows are TD2DU001, TD2DU002 and TD2DU003 (TD2DU003 tagged UNWOUND). TD2DU003BB is not in it.',
      ),
      s("Close it and click the LOSING DEALS tile.", 'A list "Losing deals" with one deal:\n• TD2DU002: Gross -$150 (fees $200 + $250, less goodwill $600), Net -$195'),
      s('Read the card "Where the money comes from".', "Lines Sale fees, Buy fees, Transport margin, Goodwill and Pack ($0). Sale fees + Buy fees + Transport margin − Goodwill = the GROSS tile."),
    ],
  },
  {
    id: "d2d-periods-grouping-pct",
    tab: "Dealer to Dealer",
    title: "All / year to date / month to date, grouping, the % picker",
    scenarios: ["d2d-unwind"],
    steps: [
      s(
        `Create D2D deals and an unwind if needed. Click the round pills "All deals", "Year to date", "Month to date" (under the heading) in turn. Dates count back from ${TD}.`,
        'Every tile follows the period; the grey line beside the pills ends "(as of 2026-09-30, by sale date)". Year to date includes all three test deals (sold 8 to 20 days before the test date); Month to date includes only those sold in the test date\'s month.',
      ),
      s(
        'Click "All deals". In the card "Grouped", click the pills By month, Buying dealer and Selling dealer.',
        'The table regroups (columns Deals, Value moved, Fees, Gross, Net, Not collected); under it "Unwinds are left out here, as in every figure above." With Selling dealer: TEST D2D DEALER A has 3 deals.',
      ),
      s(
        'In "Who gets paid, and on what" read the rep table (the rate is 10% by default).',
        "Two rows:\n• TEST REP A: Brought in 3, Fees earned on $800, Commission $80, At 10% $80, Not yet run $80\n• TEST REP B: Sold 3, Fees earned on $950, Commission $95, At 10% $95, Not yet run $95",
      ),
      s(
        'Click the "15%" pill under "Commission rate on a fee". Then reload the page (F5).',
        'The "At 15%" column shows:\n• TEST REP A: $120 (+$40)\n• TEST REP B: $143 (+$48)\nAfter the reload it is back to 10%: nothing is saved.',
      ),
    ],
  },
  {
    id: "d2d-by-dealer-unwind",
    tab: "Dealer to Dealer",
    title: "By dealer with loss ratio, and an unwind matched to its deal",
    scenarios: ["d2d-unwind"],
    steps: [
      s(
        'Create D2D deals and an unwind if needed. Scroll to "By dealer, and the loss ratio" and type TEST D2D DEALER in its box "Find a dealer or car: name, VIN or stock #" (loss ratio = the share of a dealer\'s deals that lost money).',
        'Beside the box a grey line says how many dealers match "TEST D2D DEALER". Among the rows:\n• TEST D2D DEALER C: Sold to 1, Goodwill -$600, Losing deals 1, Loss ratio 100%\n• TEST D2D DEALER B: Sold to 2, Loss ratio "clean" (green)',
      ),
      s(
        "Replace the text in the box with TD2DU002.",
        "The box also finds a dealer by one of its deals: the rows left are the two dealers on deal TD2DU002, TEST D2D DEALER A (it came from them) and TEST D2D DEALER C (sold to). Click TEST D2D DEALER C: its list of deals opens with TD2DU002.",
      ),
      s('Scroll to the card "Unwinds" (its title ends with the number of unwinds, e.g. "Unwinds · 1").', 'Its text explains an unwind is a "reversal, not a loss"; the table lists TD2DU003BB tagged UNWIND.'),
      s(
        `In the "Every deal" card (Ctrl+F TD2DU003) click TD2DU003 (tagged UNWOUND). Dates count back from ${TD}.`,
        'The deal page, card "Worked out":\n• Sale fee $300\n• Buy fee $300\n• Transport margin (the dealer collected) $0\n• Goodwill $0\n• Gross $600\n• "Commission, brought in (TEST REP A), 10% of the sale fee" -$30\n• "Commission, sold by (TEST REP B), 10% of the buy fee" -$30\n• Net $540\nUnder it: "Value moved $16,000 … Collected 2026-09-15. Unwound by TD2DU003BB."',
      ),
      s('Go back and click TD2DU003BB in the Unwinds card.', 'Under its heading: "· an unwind: a reversal, not a loss, and left out of the D2D totals"; below the figures "Reverses TD2DU003."'),
    ],
  },
  {
    id: "d2d-add-edit-deal",
    tab: "Dealer to Dealer",
    title: "Add a deal and edit it",
    scenarios: [],
    steps: [
      s(
        'On Dealer to Dealer press "Add Deal" (dark button, top right).',
        'Page "New D2D Deal" with boxes VIN, Stock #, Year, Make, Model, Vehicle price, From (dealer we took it from), Sold to (dealer we sold it to), Brought in by, Sold by, Enter date, Sale date, Sale fee, Buy fee, Transport charged, Transport margin, Goodwill, Collected (sale paid date), the commissions and their paid dates, Gross as typed, Net as typed.',
      ),
      s('Leave VIN empty and press "Create deal" (bottom).', 'Red text "VIN is required" under the VIN box.'),
      s(
        'Type VIN TESTD2DA000000001, Stock # TD2DA001, From TEST D2D DEALER X, Sold to TEST D2D DEALER Y, Sale fee 300, Buy fee 400, Sale date today. Press "Create deal".',
        'Toast "Deal created"; the deal page shows Gross $700, the two commission lines -$30 ("…10% of the sale fee") and -$40 ("…10% of the buy fee"), Net $630.',
      ),
      s('On the deal page type 100 in Goodwill and press "Save changes".', 'Toast "Deal updated" (it stays on screen a few seconds; the page does not reload); the figures above refresh to Gross $600 and Net $530.'),
      s(
        'Press "Save changes" again without changing anything.',
        'Toast "Nothing changed".',
      ),
      s(
        'Pick a date in "Collected (sale paid date)" (today) and press "Save changes".',
        'Toast "Deal updated"; the box shows today (also after F5), and the line under the worked-out figures ends "Collected" followed by today\'s date.',
      ),
      s(
        'Empty the "Collected (sale paid date)" box (click it and press Delete on the month, day and year) and press "Save changes".',
        'Toast "Deal updated"; the box is still empty (also after F5) and that line ends "Not collected yet." (an emptied box used to be ignored). There is no delete button for a deal; the red "Clear all test data" on this Testing page removes this one (it clears every D2D deal whose VIN starts with TEST or whose stock # starts with TD2D).',
      ),
    ],
  },
  {
    id: "d2d-data-check",
    tab: "Dealer to Dealer",
    title: "D2D's own data check",
    scenarios: ["d2d-unwind"],
    steps: [
      s(
        'Create D2D deals and an unwind if needed. Scroll to the bottom card "Data check: the D2D book against itself".',
        "Lines, each with a green or amber count badge on the left: Gross = sale fee + buy fee + transport margin − goodwill; Net = gross − both commissions; Commission is 10% of its own fee; Deals with no sale fee; Deals with no dealer we took the car from; Unwinds that do not match a deal; No pack on any of them.",
      ),
      s('Read "Unwinds that do not match a deal".', 'TD2DU003BB is not named there: it matches TD2DU003. (With no other unmatched unwind it says "Every unwind finds the deal it reverses, with the dealers swapped.")'),
    ],
  },

  // ───────────────────────────── Titles ─────────────────────────────
  {
    id: "titles-tiles",
    tab: "Titles",
    title: "Paid for with no title, sold and owed, unsold, inbound",
    scenarios: ["titles-driveway"],
    steps: [
      s(
        "Create Titles and driveway (titles-driveway). Click Titles in the sidebar.",
        'Tiles PAID FOR, NO TITLE (e.g. "$1,204,500 at cost"), SOLD AND STILL OWED (e.g. "$310,000 owed to us"), UNSOLD (e.g. "$890,000 at cost"), INBOUND (e.g. "4 at the auction · 9 in the post"); then a box "Three states, and only a person can declare the last one."',
      ),
      s(
        `Click the PAID FOR, NO TITLE tile. In the list "Paid for and no title in house", type TTITL in the box "Find a car: VIN, stock #, bought from or sold to" under the title. Dates count back from ${TD}.`,
        'It includes:\n• TTITL001: Status unsold, At stake $9,000, We paid 2026-08-23 (38 days before), Title "no notice" in red\n• TTITL002\nNot TTITL003 (title Clear, in house).',
      ),
      s('Close it, click the UNSOLD tile and type TTITL in its "Find a car" box.', "Includes TTITL001 and TTITL004."),
      s('Close it and click INBOUND ("Title inbound: somebody has told us it is coming").', 'Includes (Title column):\n• TTITL002: "in the post 2026-09-21"\n• TTITL004: "at the auction 2026-09-27"'),
    ],
  },
  {
    id: "titles-in-post-certificates",
    tab: "Titles",
    title: "In the post, at the auction, certificates held",
    scenarios: ["titles-driveway"],
    steps: [
      s(
        `Create Titles and driveway if needed. On Titles find the card starting "In the post ·". Dates count back from ${TD}.`,
        'TTITL002, its row pink (over 7 days):\n• Shipped: 2026-09-21 (9 days before)\n• Days: 9\n• From: TEST AUCTION\n• Addressed to: PHOENIX\n• Tracking: 1ZTEST0000000002\n• Status: "sold · owed"\n• Sold to: TEST DEALER TITLES\n• Owed: $14,000',
      ),
      s('In the card starting "Inbound ·" above it, find the table "Sitting at the auction".', 'TTITL004: Since 2026-09-27 (3 days before), Days 3, Who has it "TEST AUCTION  TEST AUCTION DALLAS", Status unsold.'),
      s('In the card "Certificates of title held", click the ON FILE tile and type TTITL003 in the list\x27s "Find a car" box.', 'TTITL003 with Title "in house · A123450003" and Status "sold · paid". It is on no chase list: sold, paid and title sent.'),
    ],
  },
  {
    id: "titles-find-edit",
    tab: "Titles",
    title: "Find a vehicle and set its title",
    scenarios: ["titles-driveway"],
    steps: [
      s(
        'Create Titles and driveway if needed. In the card "Find a vehicle" type TTITL001 in the box "VIN or stock #" and press "Search". Then try ZZZZZZ.',
        'TESTTITL000000001 is listed. ZZZZZZ gives "No matches."',
      ),
      s(
        "Search TTITL001 again and click its VIN.",
        'A page with the card "Title information": Title status, Title number, Title state, Title sent to the dealer (mark sent), Title shipped to us (in the post), Title in house (mark received), Title notes; buttons "Save changes" and "Back".',
      ),
      s(
        'Set Title status to In House, Title number TEST123, Title state "AZ — Arizona", "Title in house (mark received)" to the test date, type a note, and press "Save changes".',
        'Toast "Title info saved".',
      ),
      s(
        'Go back to Titles, click PAID FOR, NO TITLE and type TTITL001 in the list\x27s "Find a car" box.',
        'TTITL001 has left that list: the line under the title reads "0 cars match "TTITL001"". (It now also shows under "Title numbers that will not look up" in Certificates, because TEST123 is not an Arizona number: A plus nine digits. That is expected.)',
      ),
    ],
  },
  {
    id: "titles-mark-sent-exposed",
    tab: "Titles",
    title: "The title-sent date decides fully exposed",
    scenarios: ["owed-exposed"],
    steps: [
      s(
        "Create Dealers owing us if needed. Open Dealers and write down the FULLY EXPOSED tile (its amount and, in its small text, the number of vehicles).",
        "TEST DEALER 1's Exposed column is $13,000 (TOWED002: delivered, title sent, not paid).",
      ),
      s(
        'Open Titles, type TOWED002 in "Find a vehicle", press Search and click the VIN. Empty the box "Title sent to the dealer (mark sent)" (click into it and delete the month, day and year) and press "Save changes".',
        'Toast "Title info saved" and the box stays empty. Reload the page (F5): the box is still empty, so the saved date was removed.',
      ),
      s("Open Dealers again.", "FULLY EXPOSED has dropped by 1 vehicle and $13,000; TEST DEALER 1's Exposed shows —."),
      s(`Open TOWED002's title page again, set "Title sent to the dealer" back to 10 days before ${TD} (2026-09-20 locally) and save.`, "On Dealers, FULLY EXPOSED is back up by TOWED002."),
    ],
  },
  {
    id: "titles-driveway",
    tab: "Titles",
    title: "The driveway register",
    scenarios: ["titles-driveway"],
    steps: [
      s(
        'Create Titles and driveway if needed. On Titles scroll to "Driveway: the register, and what the book says about it". (Driveway deals are Buy Center cars the dealer collects from the seller\'s driveway; the register is the sheet that tracks them.)',
        "Tiles ON THE REGISTER, STILL STANDING, GONE, REGISTER NOT TICKED, PAID FOR AND STILL HERE, TAGGED IN THE BOOK, TICKED, NO DELIVERY DATE.",
      ),
      s(
        `Read the table "Not picked up" in that card (Ctrl+F TTITL). Dates count back from ${TD}.`,
        'Two rows:\n• TTITL005: Vehicle 2018 Nissan Altima, To TEST DEALER TITLES, State AZ, Seller TEST REP A, Sale $9,000, Dealer paid "not yet", Standing 10d\n• a row whose Stock # reads "not in the book" in red: Vehicle 2015 Kia Optima, Seller TEST REP B, Standing 9d',
      ),
      s('Read "Gone, but still open on the register".', "TTITL006: Vehicle 2017 Ford Fusion, Book delivery 2026-09-16 (14 days before the test date)."),
      s('In the next card, "The register against the book (joined on VIN)", read "On the register, no such VIN in the book".', "It names the 2015 Kia Optima."),
      s(
        'Read "Who sells driveway, and how fast they move".',
        "Rows (columns Seller, Deals, Still standing):\n• TEST REP A: 2, 1\n• TEST REP B: 1, 1\nA Gross column is shown (full admins and Tech Support only).",
      ),
    ],
  },
  {
    id: "titles-imports",
    tab: "Titles",
    title: "Title and driveway uploads are there",
    scenarios: [],
    steps: [
      s("Open Titles.", 'Four buttons at the top right: "Import TITLES_SHIPPED", "Import TITLE_PRESENT", "Import TITLES_IN_HOUSE", "Import DRIVEWAY".'),
      s(
        "(Optional, only with real files.) Import each one.",
        'Toast "Import complete", e.g. "310 of 320 rows matched a vehicle (325 raw rows)." TITLES_SHIPPED fills From, Addressed to and Tracking in "In the post".',
      ),
    ],
  },

  // ───────────────────────────── Accounts ─────────────────────────────
  {
    id: "accounts-cash",
    tab: "Accounts",
    title: "Cash on hand, landing today, overdrawn, the daily grid",
    scenarios: [],
    steps: [
      s(
        "Click Accounts in the sidebar.",
        'Tiles CASH ON HAND, CFAS CASH IN BANK ("included in cash on hand"; CFAS is the lender that funds car purchases), LANDING TODAY (only when there are deposit lines: "not yet a balance"), DAYS OF BALANCES, OVERDRAWN.',
      ),
      s('Read the cards "Latest balances" (near the top) and "Bank accounts" (at the bottom).', "Latest balances has the columns Account, Balance, As of. Bank accounts has Entity, Bank, Account, Purpose, Last 4, Active."),
      s('In the card "Daily balances" (e.g. "Daily balances (62 days, newest first)") press "Show all" at its top right (e.g. "Show all 62").', 'First the last 14 days, then every day; below-zero balances in red; "—" means no figure that day (not zero).'),
    ],
  },
  {
    id: "accounts-cfas-interest",
    tab: "Accounts",
    title: "CFAS interest and the cash-moved check",
    scenarios: [],
    steps: [
      s(
        'On Accounts scroll to "CFAS interest".',
        'Tiles e.g. "INTEREST, SEP 2026" ("30 of 30 days"), IN THE FACILITY TODAY, OUT IN CARS, CFAS CASH; a "By month" table with the columns Month, Days, Average in facility, Opened, Closed, Peak, Cars funded, Interest.',
      ),
      s("Find Sep 2026 in By month (needs the 30 Sept files loaded).", "Its Interest column: $6,114.23."),
      s('Read the card "Cash moved and the cars do not explain it".', 'Rows with the columns Between, Cash moved, Paid back, Money put in, Unexplained, Cars funded in between; or "Every cash movement is explained."'),
      s("Check the buttons at the top right of the page.", "Import CFAS_FUNDED, Import CFAS_SETTLED, Import CFAS_CAPITAL, Import BANK_ACCOUNTS, Import CFAS_BALANCES."),
    ],
  },

  // ───────────────────────────── Fleet Command ─────────────────────────────
  {
    id: "fc-tiles-pull",
    tab: "Fleet Command",
    title: "Pull now, the tiles and what the pull wrote",
    scenarios: ["fc-waiting", "fc-costs"],
    steps: [
      s('Create both scenarios. Click Fleet Command in the sidebar and press "Pull now" (top right).', 'Toast "Pulled from Fleet Command", e.g. "414 vehicles read; 2 delivered dates written."'),
      s(
        "Read the four tiles.",
        'Tiles:\n• LAST GOOD PULL: today\'s date (small text e.g. "2 delivered dates written")\n• IN FLEET COMMAND: e.g. 414 ("380 found in the book")\n• NOT IN THE BOOK: "in Fleet Command only"; TESTFCWT000000001 is counted here (and listed on the Vehicles page)\n• CAME BACK: "kicked or bought back"',
      ),
      s(
        `Scroll to the bottom card "Written by the Fleet Command feed (latest 50)". Dates count back from ${TD}.`,
        'Rows (columns VIN, Field, Was, Now):\n• TESTFCCO000000001, Delivered, "blank", 2026-09-27 (3 days before)\n• TESTFCCO000000002, Delivered, "blank", 2026-09-22 (8 days before)',
      ),
    ],
  },
  {
    id: "fc-came-back",
    tab: "Fleet Command",
    title: "Came back: kick or buyback",
    scenarios: ["fc-costs"],
    steps: [
      s(
        'Create Fleet Command costs, press "Pull now" on Fleet Command and read the card "Came back" (Ctrl+F TFCCO002).',
        'A row for TESTFCCO000000002 (stock TFCCO002 in grey): Sold to TEST DEALER KICKED, Sold 30 days before the test date (2026-08-31 locally: the book\x27s sale, dated on or before the kick, is the one the kick undid), Came back (the kick date, 25 days before), Kick or buyback "Kick", Decided by "the book (paid date)" (this kick was entered before Fleet Command had the Buyback button), Dealer paid "not paid", Price $14,500.',
      ),
      s(
        'Read its "Where it stands" column.',
        'The dealer had not paid, so it is a kick (not a buyback): "Kick: nothing to create", and no "Create buyback record" button.',
      ),
    ],
  },
  {
    id: "fc-kick-buyback",
    tab: "Fleet Command",
    title: "Kicks and buybacks entered in Fleet Command",
    scenarios: ["fc-kick-buyback"],
    steps: [
      s(
        'On this Testing page create Kick and buybacks from Fleet Command, then press "Pull now: Fleet Command" on its box and "Refresh" in "Before and now: Kick and buybacks from Fleet Command".',
        "Box, Change column: Dashboard · Kicks +1, Buybacks +1.",
      ),
      s(
        `Click Fleet Command in the sidebar and find the card "Came back" (Ctrl+F TFCKB). Dates count back from ${TD}.`,
        'Three rows, all Sold to TEST DEALER KICK BB and Decided by "Fleet Command":\n• TESTFCKB000000001: Kick, Back on the ground 2026-09-28 (2 days before), Where it stands "Kick: nothing to create", no button\n• TESTFCKB000000002: Buyback, Back on the ground 2026-09-29 (1 day before), "Buyback record exists" with TESTFCKB000000002BB in grey (made by the pull, no button pressed)\n• TESTFCKB000000003: Buyback, Back on the ground "on its way back", "Bought back, not back on the ground yet"',
      ),
      s(
        "Click Vehicles in the sidebar and search TESTFCKB000000002 (both rows show).",
        "The original row (stock TFCKB002) is unchanged: sold 2026-09-10 (20 days before) to TEST DEALER KICK BB for $16,000. A new row TESTFCKB000000002BB, stock CKB002BB, Wholesale PHOENIX, bought 2026-09-24 (6 days before) for $16,000 from TEST DEALER KICK BB.",
      ),
      s(
        "Search TESTFCKB000000001 and open it; look at the 'Kicked' band and 'Across the apps'.",
        'The book row still says sold to TEST DEALER KICK BB (the buying dealer stays on until it is sold again). Fleet Command line: "Kicked … by TEST DEALER KICK BB — TEST kick: buyer changed mind · back on the ground …". Across the apps: "Came back 1 time: kicked by TEST DEALER KICK BB …, back on the ground …".',
      ),
      s(
        'Open Dashboard and read the "Kicks and buybacks" card.',
        '"Kicked by" lists TEST DEALER KICK BB with 1, and "Bought back from" lists TEST DEALER KICK BB with 1 (car 3 is not counted yet: no record until it is back).',
      ),
    ],
  },
  {
    id: "fc-differences",
    tab: "Fleet Command",
    title: "Delivered and sold disagreements",
    scenarios: ["fc-costs"],
    steps: [
      s(
        'After a Pull now on Fleet Command, find the card "Delivered in Fleet Command, no delivered date in the book" and type TFCCO in its box "Filter: VIN, stock # or car" (the box shows when the card has rows).',
        'TFCCO001 and TFCCO002 are NOT in it: the pull wrote both dates. After you type, the table says "No row matches that." (or the card just says "None." when it has no rows). Each of these tables shows its first 25 rows; the box searches every row the server sent (up to 200), and the grey line under the table says how many matched.',
      ),
      s(
        'Read "Delivered date differs", "Delivered in the book, not in Fleet Command", "Sold in the book, not in Fleet Command" and "Sold in Fleet Command, not in the book".',
        'Each has the columns VIN, Stock #, The book says, Fleet Command says (Delivered date differs also has "Book value is"); or it says "None."',
      ),
    ],
  },
  {
    id: "fc-pause",
    tab: "Fleet Command",
    title: "Pause sync and resume",
    scenarios: [],
    steps: [
      s(
        'On Fleet Command press "Pause sync" (top right, left of Pull now) and press OK in the browser box.',
        'The box asks "Pause the Fleet Command sync? Nothing from Fleet Command will reach the book until you resume it." After OK: toast "Fleet Command sync paused".',
      ),
      s(
        'Look at the page, and at the "Connections" strip at the very top.',
        'Red text e.g. "The Fleet Command sync is paused (by support@stockdata.local, 11/10/2026, 2:15 PM). Nothing from Fleet Command reaches the book …"; "Pull now" is greyed out. In the strip Fleet Command has a red dot and "paused"; the right end says "Needs attention".',
      ),
      s('Press "Resume sync".', 'Toast "Fleet Command sync resumed"; Pull now works again; the strip\'s dot is green (e.g. "updated just now").'),
    ],
  },

  // ───────────────────────────── CRM ─────────────────────────────
  {
    id: "crm-tiles-not-in-book",
    tab: "CRM",
    title: "CRM purchases not in the book, and the blanks it fills",
    scenarios: ["crm-purchase"],
    steps: [
      s(
        `Create CRM purchase (crm-purchase). Open Vehicles and search TESTCRMP. Dates count back from ${TD}.`,
        'Only TESTCRMP000000002, with Stock # "—" and Purchase "—". On its page Purchase price is red "missing" and Purchase date is 2026-09-20 (10 days before the test date).',
      ),
      s('Click CRM in the sidebar and press "Pull now" (top right).', 'Toast "Pulled from the CRM", e.g. "1,950 purchased cars read; 2 values written to 1 cars."'),
      s("Read the four tiles.", 'LAST GOOD PULL, BOUGHT IN THE CRM (e.g. "1,900 found in the book"), NOT IN THE BOOK, DISAGREE ("price, date or stock #").'),
      s(
        'Read the card "Bought in the CRM, not in the book" and type TESTCRMP in its box "Filter: VIN, stock # or car".',
        "The grey line under the table starts \"1 of the\" and ends \"matches \"TESTCRMP\"\". One row:\n• VIN TESTCRMP000000001 (stock TCRMP001), Car 2021 Toyota Camry SE, Bought 2026-09-30 (the test date), Price $18,500, Buy center DDB Phoenix, AZ, Source website",
      ),
      s("Open TESTCRMP000000002 again (Vehicles, search).", "Purchase price $21,000 and Stock # TCRMP002, filled in by the CRM; the purchase date is still 2026-09-20."),
      s(
        'Back on CRM, read "Purchase date differs".',
        'One row:\n• TESTCRMP000000002, Car 2019 Honda Civic LX, The book says 2026-09-20, The CRM says 2026-09-22 (8 days before), Book value is "from the sheet upload"\n(The CRM only fills a blank date.)',
      ),
    ],
  },
  {
    id: "crm-auto-add",
    tab: "CRM",
    title: "Add new purchases from the CRM",
    scenarios: ["crm-purchase"],
    steps: [
      s(
        'Create CRM purchase if needed. On CRM find the card "Add new purchases from the CRM" (under the page description).',
        'It reads "Off: cars the CRM buys are only updated in the book, not added. …", with a date box and a dark "Turn on" button at its top right.',
      ),
      s(
        `Type ${TD} in the date box (not blank: blank means today, and the CRM car is dated the test date, which can be earlier). Press "Turn on".`,
        'Toast "New CRM purchases from 2026-09-30 are added to the book"; the card says "On since 2026-09-30: …".',
      ),
      s(
        'Press "Pull now".',
        'The toast ends "; 1 new car added." A table under the card, one row:\n• VIN TESTCRMP000000001, Stock # TCRMP001, Price $18,500, Bought 2026-09-30, Channel BC regular, Buy center DDB PHOENIX, AZ',
      ),
      s("Click the VIN in that table.", "The car page: Purchase price $18,500, Bought from DDB PHOENIX, AZ, Origin PHOENIX, AZ, Channel BC regular."),
      s('Go back to CRM and press "Turn off".', 'Toast "New CRM purchases are no longer added". (Clearing the scenario also puts the switch back how it was.)'),
    ],
  },
  {
    id: "crm-price-differs",
    tab: "CRM",
    title: "Purchase price differs: a hand edit is never overwritten",
    scenarios: ["crm-purchase"],
    steps: [
      s(
        'Create CRM purchase and press "Pull now" on CRM once. Open TESTCRMP000000002 (Vehicles, search), press "Edit", set Purchase price to 21500 and press "Save changes".',
        'Toast "Vehicle updated"; Purchase price $21,500.',
      ),
      s('Back on CRM press "Pull now", then open the car again.', "The book keeps $21,500."),
      s('On CRM read "Purchase price differs".', 'One row:\n• TESTCRMP000000002: The book says $21,500, The CRM says $21,000, Book value is "edited by hand"'),
      s(
        'Read "Stock number differs", "Purchased in the CRM without a price or date" and "Purchased more than once in the CRM".',
        'Each lists its cars or says "None."; the TESTCRMP cars are in none of them.',
      ),
    ],
  },
  {
    id: "crm-pause",
    tab: "CRM",
    title: "Pause the CRM sync",
    scenarios: ["crm-purchase"],
    steps: [
      s(
        'Create CRM purchase if needed. On CRM press "Pause sync" and OK in the browser box.',
        'Red text e.g. "The CRM sync is paused (by support@stockdata.local, 11/10/2026, 2:15 PM). …"; "Pull now" greyed out; in the Connections strip at the top CRM has a red dot and "paused".',
      ),
      s(
        `Turn on "Add new purchases" with ${TD} in the date box. Then wait longer than the CRM's automatic pull time (Settings > Connections shows e.g. "Pulls every 10 minutes").`,
        "TESTCRMP000000001 is not added while paused: the table under the card stays empty and a Vehicles search for TESTCRMP000000001 finds nothing.",
      ),
      s('Press "Resume sync", then "Pull now".', 'The pull runs and adds TESTCRMP000000001 (the toast ends "1 new car added"). Then press "Turn off" on Add new purchases.'),
    ],
  },

  // ───────────────────────────── Auction ─────────────────────────────
  {
    id: "auction-sale-written",
    tab: "Auction",
    title: "An Auction sale is written onto our car",
    scenarios: ["auction-own-sale"],
    steps: [
      s(
        `Create Auction sale of our car (do not pull yet). Open Vehicles, search TESTAOWN000000001 and open it. Dates count back from ${TD}.`,
        'Purchase price $16,000, Purchase date 2026-09-15 (15 days before); Sale price "—", Sale date "—".',
      ),
      s('Click Auction in the sidebar and press "Pull now" (top right).', 'Toast "Pulled from the Auction", e.g. "2,310 sales read; 5 values written to 2 cars."'),
      s(
        "Open TESTAOWN000000001 again.",
        "Sale card:\n• Sale price $20,575 (20,000 + 325 buy fee + 250 transport)\n• Sale date 2026-09-28 (2 days before)\n• Buy fee $325 (the buying dealership's own fee: the car has none and nothing was typed on the purchase order)\n• Sold to TEST DEALER AUCTION",
      ),
      s('Scroll to the "History" card at the bottom.', 'Rows for sale price, sale date, buy fee and sold to, each with Source "Auction".'),
    ],
  },
  {
    id: "auction-differences",
    tab: "Auction",
    title: "Sale price differs: the sheet's price is kept",
    scenarios: ["auction-own-sale"],
    steps: [
      s('Create Auction sale of our car, press "Pull now" on Auction and read the tiles.', 'LAST GOOD PULL, OUR CARS SOLD (e.g. "2,100 found in the book"), NOT IN THE BOOK ("sold in the Auction only"), DEALER TO DEALER.'),
      s("Open TESTAOWN000000002 (Vehicles, search).", "Sale price still $19,000 (as typed in); Buy fee $400, filled in by the Auction (the car's own buy fee on the Auction, which beats the dealership's $325)."),
      s(
        'On Auction find the card "Sale price differs" and type TESTAOWN in its box "Filter: VIN, stock # or car" (the table shows its first 25 rows; the box searches all the rows the server sent).',
        'The grey line under the table starts "1 of the" and ends "matches "TESTAOWN"". One row:\n• TESTAOWN000000002: The book says $19,000, The Auction says $21,650 (with how it is built: $21,000 + fee $400 + transport $250), Book value is "edited by hand" (a person\'s edit is never overwritten; a value from the sheet would have been replaced by the Auction\'s)',
      ),
      s(
        'Read "Sale undone in the Auction", "Sale date differs" and "Buy fee differs"; in each card that has a "Filter: VIN, stock # or car" box, type TESTAOWN.',
        'TAOWN001 and TAOWN002 are in none of them: each says "No row matches that." after you type, or just "None." (no box) when it has no rows.',
      ),
    ],
  },

  // ───────────────────────────── Rules & Data Check ─────────────────────────────
  {
    id: "rules-money",
    tab: "Rules & Data Check",
    title: "The money rules re-checked against the book",
    scenarios: ["payroll-run"],
    steps: [
      s(
        "Create Payroll if needed. Click Rules & Data Check in the sidebar.",
        'Card "The money — re-checked against the book" with the columns Rule, Matched (e.g. "3,701 / 3,727" in a coloured badge), Hit rate, Cars that miss. Most rules are near 100% (below 90% shows in red).',
      ),
      s(
        'In the "Buyer commission" row (formula "50% × (gross − seller flat)"), click its blue number under "Cars that miss". In the list type TPAYR001 in the box "Find a car: VIN, stock # or dealer" under the title.',
        'A list "Buyer commission — cars that miss"; the line under the title reads "1 car matches "TPAYR001"" and the row is TPAYR001 (buyer $150 where the rule gives $825).',
      ),
      s('Under the table click "What the build applies" and then "Open — not ruled" to open them.', "Each opens a list of points."),
    ],
  },
  {
    id: "rules-data-check",
    tab: "Rules & Data Check",
    title: "The data checks (51 at most)",
    scenarios: ["owed-exposed"],
    steps: [
      s(
        'Create Dealers owing us if needed. Scroll to the card "Data check".',
        'Group headings MONEY, BUYBACKS AND KICKS, PAYROLL PACKET, DELIVERY AND DRIVEWAY, COSTS AND VENDORS, ADJUSTMENTS, TITLES, DATES, LEAD SOURCE, ACCOUNTS, KEYS; each check has a green, amber or red count badge on its left. There are 51 checks, never all at once: "The driveway register was not loaded" stands in for the five driveway-register checks, "The payroll packet was not loaded" for the five packet ones, "No lead source loaded" for the two lead-source ones, and "Fleet cars that also carry a CRM lead", "Bank accounts on file" and "Per-car adjustments applied" show only when there is something to count. On the local copy of the book 45 show.',
      ),
      s('Under MONEY find "Delivered and still unpaid" and click the blue "… cars" at the right end of its line (e.g. "41 cars"). In the list type TOWED002 in the box "Find a car: VIN, stock # or dealer".', 'The line under the title reads "1 car matches "TOWED002"" and the row is TOWED002 (delivered, not paid).'),
      s("Read the grey note under the checks.", "It says which sheet each newer group reads (PAYROLL and BC_PAID, CHG_COLLECTED, ADJ_RULES, the retail columns) and that only the transport per-car columns and Buy Center lines with no car are still left out."),
      s('Under BUYBACKS AND KICKS read "Buyback chargebacks already collected" and "Buyback chargebacks still owed back by sellers".', 'Until a CHG_COLLECTED sheet is uploaded, the first is amber and says its cars rest on a blanket rule (Michelle, 16 Sept). The second lists who still owes and how much, leaving out any taken or waived on a pay run here.'),
      s('Read PAYROLL PACKET. Then, in the payroll packet on Payroll, upload a PAYROLL sheet with cheques 9001, 9004 and 9005 (9005 with no money and no hours), and come back.', 'Before: one amber line "The payroll packet was not loaded". After: "Cheque numbers in the run with no sheet behind them" 2 (9002 · 9003) and "On the payroll with nothing on the cheque" 1. Upload the real packet (or the last one) afterwards to put it back.'),
    ],
  },
  {
    id: "rules-fleet-lead",
    tab: "Rules & Data Check",
    title: "Fleet credit and where the Buy Center cars came from",
    scenarios: [],
    steps: [
      s(
        'On Rules & Data Check find "Who is credited on Buy Center fleet cars · 2026".',
        'Columns Person, Fleet cars, Gross, GPU, Commission; clicking a blue count lists its cars. The line under it, e.g. "12 of 240 name nobody.": its first number opens "BC fleet cars 2026 that name nobody".',
      ),
      s(
        'Find the card starting "Where the Buy Center cars came from".',
        'Columns Came from, Cars, Share, Sold, Bought for, Gross, GPU, and an "Import LEAD_SOURCE CSV" button; the note under it says "No LEAD_SOURCE sheet loaded yet." if none is loaded.',
      ),
      s('Scroll to "All FLEET BC values" at the bottom.', "Columns Value, Count, Ruled as."),
    ],
  },

  // ───────────────────────────── Settings ─────────────────────────────
  {
    id: "settings-pull-timing",
    tab: "Settings",
    title: "Pull timing per app",
    scenarios: [],
    steps: [
      s(
        'Click Settings in the sidebar. Along the top are the tabs Connections, Book setup, Access, Help and Change log; Connections is open (the address ends ?tab=connections once a tab is clicked).',
        'Card "Connections": a row each for CRM, Fleet Command, Auction with Now, a "Pull every" box ("min", Save) and a Pause / Resume button.',
      ),
      s(
        'In the CRM row type 3 in the "Pull every" box and press "Save".',
        'Toast "Saved" with "CRM: every 5 minutes" (5 is the minimum). Now: "Pulls every 5 minutes"; under the box e.g. "set here · use the server\'s (15 min)".',
      ),
      s(
        'Type 0 and press "Save". Then move your mouse over the word CRM in the Connections strip at the top of the page.',
        'Toast "Saved" with "CRM: automatic pulls off". Now: "Automatic pulls off (pulls on request and when the app pings)". The strip\'s tip, e.g. "CRM: updates when the CRM pings. Last update 11/10/2026, 2:15 PM."',
      ),
      s(
        'Click the underlined words "use the server\'s (…)" under the box. Click the "Change log" tab at the top, then press F5 to reload the page.',
        'Toast "Saved" with e.g. "CRM: back to the server\'s 15". The Change log lists each change with the columns When, Setting ("CRM pull timing"), From, To, Why, Cars, By. After the reload the Change log tab is still the one open.',
      ),
    ],
  },
  {
    id: "settings-pause",
    tab: "Settings",
    title: "Pause and resume from Settings",
    scenarios: [],
    steps: [
      s(
        'Open Settings and click the "Connections" tab at the top. Press "Pause" on the Auction row. Then open the Auction page from the sidebar.',
        'Toast "Saved" with "Auction paused"; Now: "Paused", "by support@stockdata.local". The Auction page shows the red paused text and a greyed "Pull now".',
      ),
      s('Back on Settings (the "Connections" tab) press "Resume" on the Auction row.', 'Toast "Saved" with "Auction resumed"; Now: e.g. "Pulls every 10 minutes".'),
      s('Click the "Change log" tab.', 'Two rows "Auction: sync paused" by you: From "off" To "on" (the pause), then From "on" To "off" (the resume). A pause pressed on the Auction page itself is listed the same way.'),
    ],
  },
  {
    id: "settings-crm-auto-add",
    tab: "Settings",
    title: "Add new purchases from the CRM (from Settings)",
    scenarios: [],
    steps: [
      s(
        'Open Settings and click the "Connections" tab at the top. In the card "Adding cars to the book", pick a date in the "From" box under "Add new purchases from the CRM" (e.g. 11/10/2026) and press "Turn on".',
        'Toast "Saved" with "New CRM purchases will be added"; it shows On and "Cars purchased from 2026-11-10". The CRM page\'s card says "On since 2026-11-10".',
      ),
      s('Press "Turn off".', 'Toast "Saved" with "CRM purchases are no longer added"; Off.'),
      s('Click the "Change log" tab.', 'Two rows "Add new purchases from the CRM", each by you: From "off" To "on from 2026-11-10", then From "on from 2026-11-10" To "off". Like the other on / off switches there, they have no Restore (only Book setup and Access rows do).'),
    ],
  },
  {
    id: "settings-fc-costs-switch",
    tab: "Settings",
    title: "Fleet Command costs on / off",
    scenarios: ["fc-costs"],
    steps: [
      s(
        'Create Fleet Command costs and press "Pull now" on Fleet Command. Open Settings and click the "Connections" tab at the top; in "Money from the other apps", read "Recon and transport costs from Fleet Command".',
        'On, with a line like "Now: 1,420 lines on 610 cars, $512,300; 1,100 paid, 210 approved and not paid yet." (the TEST lines included).',
      ),
      s('Press "Turn off", then press "Pull now" on the Fleet Command page. Open TFCCO001.', 'Toast "Saved" with "Fleet Command costs off (lines already written stay)". TFCCO001 still has its five Fleet Command cost lines.'),
      s('Back on Settings (the "Connections" tab) press "Turn on".', 'Toast "Saved" with "Fleet Command costs on".'),
    ],
  },
  {
    id: "settings-auction-d2d-switch",
    tab: "Settings",
    title: "D2D sales from the Auction on / off",
    scenarios: ["auction-d2d-sale"],
    steps: [
      s(
        'Create Auction D2D sale (auction-d2d-sale). Open Settings, click the "Connections" tab at the top and write down the two numbers in "D2D sales from the Auction", e.g. "Now: 48 deals from the Auction, 5 still need a sale fee". Press "Turn off", then "Pull now" on the Auction page, then open Dealer to Dealer and Ctrl+F TAD2D001.',
        'Toast "Saved" with "D2D from the Auction off (deals already written stay)". TAD2D001 does not appear on Dealer to Dealer.',
      ),
      s(
        'Back on Settings (the "Connections" tab) press "Turn on", "Pull now" on Auction again, then look at Dealer to Dealer and Settings.',
        'TAD2D001 is in "Every deal" with an "Auction" tag. Settings: both numbers are 1 higher than you wrote down (e.g. 49 and 6).',
      ),
    ],
  },
  {
    id: "settings-access-grid",
    tab: "Settings",
    title: "Access: the permission grid and a group change",
    scenarios: [],
    steps: [
      s(
        'Open Settings and click the "Access" tab at the top.',
        'The address ends ?tab=access. Five cards: "Tech Support only" (five switches), "Groups", "Permissions", "Open and close pay runs" and "People" (only a button "Open the Users tab": people are managed on the Users tab).\n• Permissions: one column per group (Tech Support, Full admin, Wholesale rep, Title admin, Transportation, D2D admin), each with how many people are in it; rows grouped under the tab names (Dashboard, Vehicles … Help) with a short explanation under each\n• Tech Support’s column is ticked all the way down and greyed out ("always all"); its Limit rows show —\n• "Only their own cars" and "Only their own payroll row" carry a yellow "Limit" label and are ticked only for Wholesale rep',
      ),
      s(
        'In the Full admin column untick "Open Recon".',
        'Nothing is saved yet: a red warning "Take "Open Recon" away from Full admin" says "1 person loses access they have now." and "1 person loses "Open Recon": Dev Admin". The red "Take away" button is greyed out until you type Full admin and give a reason.',
      ),
      s('Type Full admin and "testing the access grid", then press "Take away".', 'Toast "Saved" with "Full admin: Open Recon off". The box is now unticked.'),
      SIGN_IN(ADMIN, "Dashboard"),
      s(
        `Read the left sidebar, then ${ADDR("/recon")}.`,
        'There is no Recon in the sidebar (14 tabs). The Recon page is refused: a red toast with "Not permitted" under it.',
      ),
      BACK_TO_SUPPORT,
      s(
        'Open Settings, click the "Change log" tab and press "Restore" on the newest row ("Access: a group’s permission", From "Full admin · Open Recon: on", To "off", Why "testing the access grid", Cars / people "1 lose access"). Give a reason (e.g. "put it back") and press "Restore".',
        'The small dialog says "Nobody loses access they have now." and "1 person gets "Open Recon"". Toast "Saved". A new row "a Restore" sits on top, and the Access tab shows Open Recon ticked again for Full admin.',
      ),
    ],
  },
  {
    id: "settings-access-tech-only",
    tab: "Settings",
    title: "Access: pages kept to Tech Support, and the forgot password link",
    scenarios: [],
    steps: [
      s('Open Settings and click the "Access" tab. Read the first card, "Tech Support only".', 'Five switches, all On on this site:\n• Testing tab on this site\n• Testing: Tech Support only\n• Proposed Changes: Tech Support only\n• QuickBooks: Tech Support only\n• Forgot password link on the sign-in page'),
      s('Scroll to "Permissions" and read the rows "Open the QuickBooks page", "Manage access", "Open Testing" and "Review proposed changes".', 'Tech Support is ticked; every other column says "Tech Support only" instead of a box.'),
      s('Press "Turn off" on "QuickBooks: Tech Support only", then tick "Open the QuickBooks page" for Full admin (reason "testing the switch").', 'The boxes come back on that row, and the tick saves.'),
      s('Press "Turn on" on "QuickBooks: Tech Support only".', 'The row says "Tech Support only" again. Signed in as Dev Admin there is no QuickBooks in the sidebar, although Full admin was ticked.'),
      s('Turn the switch off, untick the box, and turn the switch on again.', 'Everything is as it was. Each change is in the Change log tab.'),
      s('Click the "Users" tab, press "Show" on Dev Admin and open the "Pick a permission" list.', '"Manage access", "Open Testing", "Review proposed changes" and "Open the QuickBooks page" are not in the list.'),
    ],
  },
  {
    id: "settings-access-people",
    tab: "Settings",
    title: "Access: pay runs, a person’s extra permission, the fixed rules",
    scenarios: [],
    steps: [
      s(
        'Open Settings, click the "Access" tab and scroll to "Open and close pay runs".',
        'Columns Person, Group, Pay runs. Rows:\n• Dev Admin: Full admin, "On (given)" or Off, with a "Turn off" / "Turn on" button\n• Dev Tech Support: Tech Support, "On (Tech Support)", "Always on"',
      ),
      s('If Dev Admin is On press "Turn off", type admin@stockdata.local and a reason in the red warning and press "Take away" (if it says Off already, skip this step).', 'Toast "Saved" with "Dev Admin: pay runs off"; Pay runs Off.'),
      SIGN_IN(ADMIN, "Dashboard"),
      s(
        "Click Payroll in the sidebar.",
        'The tiles and By person show, then a grey box: "Pay runs need their own permission, Open and close pay runs. Ask Tech Support to give it to you (Settings > Access)." No "Pay run" section.',
      ),
      BACK_TO_SUPPORT,
      s(
        'On Settings > Access press "Turn on" for Dev Admin, give a reason and press "Give". Sign in as "Full admin — Dev Admin" again (sidebar box) and open Payroll.',
        'The "Pay run" section is there. Then sign back in as "Tech Support — Dev Tech Support".',
      ),
      s(
        'Open Settings and click the "Users" tab at the top. Press "Show" on the Dev Admin row.',
        'Under the row, "What Dev Admin may do" and the line "Ticks without a label come from the group: Full admin." Then one small card per tab (DASHBOARD, VEHICLES, BUYERS & SELLERS, BUY CENTER, PAYROLL …), every permission of that tab on its own line with a green ✓ or a grey —.\n• PAYROLL card: "✓ See payroll totals" with no label, and "✓ Open and close pay runs" with a green "Given to this person" label\n• Hovering that green label shows the reason you gave, your email and today’s date\n• No permission line shows "(group)" after it',
      ),
      s(
        'Tick "Show only what they have" (top right of the cards).',
        'The lines with — disappear; the PAYROLL card keeps both its lines. Untick it again.',
      ),
      s(
        'Press "Hide" on Dev Admin and "Show" on Dev D2D Admin. Under "Give or take away one permission" pick "Open Recon", leave "give it", press "Next", give a reason (e.g. "covering recon this week") and press "Give".',
        'Toast "Saved". "Extra permission / Taken away" shows "+ Open Recon" with the reason under it and a "clear" link; the RECON card shows "✓ Open Recon" with a green "Given to this person" label and "— Upload the recon sheets". The Group column says "1 permission changed for them".',
      ),
      s(
        'Press "clear" next to "+ Open Recon", type d2d@stockdata.local and a reason in the red warning, and press "Clear".',
        'Toast "Saved"; "None: exactly what the group says." again, and the RECON card shows — on both lines. Change log: two "Access: a permission given or taken away" rows with who and why.',
      ),
      s(
        'On the Users tab press "Show" on Casey Aragon (dev).',
        'An amber box above the cards: "Limited: sees only their own cars (and their own rep page) and their own payroll row."',
      ),
      s(
        'Press "Edit" on Dev Tech Support (you), change Group to Full admin and press "Next".',
        'Refused before anything is saved: a red toast "Could not save" with "There must always be at least one active Tech Support person". The Group column still says Tech Support.',
      ),
    ],
  },

  {
    id: "settings-users-email",
    tab: "Settings",
    title: "Users: the welcome email, and sending people a password reset",
    scenarios: [],
    steps: [
      s('Open Settings > Users and look above the list.', 'Two buttons, "Send welcome email" and "Send password reset", grey until someone is ticked. If it says "Email is not set up on this site", email is off here: the boxes are grey and the rest of this case cannot be done on this site.'),
      s('Press "Add a person" and add someone with an email you can open (on the test site it must be one the site may email). Leave "Email them a welcome" ticked, press "Next", give a reason and press "Add".', '"Welcome email sent". No temporary password is shown. Their row says "has not chosen their password yet" and "Welcome sent <today>, not used yet".'),
      s('Open the email and press "Choose your password".', 'A page "Welcome to Stock Data" with two password boxes. After saving: "You\'re all set", and they can sign in with their email and that password.'),
      s('Press the button in the same email again and try another password.', '"This link has expired or was already used. Ask for a new one."'),
      s('Reload Settings > Users, tick the same person and press "Send password reset".', 'A box lists who will be emailed, before anything goes out. "Send to 1 person" sends it; the row says "Password reset sent <today>, not used yet". Their old password still works until they use the link.'),
      s('Open the Change log tab.', 'A row "Users: email sent" for each email, with who it went to and who sent it.'),
      s('Turn the person off on the Users tab.', 'Their box can no longer be ticked.'),
    ],
  },
  {
    id: "settings-users",
    tab: "Settings",
    title: "Users: add a person, the temporary password, first sign-in, reset, turn off and on",
    scenarios: [],
    steps: [
      s(
        'Signed in as Tech Support, open Settings (left sidebar) and click the "Users" tab at the top.',
        'The address ends ?tab=users. A card "Users" with a search box ("Find by name, email, group or rep name"), a drop-down "Everyone (…)" / "Can sign in (…)" / "Turned off: cannot sign in (…)" and a blue "Add a person" button. Columns:\n• Name / email: e.g. Dev Admin, admin@stockdata.local under it\n• Group: Full admin\n• Rep name: — (Casey Aragon (dev) shows CASEY ARAGON)\n• Can sign in: a green Yes (a turned-off login says "No, turned off" with the date, who and why)\n• Last sign-in / added: "never signed in" or a date and time, and under it "added 9/25/2026 (set up locally)"\n• Buttons: Edit, Reset password, Turn off, Show (on your own row only Edit and Show)',
      ),
      s(
        'Type casey in the search box.',
        'Only Casey Aragon (dev) is listed. Clear the box again.',
      ),
      s(
        'Press "Add a person". Type Name: Test Rep Users, Email: rep1@test.stockdata.local. Pick Group "Wholesale rep (only their own cars / payroll row)".',
        'A fourth box "Rep name" appears with a list of the buyer / seller names in the book, each with its cars, e.g.:\n• CASEY ARAGON — 955 cars (720 bought, 235 sold) · already: Casey Aragon (dev)\n• BRANDEN BURCH — 11 cars (0 bought, 11 sold)\n"Next" stays greyed out until a rep name is picked (you cannot type one).',
      ),
      s(
        'Pick BRANDEN BURCH. Untick "Email them a welcome" if it is ticked (grey on a site with no email set up), press "Next", type the reason "testing Users" and press "Add".',
        'The small dialog said "Nobody loses access. Next you see their temporary password, once." and "Test Rep Users can sign in once they have a password, and gets the 6 permissions of Wholesale rep." Then a box "Test Rep Users can sign in now": Email rep1@test.stockdata.local and a Temporary password of three groups of four letters and numbers, e.g. "kfmr-7twp-q3hx", with "Shown this once only. Nothing is emailed: give it to them yourself."',
      ),
      s(
        'Press "Copy password", paste it somewhere you can read it (e.g. Notepad), then press "Done, I have it".',
        'The box closes. The new row: Test Rep Users, rep1@test.stockdata.local, Wholesale rep, BRANDEN BURCH, On, "never signed in", "added <today> by support@stockdata.local", and the amber line "temporary password: must choose their own". Pressing "Add a person" again with the same email (any capitals) is refused: "rep1@test.stockdata.local already has a login …".',
      ),
      s(
        'Open a private window (Ctrl+Shift+N in Chrome or Edge) and go to the same site. Sign in with Email rep1@test.stockdata.local and the password you copied.',
        'Not the app: a card "Choose your own password" ("You signed in as rep1@test.stockdata.local with a temporary password …") with three boxes: "Temporary password (the one you just signed in with)", "New password", "New password again", and "Save my new password".',
      ),
      s(
        'Type the temporary password, then "short" in both new-password boxes.',
        '"Save my new password" stays greyed out (at least 10 characters). Typing two different new passwords shows "Not the same as the new password" in red.',
      ),
      s(
        'Type testrep-password-1 in both new-password boxes and press "Save my new password".',
        'The app opens on Vehicles; the sidebar has only Vehicles, Buyers & Sellers and Payroll, and at the bottom "Change my password" above "Log out". Vehicles lists only BRANDEN BURCH’s cars (11 on the local copy).',
      ),
      s(
        'Back in the Tech Support window, reload Settings > Users.',
        'Test Rep Users: Last sign-in is now today’s date and time; the amber "temporary password" line is gone.',
      ),
      s(
        'Press "Reset password" on Test Rep Users, give a reason (e.g. "testing a reset") and press "Reset password".',
        'The small dialog said "Test Rep Users is signed out everywhere and must choose a new password the next time they sign in." Then the box "New temporary password for Test Rep Users" with a new password (different from the first). Press "Done, I have it".',
      ),
      s(
        'In the private window click Buyers & Sellers in the sidebar.',
        'You are sent to the sign-in page with "Your session has ended (your password was changed or reset). Sign in again." Signing in with testrep-password-1 now says "Invalid email or password"; the new temporary password works and shows "Choose your own password" again. Choose testrep-password-2.',
      ),
      s(
        'In the Tech Support window press "Turn off" on Test Rep Users.',
        'A small dialog (not the red warning: other people who are on have the same permissions): "Only this person is affected." and "Test Rep Users is signed out at once and cannot sign in until turned back on. Nothing they did is removed." Give the reason "testing turn off" and press "Turn off".',
      ),
      s(
        'In the private window click any tab in the sidebar.',
        'Sent to the sign-in page with "This account is turned off". Signing in with testrep-password-2 shows in red "This account is turned off". A wrong password still says "Invalid email or password".',
      ),
      s(
        'In the Tech Support window read the Test Rep Users row, and the "Local dev: sign in as" list at the bottom of the sidebar.',
        'The row is faded and moved to the bottom: "Can sign in" column "No, turned off", today’s date "by support@stockdata.local" and “testing turn off”. Test Rep Users is not in the "Local dev: sign in as" list.',
      ),
      s(
        'Press "Turn on" on Test Rep Users, give a reason and press "Turn on". Sign in again in the private window with testrep-password-2.',
        'The small dialog said "Test Rep Users can sign in again, with the password they had (use Reset password if they no longer have it)." The private window signs in and opens Vehicles.',
      ),
      s(
        'Press "Edit" on Test Rep Users, change Name to Test Rep Renamed and press "Next", give a reason and press "Save". Then press "Edit" again, pick Group "Transportation" and press "Next".',
        'The first edit saves: toast "Saved" with "Test Rep Users saved. The reason is in the change log." The second opens the red warning (they lose Vehicles, Buyers & Sellers and Payroll, e.g. "1 person loses "Open the Vehicles tab": Test Rep Renamed") and asks you to type rep1@test.stockdata.local. Press Cancel: nothing changes.',
      ),
      s(
        'Look at your own row, Dev Tech Support (you).',
        'There is no "Turn off" or "Reset password" on your own row. Use "Change my password" at the bottom of the sidebar for your own password.',
      ),
      s(
        'Click the "Change log" tab.',
        'Rows for each step, newest first, all By support@stockdata.local except the two by rep1@test.stockdata.local:\n• Users: person edited, From "Test Rep Users · Name: Test Rep Users", To "Name: Test Rep Renamed", with Restore\n• Users: turned off / on (twice), with Restore\n• Users: password reset, To "temporary password; must choose a new one at sign-in; signed out everywhere", with "A password change can’t be put back" instead of Restore\n• Users: changed their own password (twice), the same grey words\n• Users: person added, To "Test Rep Users <rep1@test.stockdata.local> · Wholesale rep · rep BRANDEN BURCH", with Restore\nNo row shows a password.',
      ),
      s(
        'Press "Restore" on the "Users: person edited" row, give a reason and press "Restore".',
        'Toast "Saved". The Users tab shows the name Test Rep Users again.',
      ),
      s(
        'On this Testing page press the red "Clear all test data" and OK. Then open Settings > Users.',
        'The clear toast counts "Test logins turned off (Settings > Users): 1". Test Rep Users is Off, “Clear all test data: test logins are turned off, never deleted” by "test data cleared"; nobody is deleted. (To run this case again use a new email, e.g. rep2@test.stockdata.local: an email that existed stays taken.)',
      ),
    ],
  },

  // ───────────────────────────── Cross-app ─────────────────────────────
  {
    id: "x-crm-purchase-to-book",
    tab: "Cross-app",
    title: "CRM purchase → book",
    scenarios: ["crm-purchase"],
    steps: [
      s('Create CRM purchase. Click CRM in the sidebar and press "Pull now".', 'TESTCRMP000000001 is in "Bought in the CRM, not in the book".'),
      s(
        `In "Add new purchases from the CRM" type ${TD} in the date box, press "Turn on", then "Pull now".`,
        "TESTCRMP000000001 is in the table under that card, and a Vehicles search finds it.",
      ),
      s(
        'Open it and scroll to "Across the apps".',
        '"1. Bought  from CRM":\n• Car: 2021 Toyota Camry SE\n• Purchase price (CRM): $18,500\n• Purchased (CRM): 2026-09-30\n• Buy center: DDB Phoenix, AZ\n• Lead source: website\nIn "4. Money in the book" the price is labelled "Purchase price (CRM)".',
      ),
      s(
        'On this Testing page press "Clear" on CRM purchase. Then search Vehicles for TESTCRMP and press "Pull now" on CRM.',
        'Toast "CRM purchase: cleared". Neither CRMP car is in Vehicles or on the CRM page; "Add new purchases" is back to how it was before (Off if it was off).',
      ),
    ],
  },
  {
    id: "x-fc-costs-sheet-wins",
    tab: "Cross-app",
    title: "Fleet Command costs → book; Fleet Command wins over the sheet, and the switch back",
    scenarios: ["fc-costs"],
    steps: [
      s(
        "Create Fleet Command costs but do not pull yet. Open TFCCO001 and TFCCO002 (Vehicles, search).",
        'TFCCO001: Cost lines card says "No cost lines yet." TFCCO002: one line, Type pdi, Description "TEST sheet PDI", Vendor TEST SHEET VENDOR, Amount $200.',
      ),
      s(
        'Open Fleet Command, press "Pull now", then open TFCCO001 and look at "Across the apps".',
        'Five Fleet Command lines:\n• Detail $300 (paid, check #TEST1001)\n• Mechanical $400\n• Mechanical $100 (retail)\n• Inbound transport $450\n• Outbound transport $275\n"4. Money in the book": Recon and transport $1,425, Retail PDI $100 on its own, Gross $1,325. The Bodyshop job (still in progress in Fleet Command) is not there.',
      ),
      s(
        "Open TFCCO002.",
        "Fleet Command's $250 Detail is added and the sheet's $200 PDI line is gone from the cost lines (set aside: kept, not counted, because Fleet Command has this car's recon). Also added:\n• Inbound transport $350\n• Outbound transport $225\n• Kicked transport $300 and $200 (from before the kick)",
      ),
      s('Press "Pull now" on Fleet Command again and reopen both cars.', "Same number of cost lines: nothing is added twice, and the $200 is still set aside."),
      s(
        'Open Settings > Connections and read the first switch under "Money from the other apps".',
        '"The apps win over the spreadsheet" is on. Its text ends "Set aside now:" with at least 1 spreadsheet cost line and $200 or more (TFCCO002\'s $200 among them).',
      ),
      s(
        'Turn "The apps win over the spreadsheet" off. Open Fleet Command, press "Pull now", then open TFCCO002.',
        "The old rule is back: the sheet's $200 PDI line (TEST SHEET VENDOR) is back in the cost lines and Fleet Command's $250 Detail is gone. The transport lines are unchanged.",
      ),
      s(
        'Turn "The apps win over the spreadsheet" back on, press "Pull now" on Fleet Command again and reopen TFCCO002.',
        "Fleet Command's $250 Detail is back and the $200 is set aside again. Leave the switch on.",
      ),
    ],
  },
  {
    id: "x-fc-delivered-date",
    tab: "Cross-app",
    title: "Fleet Command delivered date → book (a commission gate)",
    scenarios: ["fc-costs"],
    steps: [
      s(
        'Create Fleet Command costs but do not pull yet. Open TFCCO001. Then open Rules & Data Check and, under DELIVERY AND DRIVEWAY, write down the badge number of "Delivered dates written by Fleet Command" (e.g. 214).',
        'TFCCO001\'s Sale card: "Delivered" reads "missing" in red.',
      ),
      s(
        `Open Fleet Command, press "Pull now" and open TFCCO001 again. Dates count back from ${TD}.`,
        'Delivered = 2026-09-27 (3 days before); the History card has a "delivered at" row with Source "Fleet Command". (The delivered date is one of the gates for paying wholesale commission.)',
      ),
      s('Reopen Rules & Data Check and read "Delivered dates written by Fleet Command".', "Its badge is 2 higher than you wrote down (e.g. 216): TFCCO001 and TFCCO002."),
    ],
  },
  {
    id: "x-auction-own-sale",
    tab: "Cross-app",
    title: "Auction sale → book → Dealers",
    scenarios: ["auction-own-sale"],
    steps: [
      s(
        'Create Auction sale of our car. Open Auction, press "Pull now", then open TESTAOWN000000001 (Vehicles, search).',
        "Sale card: Sale price $20,575, Sale date 2026-09-28 (2 days before the test date), Buy fee $325, Sold to TEST DEALER AUCTION.",
      ),
      s('Open Dealers and type TEST DEALER AUCTION in "Find a dealer".', "Its row: Owes on 2, Owed $39,575 (TAOWN001 $20,575 + TAOWN002 $19,000)."),
      s(
        'On this Testing page press "Clear" on Auction sale of our car. Then search Dealers for TEST DEALER AUCTION again.',
        'Toast "Auction sale of our car: cleared" with counts for Stock Data and the Auction (vehicles, purchase orders, buyer, dealership). Dealers says "No dealer in the book matches that."',
      ),
    ],
  },
  {
    id: "x-auction-d2d",
    tab: "Cross-app",
    title: "Auction D2D sale → D2D book, never the main book",
    scenarios: ["auction-d2d-sale"],
    steps: [
      s(
        'Create Auction D2D sale. Check Settings > Connections tab > "D2D sales from the Auction" says On (it does by default). On Dealer to Dealer write down the badge on "Deals with no sale fee" (bottom card, e.g. 5). Then open Auction and press "Pull now".',
        'Toast "Pulled from the Auction".',
      ),
      s(
        `Open Dealer to Dealer; in "Every deal" press Ctrl+F TAD2D001. Dates count back from ${TD}.`,
        'TAD2D001 tagged "Auction":\n• Sold: 2026-09-29 (1 day before)\n• From: TEST DEALER D2D SELLER\n• To: TEST DEALER D2D BUYER\n• Sale fee: —\n• Buy fee: $300\n• Transport: "they collected"\n• Commission: $30, "by the rule"\n• Net: $270\nAn amber line near the top, e.g. "6 deals from the Auction still need a sale fee." ("1 deal from the Auction still needs a sale fee." when only one).',
      ),
      s('Read "Deals with no sale fee" in the bottom "Data check" card.', "Its badge is 1 higher than you wrote down (it counts deals; it does not list them)."),
      s(
        'Click TAD2D001, type 250 in Sale fee and press "Save changes". Then press "Pull now" on Auction again and reopen the deal.',
        'Toast "Deal updated"; Gross $550; the "Deals with no sale fee" badge is back down by 1. After the pull the typed $250 is kept.',
      ),
      s("Search Vehicles for TESTAD2D.", '"No vehicles found.": a D2D car is never our stock.'),
    ],
  },
  {
    id: "x-pings",
    tab: "Cross-app",
    title: "An app pinging Stock Data starts a pull",
    scenarios: ["fc-waiting"],
    steps: [
      s(
        "Create Fleet Command car not in the book. Open Fleet Command and read the small grey line under the page's description.",
        'e.g. "Fleet Command tells Stock Data when a car changes, and Stock Data pulls about 30 seconds later. Last told 11/10/2026, 2:15 PM (vehicle updated)." or "… Not told anything since this server started." (If it says "cannot tell Stock Data when a car changes yet (no key set up on this server)", mark this case Blocked.)',
      ),
      s(
        "In the local Fleet Command app (the separate Fleet Command site), open the test car TFCWT001 (VIN TESTFCWT000000001), change its notes and save. Do not touch real cars. Wait a minute, then reload Stock Data's Fleet Command page (F5).",
        'The grey line says "Last told" with the time you saved, and the LAST GOOD PULL tile has updated by itself.',
      ),
      s(
        'Press "Pause sync", change the test car again in Fleet Command, wait a minute and reload. Then press "Resume sync".',
        "While paused, Last told updates but Last good pull does not; nothing is pulled until you resume.",
      ),
    ],
  },
  {
    id: "x-connections-strip",
    tab: "Cross-app",
    title: "The Connections strip on every page",
    scenarios: [],
    steps: [
      s(
        "Open any tab and look at the thin strip at the very top of the page.",
        '"Connections", then CRM, Fleet Command and Auction, each with a coloured dot (green = fine) and e.g. "updated 3 min ago"; at the right end "Automatic" (or "Needs attention").',
      ),
      s("Move your mouse over one of the three names and keep it still for a second.", 'A tip, e.g. "Fleet Command: updates by itself (when the Fleet Command pings, and every 10 min). Last update 11/10/2026, 2:15 PM."'),
      s('Pause one feed (its page, "Pause sync"), then look at the strip. Resume it afterwards.', 'Its dot turns red with "paused"; the right end says "Needs attention".'),
      s("Click one of the names in the strip.", "That feed's page opens."),
    ],
  },
  {
    id: "x-clear-all",
    tab: "Cross-app",
    title: "Clear all test data",
    scenarios: [],
    steps: [
      s(
        'On this Testing page press "Show all scenarios", press "Create" on every one, and press each "Pull now: …" button that appears. Then press the red "Clear all test data" and OK in the browser box.',
        'The box asks "Clear ALL test data in Stock Data and the other apps\' local databases, …". Then toast "All test data: cleared" with a count per system and table, and a grey "Last clear: …" line on the page. If the Add Vehicle and Add a deal cases were done, that line also has "Hand-typed test cars (VIN starting TEST): 1" and "Hand-typed test D2D deals (VIN starting TEST or stock # TD2D): 1".',
      ),
      s(
        'Search Vehicles for TEST; type TEST in "Find a dealer" on Dealers; Ctrl+F TEST on Dealer to Dealer, Titles, Payroll and Buy Center.',
        'No scenario car, TEST DEALER, TEST REP or test deal is left, and neither are the two typed in by hand in other cases (TESTADDV000000001 from Add Vehicle and TD2DA001 from Add a deal): Clear all also removes every Stock Data car whose VIN starts with TEST and every D2D deal whose VIN starts with TEST or stock # starts with TD2D (the grey text under the red button says so).',
      ),
      s('Press "Pull now" on the CRM, Fleet Command and Auction pages.', "Nothing TEST comes back: the test rows in the other apps are gone too."),
      s("Open Settings.", 'Every switch a scenario changed (e.g. Add new purchases, pauses, pull timing) is back to its earlier value; the clear toast said "Settings put back as they were before the first test data."'),
    ],
  },

  // ───────────────────────────── Roles ─────────────────────────────
  {
    id: "role-login-landing",
    tab: "Roles",
    title: "Each role lands on the first tab it can open",
    scenarios: [],
    steps: [
      SIGN_IN(ADMIN, "Dashboard"),
      SIGN_IN(REP, "Vehicles"),
      SIGN_IN(TITLE, "Titles"),
      SIGN_IN(TRANSPORT, "Transport"),
      SIGN_IN(D2D, "Dealer to Dealer"),
      s(
        'Press "Log out" at the bottom of the sidebar. On the sign-in page type Email support@stockdata.local, a wrong password, and press "Sign in".',
        'The sign-in page "Stock Data" with Email, Password and "Sign in". After the wrong password the red message "Invalid email or password" appears under the boxes and you stay there.',
      ),
      s(
        'Type the right local password (dev-support-change-me unless it was changed) and press "Sign in".',
        "Dashboard, with Settings and Testing in the sidebar: Tech Support's own first tab, not Dealer to Dealer (Log out forgets the page the last person was on).",
      ),
    ],
  },
  {
    id: "role-tech-support",
    tab: "Roles",
    title: "Tech Support sees everything, plus Settings and Testing",
    scenarios: [],
    steps: [
      s("Signed in as Tech Support, read the left sidebar.", "All 17 tabs: Dashboard through Rules & Data Check, then Settings and Testing."),
      s("Click Payroll.", 'The "Pay run" section is there (Tech Support always has payroll access).'),
    ],
  },
  {
    id: "role-full-admin",
    tab: "Roles",
    title: "Full admin: every tab but Settings and Testing",
    roles: ["full_admin"],
    scenarios: [],
    steps: [
      SIGN_IN(ADMIN, "Dashboard"),
      s("Read the left sidebar.", "Dashboard through Rules & Data Check (15 tabs); no Settings and no Testing."),
      s(
        `Now ${ADDR("/settings")}.`,
        'Refused: a red toast "Failed to load settings" with "Not permitted" under it; the page stays an empty grey placeholder with nothing to change.',
      ),
      s(`Now ${ADDR("/testing")}.`, 'Refused: the page says "Could not load the Testing page: Not permitted". No scenario can be created or cleared, no result saved.'),
      BACK_TO_SUPPORT,
    ],
  },
  {
    id: "role-rep-vehicles",
    tab: "Roles",
    title: "Wholesale rep: own cars, look-up, never pack",
    roles: ["wholesale_rep"],
    scenarios: ["rep-cars"],
    steps: [
      s(
        "Create Rep cars. Still as Tech Support, open TREPS006 (Vehicles, search, click the VIN), click the browser's address bar and copy the address (it ends /vehicles/ followed by a long code). Paste it into Notepad.",
        "You have TREPS006's page address saved for a later step.",
      ),
      SIGN_IN(REP, "Vehicles"),
      s("Read the left sidebar.", "Only Vehicles, Buyers & Sellers, Payroll."),
      s(
        'Read the Vehicles page and type TREPS in the search box under "My cars" (grey hint "Search VIN or stock #").',
        'A card "Look up any car", then the heading "My cars": TREPS001, TREPS002, TREPS003, TREPS004, TREPS005 and TREPS007, not TREPS006. No Pack column, no "Import STOCK_DATA CSV", no "Add Vehicle", no "Edit" buttons.',
      ),
      s(
        "Click TREPS001's VIN.",
        'No Pack amount or Pack override on the Purchase card, no "Add Buy Center commission", no "What the company made", no "Across the apps". Commissions shows one line only: Type wholesale_buyer, Staff CASEY ARAGON, Amount $150 (not TEST REP C\'s $100).',
      ),
      s(
        'Go back to Vehicles. In "Look up any car" type TREPS006 and press "Look up".',
        'One result headed e.g. "Car · TESTREPS000000006 · stock TREPS006":\n• We are in it: $8,000 (no pack)\n• Buyer: TEST REP D\n• Seller: TEST REP C\n• Status: "Sold to TEST DEALER REPS"\n• Location: PHOENIX\n• Channel: Wholesale',
      ),
      s(
        "Look it up again by its full VIN TESTREPS000000006, then by its last six digits 000006 (with only Rep cars created). Then try ZZZZZZ.",
        'The same car each time. ZZZZZZ: "No car with that VIN, stock number or last six."',
      ),
      s("Paste TREPS006's address from Notepad into the browser's address bar and press Enter.", 'The page says "Vehicle not found." (with a red "Failed to load vehicle" toast): a rep can\'t open another rep\'s car.'),
      BACK_TO_SUPPORT,
    ],
  },
  {
    id: "role-rep-reps-payroll",
    tab: "Roles",
    title: "Wholesale rep: own page on Buyers & Sellers, own row on Payroll",
    roles: ["wholesale_rep"],
    scenarios: ["rep-cars"],
    steps: [
      s(
        "Before pressing Create on Rep cars: as Tech Support open Payroll and write down CASEY ARAGON's row in By person (or note there is none). Then create Rep cars on this Testing page.",
        "Rep cars says Created.",
      ),
      SIGN_IN(REP, "Vehicles"),
      s(
        "Click Buyers & Sellers in the sidebar.",
        'Straight to Casey\'s own page (the address ends /reps/me): no board, no other rep. The OPEN CARS tile\'s small text ends "at cost (no pack)", and the note under "His cars" ends "At cost leaves out pack."',
      ),
      s(`Now ${ADDR("/reps/TEST REP C")}.`, "Still Casey's own figures, not TEST REP C's."),
      s(
        "Click Payroll in the sidebar.",
        'Only CASEY ARAGON\'s row; no "Pay run". Against what you wrote down:\n• Earned +$800\n• Due +$350\n• Waiting +$450\n(his TEST lines: $150 as buyer on TREPS001, TREPS002, TREPS003 and TREPS007; $100 as seller on TREPS004 and TREPS005)',
      ),
      s(
        'Go back to Buyers & Sellers and read "His commission".',
        '"On the next run" is exactly Payroll\'s Due and "Waiting on the gate" exactly Payroll\'s Waiting (same dollars; "Paid to date" is Payroll\'s Paid).',
      ),
      BACK_TO_SUPPORT,
    ],
  },
  {
    id: "role-title-admin",
    tab: "Roles",
    title: "Title admin: Titles only",
    roles: ["admin_title"],
    scenarios: ["titles-driveway"],
    steps: [
      SIGN_IN(TITLE, "Titles"),
      s("Read the left sidebar.", "Only Titles."),
      s(
        "Read the Titles page.",
        'Sale prices and money at stake are shown (e.g. TTITL002\'s Owed column $14,000 in "In the post"); the driveway table "Who sells driveway, and how fast they move" has no Gross column.',
      ),
      s('In "Find a vehicle" search TTITL004, click its VIN, type a note in Title notes and press "Save changes".', 'Toast "Title info saved".'),
      s(
        `Now ${ADDR("/vehicles")}; then do the same with /dashboard.`,
        'Refused both times: a red toast "Failed to load vehicles", then "Failed to load dashboard" (each with "Not permitted" under it); no car or figure is shown.',
      ),
      BACK_TO_SUPPORT,
    ],
  },
  {
    id: "role-transportation",
    tab: "Roles",
    title: "Transportation: Transport only, read only",
    roles: ["transportation"],
    scenarios: ["fc-costs"],
    steps: [
      s('As Tech Support, create Fleet Command costs and press "Pull now: Fleet Command" on its box on this Testing page.', 'Toast "Pulled from Fleet Command".'),
      SIGN_IN(TRANSPORT, "Transport"),
      s("Read the left sidebar.", "Only Transport."),
      s(
        'Read the Transport page and search "TEST TRANSPORT" in "Every load".',
        "All three legs, haulers, lanes and loads, including TEST TRANSPORT IN, TEST TRANSPORT OUT, TEST TRANSPORT KICK IN and TEST TRANSPORT KICK OUT. Nothing on the page edits a transport cost by hand.",
      ),
      s(
        `Now ${ADDR("/recon")}; then do the same with /vehicles.`,
        'Refused both times: a red toast "Failed to load the recon report", then "Failed to load vehicles" (each with "Not permitted" under it).',
      ),
      BACK_TO_SUPPORT,
    ],
  },
  {
    id: "role-d2d-admin",
    tab: "Roles",
    title: "D2D admin: Dealer to Dealer only",
    roles: ["d2d_admin"],
    scenarios: ["d2d-unwind"],
    steps: [
      SIGN_IN(D2D, "Dealer to Dealer"),
      s("Read the left sidebar.", "Only Dealer to Dealer."),
      s('Use the page: click the period pills and the Grouped pills, the "15%" pill, and open TD2DU001 from "Every deal".', 'Everything works; the "Add Deal" button is there.'),
      s(
        `Now ${ADDR("/dealers")}; then do the same with /payroll.`,
        'Refused both times: a red toast "Failed to load dealers", then "Failed to load payroll summary" (each with "Not permitted" under it).',
      ),
      BACK_TO_SUPPORT,
    ],
  },
  {
    id: "role-add-remove-group",
    tab: "Roles",
    title: "Add a group and remove it again",
    scenarios: [],
    steps: [
      s('Open Settings > Access. Press "Add a group" (top right of the "Groups" section), name it Test Group, start it empty and save with the reason "Test of groups".', 'In the "Groups" section a new row: Test Group, "What it is for" empty, People 0, Permissions 0, Kind "Added", with "Rename…" and a red "Remove…". The six built-in groups say "Built in" and have no Remove; Tech Support says "Always everything (fixed)". Permissions has a new column "Test Group".'),
      s('On the Full admin row, look for "Remove…".', 'There is none: a built-in group cannot be removed.'),
      s('In the Permissions grid, tick "Open Transport" in the Test Group column (reason "Test of groups").', 'Saved; nobody gets anything (nobody is in the group). The Test Group row shows Permissions 1.'),
      s('On the Test Group row press "Remove…".', 'A dialog "Remove the group Test Group?" says What happens (the group and its ticks are removed; Restore in the Change log puts it back) and What does NOT happen (nobody loses access; no other group or person changes). The red "Remove Test Group" button is greyed out.'),
      s('Type "Test of groups" in "Why?" and Test Group in "To confirm, type the group\'s name", then press "Remove Test Group".', 'Toast "Test Group removed"; the row and its Permissions column are gone. The Change log tab has "Access: group added" and "Access: group removed" rows with your reason, and both have a Restore button.'),
      s('On the "Access: group removed" row press "Restore" and give the reason "Test of groups".', 'Saved. Settings > Access has Test Group again: People 0, Permissions 1, "Open Transport" ticked in its column. The Change log has a new "Access: group added" row "Test Group (put back with its 1 ticked permission)", marked "a Restore".'),
      s('Remove Test Group again (as above) to leave Access as found.', 'Toast "Test Group removed"; the row is gone.'),
      s('(Optional) Add a group again, move one test login into it on the Users tab (Edit), then come back.', 'Its "Remove…" is greyed out; hovering says to move the person to another group first. Move them back, and Remove works again.'),
    ],
  },
  {
    id: "role-permission-change",
    tab: "Roles",
    title: "A group’s access follows its permissions",
    roles: ["admin_title"],
    scenarios: [],
    steps: [
      SIGN_IN(TITLE, "Titles"),
      s("Read the left sidebar.", "Only Titles."),
      BACK_TO_SUPPORT,
      s(
        'Open Settings > Access. In the Title admin column tick "Open Transport", give a reason (e.g. "titles team checks transport") and press "Give".',
        'The small dialog says "Nobody loses access they have now." and "1 person gets "Open Transport"". Toast "Saved".',
      ),
      s(
        'Sign in as "Title admin — Dev Title Admin" (sidebar box), without logging out first.',
        'The sidebar shows Transport and Titles. Transport opens with its numbers but has no "Import IN_TRANS", "Import OUT_TRANS" or "Import KICKED_TRANS" buttons: only seeing it was given; uploading its sheets is a separate permission ("Upload the transport sheets"). Every page hides its Import buttons the same way from anyone without that sheet\'s upload permission.',
      ),
      BACK_TO_SUPPORT,
      s(
        'Open Settings > Access and untick "Open Transport" for Title admin again: type Title admin and a reason in the red warning, press "Take away". Sign in as the Title admin once more.',
        'The warning said "1 person loses "Open Transport": Dev Title Admin". After signing in: only Titles in the sidebar again. Then sign back in as Tech Support.',
      ),
    ],
  },
  {
    id: "settings-book-setup",
    tab: "Settings",
    title: "Book setup: channels, markets, pack, channel rules and fleet accounts",
    scenarios: [],
    steps: [
      s('Signed in as Tech Support, open Settings (left sidebar) and click the "Book setup" tab at the top.', 'The address ends ?tab=book. A row of buttons (Channels, Markets, Pack, Channel rules, Fleet accounts, App channels) jumps to each of the six parts: Channels, Markets, Pack, Channel rules for the STOCK_DATA upload, Fleet accounts, and the channel the apps add cars on.\n• Channels: Wholesale, BC regular, BC fleet, BC driveway, Trade, and D2D (switched off), each with its number of cars\n• Markets: PHOENIX and DALLAS, shown as PHOENIX and DALLAS'),
      s('In "Pack", change the PHOENIX box on the Wholesale row from 250 to 275 and press "Save pack".', 'Nothing is saved yet: a red warning "Change the pack" says 2,253 cars affected, $3,243,020 still owed on them (local copy), and "Expected pack changes: 2,253 $250 → $275; 2,245 cars would turn red "doesn’t match"". The red "Save pack" button is greyed out.'),
      s('In the warning, type PACKS in the "Type Pack to confirm" box and "Phoenix pack goes up" in the "Why" box.', 'The red button stays greyed out: the word must be exactly Pack (capitals don’t matter).'),
      s('Change the word to Pack and press the red "Save pack". Then open Rules & Data Check (left sidebar) and read the card "What the build applies".', 'A "Saved" message ending "2,253 cars affected. The reason is in the change log." The first Rules line reads "Pack: $275 Phoenix wholesale · $350 everywhere else · never on D2D."'),
      s('Back in Settings, click the "Change log" tab at the top.', 'The newest row is "Book setup: pack", from "Wholesale PHOENIX $250" to "Wholesale PHOENIX $275", Why "Phoenix pack goes up", Cars 2,253, and a "Restore" button.'),
      s('Press "Restore" on that row, type Pack, give a reason (e.g. "testing restore") and press the red "Restore".', 'A "Saved" message. A new row "Book setup: pack" (marked "a Restore") goes back to $250, with your reason. In the "Book setup" tab the PHOENIX box on the Wholesale row shows 250 again, and the Rules line says $250.'),
      s('In the "Book setup" tab, under "Channels", change the name "BC driveway" to "BC driveway TEST" and press Save.', 'A red warning "Rename the channel "BC driveway" to "BC driveway TEST"": 190 cars affected, $408,550 still owed on them (local copy), "Renamed on the cars: 190 BC driveway → BC driveway TEST." It asks you to type BC driveway and give a reason.'),
      s('Type BC driveway, give a reason (e.g. "testing a rename") and press the red "Rename".', 'A "Saved" message ending "190 cars affected". The Dashboard’s Channel mix shows "BC driveway TEST" with the same number of cars, and the Buy Center board’s Driveway column is unchanged.'),
      s('Move your mouse over the Delete button on that row.', 'Delete is greyed out, and the message says cars use this channel, so it can only be switched off.'),
      s('Press "Reset to how it was set up" on Channels.', 'The same red warning (190 cars) asks you to type Channels and give a reason. After the red "Reset", the row reads "BC driveway" again, and the Dashboard Channel mix says BC driveway.'),
      s('In "Fleet accounts", press "Add an account", type SUMMIT FLEET and press "Save fleet accounts".', 'A red warning: 2 cars affected (local copy), "The next STOCK_DATA upload rewrites the channel on cars already in the book … 2 Wholesale → BC fleet." Press Cancel: nothing is saved. Press "Reset to how it was set up" on Fleet accounts, or reload the page, to drop the unsaved row.'),
      s('In "Channel rules", move the rule "FROM is exactly TRADE" to the top with its up arrow and press "Save rules".', 'No warning: a "Saved" message ending "No cars affected." It shows as rule number 1, and the "Change log" tab has a "Book setup: channel rules for the upload" row with Cars 0. Then press "Reset to how it was set up" on Channel rules and OK the question (it also says "No cars affected").'),
      s('At the bottom of the left sidebar, in "Local dev: sign in as", pick "Full admin — Dev Admin".', 'There is no Settings item in the sidebar: Settings is for Tech Support only.'),
      BACK_TO_SUPPORT,
    ],
  },
  {
    id: "settings-decisions-grouped",
    tab: "Settings",
    title: "Book Rules: every open choice in one place, grouped",
    scenarios: [],
    steps: [
      s('Signed in as Tech Support, open Settings and click the "Book Rules" tab.', 'Tabs read Connections, Book setup, Book Rules, Access, Users, Help, Change log (no Payroll tab). An intro box explains the "Starting choice" mark. Six cards in this order: Payroll, Dealer to Dealer, Cars and costs, Reps and people, Titles, Dealers, each with one line on what it covers.'),
      s('Read the badges on each choice.', 'The ticked answer of each choice is the one in use; the starting answer is marked "Starting choice". No choice says who asked or decided it (no person\'s name on any choice).'),
      s('In the Payroll card, find the payday preview at the bottom of the card. Pick "The Friday before" for a weekend payday.', 'The preview of the next paydays moves at once, the choice shows "Changed", and a toast says it was saved. Pick "The Monday after" again: back to "Starting choice".'),
      s('In "Cars and costs", find "What \"BC fleet\" means" and pick "Our standard car inventory".', 'Saved. From now on a car the CRM adds that is not on the DRIVEWAY register goes on BC fleet, and its channel note says "standard inventory". Cars already in the book keep their channel. Pick "Cars bought from a fleet account" again.'),
      s('Open the "Change log" tab.', 'Four new rows (two changes and two put back), each naming the group and the choice (Payroll: weekend payday; Cars and costs: what BC fleet means), with from / to and who.'),
    ],
  },
  {
    id: "settings-crm-channel-check-once",
    tab: "Settings",
    title: "The channel of CRM cars is set once, not confirmed per car",
    scenarios: [],
    steps: [
      s('Signed in as Tech Support, open Settings > Book Rules and find "Check the channel of each car the CRM adds" in "Cars and costs".', 'Two answers: "Not listed: use the channel the settings give it" (Starting choice, ticked) and "Listed on the CRM page for a person to confirm".'),
      s('Open the CRM tab.', 'No "Check the channel" card, even for cars the CRM added earlier.'),
      s('Buy a new car in the CRM (status Purchased) and press Pull now.', 'It joins the book with the channel the settings give it (e.g. BC regular) and goes on no list.'),
      s('Back in Book Rules pick "Listed on the CRM page for a person to confirm", buy another car in the CRM and press Pull now.', 'The CRM tab shows "Check the channel" with that car. Confirm it: it leaves the list. Put the setting back to "Not listed".'),
    ],
  },
  {
    id: "crm-driveway-answer-sets-channel",
    tab: "CRM",
    title: "The CRM buyer's \"Driveway purchase?\" answer sets the channel",
    scenarios: [],
    steps: [
      s('In the CRM, as tech support, turn on Settings > Driveway Purchase. In Stock Data, Settings > Book Rules "The channel of a car the CRM adds" is "Worked out".', 'Both saved.'),
      s('In the CRM, set a new car to Purchased and press Confirm in Check the Purchase without answering "Driveway Purchase?".', 'It stops with "Answer whether this is a driveway purchase." and the status is not changed.'),
      s('Answer Yes and confirm. On Stock Data\'s CRM page press Pull now and open the car.', 'The car is in the book on BC driveway. Its page in the CRM shows a "Driveway: Yes" chip beside Purchased.'),
      s('Buy another car in the CRM, answer No, Pull now.', 'It comes in on BC regular even if its VIN is on the DRIVEWAY register.'),
    ],
  },
  {
    id: "driveway-from-auction-or-fleet-command",
    tab: "Settings",
    title: "A CRM car's driveway channel from the Auction's location, or off driveway after a Fleet Command inbound transport",
    scenarios: [],
    steps: [
      s('Settings > Book Rules > Cars and costs: "Where a CRM car\'s driveway answer comes from" shows The CRM buyer\'s answer, and "A car Fleet Command transported in" shows No effect (both starting choices).', 'Nothing changes on any car while they stay so.'),
      s('Pick "The Auction\'s Driveway Vehicles location". Add a car from the CRM with no driveway answer, list it on the Auction at Driveway Vehicles, sell it, and Pull now on the Auction page.', 'The car moves from BC regular to BC driveway; its History says "driveway rule: the Auction lists it at Driveway Vehicles". Its pack follows if it was still the old channel\'s pack.'),
      s('Pick "Not a driveway car" for Fleet Command, give the car an inbound transport in Fleet Command and Pull now there.', 'It moves back to BC regular; History says "Fleet Command transported it in".'),
      s('Pay the car\'s buyer (a pay run), then change its Auction location.', 'The channel no longer moves.'),
    ],
  },
  {
    id: "bc-commission-rate-table",
    tab: "Settings",
    title: "Buy Center commission lines made from the rate table",
    scenarios: [],
    steps: [
      s("Settings > Book setup > Buy Center commission.", "Buyer $200, booker $100, searcher $0, agent $0, override $50 for BC regular, fleet and driveway; Override paid to is empty (Nobody) on a new database: no override line until a name is typed. Searcher and agent are hidden behind \"Show the 2 roles paid $0\". Change one, Save: the Change log lists it; Undo puts the boxes back before saving."),
      s("On People, open someone who books but is never paid (or any test person) and untick Paid Buy Center commission.", "Saved; the person's change list shows it, and the Settings card lists them under Not paid Buy Center commission. Where the book has the spreadsheet's lines, the card also offers to mark the people it never paid."),
      s('Settings > Book Rules > Payroll: turn on "Buy Center commission lines from the CRM" ("One person in two roles" on Paid for both).', "Saved; nothing happens to cars already in the book."),
      s("In the CRM buy a car where one person is buyer and booker; Pull now on the CRM page.", "On Buy Center the car has two lines: that person $300 (Buyer + Booker), the override $50, each added by Rate table with the roles in the note."),
      s("Buy another car with a different booker who is paid, and one whose booker is unticked on People; Pull now.", "The first: buyer $200, booker $100, override $50. The second: buyer $300 (the note names the booker who is not paid), override $50."),
      s("Pull the CRM again.", "No more lines (each car gets them once)."),
      s("Upload a BUY_CENTER_COMM sheet with a line for one of those cars.", "Its rate-table lines are replaced by the sheet's line."),
      s("Turn the setting off again.", "Back to typed and uploaded lines only."),
    ],
  },
  // 2026-12-15: the hand-entry dialog fills the amount from the rate table
  {
    id: "bc-entry-from-rate-table",
    tab: "Buy Center",
    title: "Add a commission: amount from the rate table",
    scenarios: [],
    steps: [
      s('On Buy Center press "Add a commission", type the VIN of a Buy Center car the CRM has (one person as buyer and booker) and press Find.', 'Person "Person (who gets this line)" is filled with the CRM\'s buyer; under it "In the CRM on this car:" lists each name with its roles (no nameless "Login 1234"). Amount is filled with 300. A box "What the rate table pays on this car (BC regular)" lists that person $300 (Buyer + Booker): only roles paid more than $0 are named.'),
      s("Type an override name in Settings first, then do the same on a car with a different booker.", 'The box lists the buyer, the booker and the override, each with its amount, and a "Save all 3 lines" button. Clicking a name fills Person and Amount.'),
      s("Type a different amount, then change Person.", "The typed amount stays (it is only filled while nobody has typed one)."),
      s("Save the line, then open the dialog again for the same car and person.", 'An amber note: "This car already has a Buy Center line for … $300. Saving adds another line on top." with links to the car\'s page and the person\'s Buy Center page.'),
      s("Type 250 and press the button, now called \"Update commission\".", 'Toast "Commission updated" … $300 → $250. Still one line for that person on the car (no second line); Activity > Change log: "Buy Center commission changed: … 300 → 250".'),
      s("Open the dialog again, tick \"Add it as an extra line on top instead\", amount 25, Save commission.", "A second line of $25 is added; the first stays $250."),
      s("Close the dialog and scroll down on Buy Center.", 'A card "Lines on cars not sold yet" lists both lines (VIN, channel, bought, person, $300, due or waiting, who typed it). Remove on one: it goes, the count drops by one.'),
    ],
  },
  {
    id: "wholesale-commission-from-apps",
    tab: "Settings",
    title: "Wholesale (sales) commission lines from the Auction and Fleet Command",
    scenarios: [],
    steps: [
      s("Settings > Book setup > Wholesale commission.", "Seller $100 per car, buyer 50% of the gross after the seller's commission. Change one, Save: the Change log lists it."),
      s('Settings > Book Rules > Payroll: turn on "Wholesale commission lines from the apps".', "Saved; cars sold before today are not touched. The card now lists sold cars it cannot do yet."),
      s("In Fleet Command set a Buyer on a car; in the Auction sell it (Wholesale) to a dealership that has a rep. Pull Fleet Command, then the Auction.", "The car has a seller line (the dealership's rep, $100) and a buyer line (Fleet Command's buyer, 50% of the gross minus $100)."),
      s("Add a recon cost to that car in Fleet Command and pull again.", "The buyer line goes down by half the cost; the seller line stays $100."),
      s("Sell a car whose Buyer in Fleet Command is the same person as the dealership's rep.", "No seller line; the buyer gets 50% of the whole gross."),
      s("Sell a car that has no Buyer in Fleet Command.", "Only the seller line; the card lists the car under Sold cars it cannot do yet, with no buyer in Fleet Command."),
      s("Upload a commission sheet (the STOCK_DATA export) with a row for one of those cars.", "The sheet's amounts replace the lines and later pulls leave that car alone."),
      s("Turn the setting off again.", "Back to the spreadsheet only; lines already made stay."),
    ],
  },
  {
    id: "long-lists-page",
    tab: "Settings",
    title: "Long lists show a page at a time",
    scenarios: [],
    steps: [
      s('CRM page: the card "Bought in the CRM, not in the book".', "Under the table: Showing 1-50 of the whole count, Rows per page, and page buttons. Page 2 shows the next 50; the filter box searches every row, not only the first 200, and goes back to page 1."),
      s("Open a number that lists cars (Buyers & Sellers, Dashboard, Rules, Titles, Recon).", "The dialog shows 100 cars to a page with the same pager."),
      s("People, Dealers, Dealer Names, Seller Payments, Titles owed, Upload History, Payroll's waiting lines, Recon / Transport lines not matched to a car.", "Each list longer than a page has the pager under it; a shorter list shows none."),
      s("Settings > Book setup > Buy Center commission.", "Roles paid $0 everywhere (searcher, agent) are hidden; the button shows them again."),
    ],
  },
  {
    id: "who-wins-order",
    tab: "Settings",
    title: "Who wins when a person, an app and the spreadsheet disagree",
    scenarios: [],
    steps: [
      s('Settings > Book Rules > Who wins: the starting choice is "A person, then the app, then the spreadsheet". Connections shows the order instead of the old switch.', 'Shown.'),
      s('On a sold car, type a different Sale price by hand, then Pull now on the Auction page and upload a STOCK_DATA sheet with another price for it.', 'The typed price stays; the upload\'s Import Report lists it as kept. The same for a typed channel or location (before, the sheet replaced those).'),
      s('Pick "The spreadsheet, then a person, then the app" and upload the sheet again.', 'The sheet\'s price replaces the typed one; History shows it.'),
      s('Pick "Whichever changed last". Type a new price, then upload the same sheet again.', 'The typed price stays (the sheet sent nothing new). Change that car\'s price in the sheet and upload: the sheet\'s new price replaces it.'),
      s('Put it back to the starting choice.', 'The Change log lists each change.'),
    ],
  },
  {
    id: "fleet-command-waiting-add-selected",
    tab: "Vehicles",
    title: "Add several Fleet Command cars at once",
    scenarios: [],
    steps: [
      s('Open Vehicles and press Show on "cars in Fleet Command waiting for purchase details". Tick two cars.', 'The button "Add selected (2)" is enabled. The box in the heading ticks or unticks every car in the list.'),
      s('Press Add selected (2), read the window, press Add 2.', 'A toast says 2 cars added and that each still needs its purchase price. Both leave the waiting list and are on Vehicles with VIN, stock #, Bought from, date, the wholesale channel and the pack; Purchase is blank.'),
      s('Open the Change log in Settings.', 'One "added" row per car, under your name.'),
    ],
  },
  {
    id: "add-vehicle-fills-from-apps",
    tab: "Vehicles",
    title: "Add Vehicle fills itself from the CRM, the Auction and Fleet Command",
    scenarios: [],
    steps: [
      s('Open Vehicles > Add Vehicle. Type the VIN of a car the CRM bought that is not in the book yet, then click into another box.', 'Under the VIN: "Found in CRM. Filled in: Purchase price (CRM), Purchase date (CRM), Bought from (CRM)…". Those boxes now hold the CRM\'s values.'),
      s('Clear the form, type a price in Purchase price first, then the same VIN.', 'Purchase price keeps what you typed; only the empty boxes are filled.'),
      s('Type the VIN of a car sold on the Auction.', 'Sale price and Sale date are filled from the Auction.'),
      s('Type the VIN of a car already in the book.', 'A red line says it is already in the book, with a link to open it.'),
    ],
  },
  {
    id: "dealers-from-auction",
    tab: "Dealers",
    title: "Dealers copied from the Auction, and matching the sheet's dealer names",
    scenarios: [],
    steps: [
      s('Open Auction (left sidebar) and press "Pull now". Wait for the message, then open Dealers.', 'The pull finishes with no "Dealers:" error. On Dealers, a card "Match dealer names" says how many dealers are in Stock Data, copied from the Auction (1,119 on the local copy). The "Dealers owing" tile shows the same amount as before the pull.'),
      s('In the dealer table, type Rusty in the search box and click "Rusty Eck Ford".', 'The dealer page has a card "On the Auction" with the city (Wichita, KS), phone, "Billing email: none on the Auction", "Auction purchases: 0", "Last purchase: none", "In the book: 32 cars, $421,675 owed on 17", and "Copied from the Auction (last pulled …)". Its tiles show the same figures as before the pull.'),
      s('On Rusty Eck Ford’s page, under "Send a statement", press "Email text" on "Everything sold".', 'The box shows "No billing email on the Auction" in place of a To: line (the general email reck@eckautogroup.com is NOT used), then the Subject and the text. Copy copies no To: line. Nothing is sent.'),
      s('Open Dealers, find "Roswell Honda" and click it.', '"On the Auction" shows "Auction purchases: 2", "Last purchase: 7/14/2026" and "In the book: 121 cars (119 sold; 2 with no sale date yet: …), $82,980 owed on 4" — the same 121 cars Match dealer names shows for it; the two named have no sale date, so "Every vehicle sold to this dealer" lists 119.'),
      s('Go back to Dealers and click "Match dealer names". Find JAY HATFIELD CHEV GMC PITTS and press "Link" next to "Jay Hatfield Chevrolet GMC of Pittsburgh".', 'A message says the name was linked. It leaves the "Unmatched names" list and shows under "Linked names" as linked by a person, with your email and today’s date. On Dealers, the row reads "Jay Hatfield Chevrolet GMC of Pittsburgh", with "also known as JAY HATFIELD CHEV GMC PITTS" under it. The tiles at the top are unchanged.'),
      s('Under "Linked names", press "Unlink…" on that row.', 'A red warning box opens: "Unlink "JAY HATFIELD CHEV GMC PITTS" from Jay Hatfield Chevrolet GMC of Pittsburgh", "30 cars affected, $55,240 still owed on them", and that nothing is deleted. The Unlink button in the box is greyed out.'),
      s('In the box, type JAY HATFIELD (only part of the name) and the reason "Test of the unlink guard".', 'The Unlink button stays greyed out. Change the name box to the whole name JAY HATFIELD CHEV GMC PITTS and clear the reason to "abc": still greyed out (a reason needs 5 or more characters).'),
      s('Type the reason "Test of the unlink guard" again and press Unlink.', 'A message says it was unlinked (archived). JAY HATFIELD CHEV GMC PITTS is back in "Unmatched names" with its 30 cars, and Dealers shows it by its sheet name again. Under "Linked names" the row is still there, faded, reading "Archived <today> by <your email>: “Test of the unlink guard” · 30 cars would link again", with a Restore button. "Recent changes" has an "unlink" row ending "why: “Test of the unlink guard”".'),
      s('Press Restore on that archived row.', 'A message says it was restored. The 30 cars are linked to Jay Hatfield Chevrolet GMC of Pittsburgh again (the name leaves "Unmatched names"; the Linked names row shows 30 cars and $55,240 on 2). "Recent changes" has a "restore" row. Then unlink it once more the same way (type the name, give a reason) to put the local copy back as it was.'),
      s('In "Unmatched names", press "Keep as local dealer" on MANHEIM, then click it on the Dealers tab.', 'Its page has a "Local dealer" card (not on the Auction). Then press "Unlink…" on MANHEIM under "Linked names": the warning says 3 cars, $25,370 owed, and that MANHEIM is a local dealer with no other name so it is archived too. Type MANHEIM and a reason and press Unlink: it goes back to "Unmatched names", and the archived row stays in Linked names with Restore.'),
      s('In "Unmatched names", press "Skip" on any name.', 'The name leaves the list and a "Show the 1 skipped" tick box appears. Tick it and press "Bring back" to return it.'),
      s('Look at a row under "Linked names" whose "How" column reads "the dealer’s own name on the Auction".', 'That row has no Unlink button (the Auction sends its own name with every pull).'),
      s('Open a dealer that has a billing email (Corwin Toyota of Bellevue) and press "Email text".', 'The text starts with a "To:" line showing the billing email (drewtynercorwin@gmail.com), then the Subject. Nothing is sent.'),
      s('On "Match dealer names", read the lines under the title.', 'One line says "Names that are close but not exactly the same are never linked by themselves — pick the right dealer here." (then a note on spellings that differ only by punctuation). Each suggestion shows "Auction purchases: N (last …) · In the book: N cars". For ROSWELL HYUNDAI (111 cars, $132,890 on 7) the two "Roswell HYUNDAI" stores show "Auction purchases: 2 (last 7/14/2026)" for the 1909 W 2nd St one and "Auction purchases: 0" for the Roswell one.'),
      s('Shared name, not linked yet. On the local Auction (localhost:8082, Admin > Dealerships), rename both "Roswell HYUNDAI (1909 W 2nd St)" and "Roswell HYUNDAI (Roswell)" to exactly "Roswell HYUNDAI". In Stock Data open Auction and press "Pull now", then open Match dealer names and find ROSWELL HYUNDAI.', 'ROSWELL HYUNDAI is still in "Unmatched names" (nothing linked it by itself) with a badge "Two (or more) Auction dealers share this name", and both Roswell HYUNDAI dealers are listed first, each "exactly this name", one with Auction purchases 2 and one with 0. Then rename them back on the Auction and pull again.'),
      s('Shared name, already linked. On the local Auction rename "Roswell Ford" to exactly "Roswell Honda", then press "Pull now" in Stock Data and open Match dealer names.', 'Nothing is unlinked: ROSWELL HONDA stays linked to Roswell Honda with its 121 cars ($82,980 on 4). A yellow line under the title says 1 linked name needs a check; ROSWELL HONDA is at the top of "Linked names" with "Needs a check: two Auction dealers share this name". "Recent changes" has one "needs check" row (a second pull does not add another). In "Dealer reports" > "Possible duplicate dealers", the group with the two Roswell Honda dealers is first and carries the same "Needs a check" line. Then rename it back to "Roswell Ford" on the Auction and pull again: the flag goes.'),
      s('In "Dealer reports", press "Possible duplicate dealers".', 'It says "Clean these up on the Auction; Stock Data only reads them." and lists 22 groups at 85% alike or more, including Roswell HYUNDAI (1909 W 2nd St) / Roswell HYUNDAI (Roswell), Cardinaleway Acura / Cardinaleway Acura Las Vegas and Cardinaleway Mazda / Cardinaleway Mazda Peoria, each dealer with its Auction id, city, Auction purchases, last purchase, cars in the book and owed. LaFontaine Chrysler Dodge Jeep Ram in Fenton and in Lansing are NOT paired (different cities). Clicking a dealer name opens it on the Auction (localhost:8082/dashboard/dealerships/<id>/edit) in a new tab. "Copy as CSV" copies every group.'),
      s('Press "No billing email" in "Dealer reports".', 'It says "43 dealers owing $4,940,685 have none", and that another 34 owed cars ($890,690) are under 15 sheet names not linked to a dealer yet. The first row is Rusty Eck Ford, $421,675 on 17, with its general email reck@eckautogroup.com shown for information only. "All dealers" lists 1,064. "Copy as CSV" copies the list on screen.'),
    ],
  },

  // ───────────────────────────── People ─────────────────────────────
  {
    id: "people-directory",
    tab: "People",
    title: "Everyone in the book has one record, and close spellings wait for a check",
    scenarios: [],
    steps: [
      s(
        'Click People in the left sidebar (under Rules & Data Check).',
        'Four tiles: PEOPLE (current), ARCHIVED 0, NAMES TO CHECK and LOGINS TO CHECK, with counts from the local copy of the book. Then a card "Names to check".',
      ),
      s(
        'Read the cards in "Names to check".',
        'Each says where the name was typed (sheet and column, how many rows) and asks "Is … really X?" with why:\n• CODY GRANADO: CODY GRANADOS (1 letter different), 13 rows in the BOOKER column of the LEAD_SOURCE sheet\n• MARILENA: MARILENA TREVINO (the first name only), 2 rows in the COMMISSIONS column of the Buy Center commission sheet\n• STEPEHN RUSSO: STEPHEN RUSSO (2 letters different), 1 row there\n• SLATER C: SLATER COLBY (the same first name and an initial), unless someone already answered it\nAARON CARO (392671) is NOT asked: the same name with a number in brackets is matched to AARON CARO by itself (open AARON CARO: it is one of his names, "from the book").',
      ),
      s('In the "People" card type ONKEN in the box "Find a person or a spelling".', 'One person: JAMES ONKEN, Names "JAMES ONKEN", Used on "Buy Center commissions …" with a count.'),
      s('Clear the box and click CASEY ARAGON.', 'His row opens: "Names in the book (1)": CASEY ARAGON, How "from the book", Used on "Buyer on cars 726 · Wholesale buyer commissions 720 · Seller on cars 481 · Wholesale seller commissions 235 · Rep name on a Stock Data login 1". Then Stock Data login casey.wholesale@stockdata.local; CRM user, Auction user and Fleet Command user "not linked yet (next step)".'),
    ],
  },
  {
    id: "people-link-unlink",
    tab: "People",
    title: "Link a name to a person, and take it off again",
    scenarios: [],
    steps: [
      s('Open People and note the NAMES TO CHECK tile. In "Names to check", on MARILENA, press "Yes, same person" next to MARILENA TREVINO.', 'Message ""MARILENA" now counts as MARILENA TREVINO". MARILENA leaves Names to check (the tile is 1 lower).'),
      s('In the "People" card type MARILENA and click MARILENA TREVINO.', 'Names: "MARILENA TREVINO / MARILENA". In "Names in the book (2)", MARILENA says How "linked by hand" with your email and the time. Total went up by 2.'),
      s('Press "Unlink…" on the MARILENA row. Type abc in the reason box.', 'An amber box: "Take "MARILENA" off MARILENA TREVINO? It goes back to Names to check; nothing in the book changes." The Unlink button stays greyed out (a reason needs 5 characters or more).'),
      s('Change the reason to "Test of unlink" and press Unlink.', 'Message that it was taken off. MARILENA is back in Names to check (the tile back to what you noted), still suggesting MARILENA TREVINO. "Recent changes" at the bottom has "linked" and "unlinked" rows with your email.'),
      s('Open Activity > Change log and pick "People" in the "Every tab" drop-down.', 'Rows "Linked a name to a person" and "Unlinked a name from a person" by you.'),
    ],
  },
  {
    id: "people-skip-rename-left",
    tab: "People",
    title: "Skip a name, rename a person, archive and restore someone (nothing is deleted)",
    scenarios: [],
    steps: [
      s('Open People. On STEPEHN RUSSO press "Not a person", type "Test skip" and press "Set aside".', 'It leaves Names to check. A card "Names set aside as not a person (1)" appears; open it: STEPEHN RUSSO · used on 1 · skipped by you · "Test skip", with "Bring back".'),
      s('Press "Bring back".', 'It is back in Names to check and the Skipped card is gone.'),
      s('Click CASEY ARAGON in the People card. In the box under his links type Casey Aragon and press "Rename".', 'His row now reads "Casey Aragon", and his names still include CASEY ARAGON (from the book), so his Total is unchanged.'),
      s('Type CASEY ARAGON back in the box and press "Rename".', "The name shown is CASEY ARAGON again; still one name, same total."),
      s('Press "Archive…" (red).', 'A dialog "Archive CASEY ARAGON?" explains What happens (listed under Archived; nothing deleted; Restore undoes it), What does NOT happen (no login turned off, no pay changed), and lists his logins, each "Still active" in red or "Already off", with where to turn it off. The red "Archive CASEY ARAGON" button is greyed out.'),
      s('Read the red box under "Their logins".', 'A tick box "Also turn off their Stock Data login (casey.wholesale@stockdata.local)", unticked, and under it in red: "Not ticked: CASEY ARAGON is only archived here and can still sign in to Stock Data with casey.wholesale@stockdata.local."'),
      s('Tick the box.', 'The red line goes; instead: "Casey Aragon (dev) is signed out at once and cannot sign in until turned back on. Nothing they did is removed." The button now reads "Archive CASEY ARAGON and turn off the login". Untick it again for this test (so his login stays on).'),
      s('Type "Test of archive" in "Why?". Then type casey aragon (any capitals) in "To confirm, type the name".', 'The button stays greyed out until both are filled, then can be pressed. (Press Cancel instead and nothing changes.)'),
      s('Press "Archive CASEY ARAGON". Then set the drop-down above the list (it says Current) to Archived.', 'ARCHIVED tile 1. Casey is listed under Archived with a grey "Archived" label, with all his names and the same total. Nothing about his cars or pay changes.'),
      s('Click him, press "Restore…", type "Test of restore" in "Why?" and press "Restore CASEY ARAGON". Set the drop-down back to Current.', "ARCHIVED 0 and he is back in the list. His logins are as they were (Archive never turned them off)."),
    ],
  },
  {
    id: "people-crm-logins",
    tab: "People",
    title: "Each person's CRM login, matched by the CRM's own id",
    scenarios: [],
    steps: [
      s('Open CRM (left sidebar) and press "Pull now". Then open People.', 'Toast "Pulled from the CRM". In the People list, the column "CRM login" shows ✓ and an email for people whose name in the book is exactly a CRM login\'s name, e.g. JAYSON HOLCOMB ✓ jayson@valleycargroup.com and DERREK WALMER ✓ Derrek@valleycargroup.com (on the local copy). DARREN COLBY has two (two CRM logins with his name).'),
      s('Click JAYSON HOLCOMB.', 'Under "CRM login": Jayson Holcomb, jayson@valleycargroup.com, "· the same name as one of theirs" and the time, with an "Unlink…" button.'),
      s('Scroll up to "Logins to check".', 'CRM logins that worked a purchased car but whose name is nobody\'s in the book, each with "Which person in the book is this login?" and three choices. On the local copy: Legacy Buyer (legacy.buyer@example.local, the buyer on 36 purchased cars …), Demo User, Test User and others.'),
      s('On "Demo User" press "Not a real person (test or placeholder login)", type "a demo login" and press "Set aside".', 'It leaves Logins to check. Under the card, "Logins set aside (1)" lists it with your email and "a demo login", with "Bring back". Press "Bring back": it is back.'),
      s('Open CRM, Auction and Fleet Command (left sidebar) and press "Pull now" on each, then come back to People.', 'The Fleet Command login column now shows ✓ and an email for most reps, e.g. CASEY ARAGON ✓ casey@valleycargroup.com, "the same name as one of theirs". Where the same email is already one of a person\'s logins in another app it is matched by that: e.g. JAYSON HOLCOMB\'s Fleet Command login says "the same email as their other login" (his CRM login has jayson@valleycargroup.com). Nobody had to press anything.'),
      s('Click CASEY ARAGON in the People list and press "Add a CRM login…". Type part of a name or email in the box.', 'A list of the CRM\'s logins nobody is matched to yet, each with its email, how many purchased cars it worked, and "(deleted in the app)" for a deleted login. Press Cancel without saving (or pick one, Save, then Unlink… it with a reason to put it back).'),
    ],
  },
  {
    id: "people-count-as-one",
    tab: "People",
    title: "Every spelling of a person counts as that person in the totals",
    scenarios: [],
    steps: [
      s('Open Payroll (Wholesale lane) and look for AARON CARO in the summary.', 'One row AARON CARO. There is no separate row "AARON CARO (392671)": that spelling is one of his names on People, so its lines are in his row.'),
      s("Open Buy Center, pick the year MARILENA TREVINO's cars are in, and note her commission and car count.", 'Note the figures. MARILENA on her own is a separate spelling (held off the board under 3 cars).'),
      s('Open People. In "Names to check", on MARILENA press "Yes, same person" next to MARILENA TREVINO. Go back to Buy Center and reload the page.', "MARILENA TREVINO's figures now include MARILENA's 2 rows. The totals at the bottom are the same as before."),
      s('Open Settings > Book Rules. Under "Who a typed name is, in every total" (Reps and people) pick "By spelling". Wait 15 seconds, then reload Buy Center and Payroll.', 'MARILENA TREVINO is back to the figures you noted, and Payroll has a row "AARON CARO (392671)" beside AARON CARO. Every total at the bottom is unchanged.'),
      s('Pick "By person (People)" again. On People, Unlink… MARILENA from MARILENA TREVINO with a reason, to put the book back as it was.', 'Buy Center and Payroll are as at the start of this test.'),
    ],
  },
  {
    id: "people-add-by-hand",
    tab: "People",
    title: "Add a person who is in no sheet and has no login, and give them a bonus",
    scenarios: [],
    steps: [
      s('Open People. In the People card, type Casey in "Add a person" and press Add.', 'Red message "Type their first and last name."'),
      s('Type Casey Aragn and press Add.', 'An amber box: "CASEY ARAGN is close to someone already here: CASEY ARAGON (1 letter different)", with Cancel and "It is someone else: add them". Press Cancel: nothing is added.'),
      s('Type Pat Testhire and press Add.', 'Toast "Pat Testhire added to People". Search Pat: one person, no logins, nothing used yet. Recent changes has "added" by you.'),
      s('Open Payroll > Pay run (Wholesale). Scroll below the pay sheets to "Add a bonus for someone not on this run". Pick Pat Testhire, type 250 and "Test bonus", press Add bonus.', 'Toast "Bonus added". A pay sheet PAT TESTHIRE appears with no cars, the bonus $250.00 and total $250.00, asking for payment details like any other sheet. Pat is no longer offered in the picker.'),
      s("Press \"remove\" on Pat's bonus line. On People, find Pat Testhire, then archive Pat with a reason.", 'The sheet is gone from the run. Before archiving, Pat\'s row says Used on 0 again (a removed bonus is not counted). Then Pat is under Archived.'),
    ],
  },
  {
    id: "people-access",
    tab: "People",
    title: "Who can see People and who can change it",
    scenarios: [],
    steps: [
      SIGN_IN(ADMIN, "Dashboard"),
      s('Click People in the sidebar and open Names to check and any person.', 'Full admin can read everything, but there are no Link, New person, Skip, Unlink, Rename or Archive left buttons ("Manage People" is Tech Support only at first).'),
      BACK_TO_SUPPORT,
      s('Open Settings > Access and find the heading "People".', 'Two rows: "Open People" (ticked for Tech Support and Full admin) and "Manage People" (Tech Support only).'),
    ],
  },

  // ───────────────────────────── Activity ─────────────────────────────
  {
    id: "activity-on-now",
    tab: "Activity",
    title: "Who is on now",
    scenarios: [],
    steps: [
      s(
        'Click Activity, the last item in the left sidebar. It opens on the "On now" tab.',
        'Four tiles: ON NOW, SIGNED IN TODAY, FAILED SIGN-INS TODAY, CHANGES TODAY. SIGNED IN TODAY says "of N people who can sign in" and never counts more than N (a turned-off login is in neither number). Under them a card "On now" with your own row:\n• Person: Dev Tech Support, with a green dot and support@stockdata.local under it\n• Group: Tech Support\n• Last seen: just now\n• On page: Activity (the page you are on now; after a move to another page it changes within a few seconds)\n• Browser: the browser you are using, e.g. "Chrome on Windows"\n• IP address: a number like 172.21.0.1 (on this local copy it is the Docker network)\n• Place: "—" (a local address has no place; on the live site it shows a city, e.g. "Phoenix, AZ, US")',
      ),
      SIGN_IN(ADMIN, "Dashboard"),
      s('Wait until the Dashboard has loaded, then sign back in as Tech Support: in "Local dev: sign in as" pick "Tech Support — Dev Tech Support", and click Activity in the sidebar.', 'The "On now" card has two rows: Dev Tech Support (On page: Activity) and Dev Admin (Group: Full admin, Last seen "just now" or "1 min ago", On page: Dashboard). The ON NOW tile says 2.'),
      s('Click the "People" tab (next to "On now").', 'One row per person who can sign in, most recently on first. Dev Tech Support and Dev Admin each have a green dot and a green "On now" label; anyone who was never on says "never" under "Last on". "Last sign-in" is the last sign-in with a password: a login only ever used through "Local dev: sign in as" (this local copy) says "never" there, though its sign-ins are counted.'),
      s('Click the Dev Admin row.', 'A list "Visits by Dev Admin (latest 200)" opens under the row with today\'s visit: When (today\'s date and time), On page: Dashboard, Browser, IP address, Place. Click the row again to close it.'),
    ],
  },
  {
    id: "activity-sign-ins",
    tab: "Activity",
    title: "Sign-ins: failed sign-ins and signing out are kept",
    scenarios: [],
    steps: [
      s('Open Activity and write down the number on the FAILED SIGN-INS TODAY tile.', "A number, e.g. 0."),
      s('Press "Log out" at the bottom of the left sidebar.', "The sign-in page opens."),
      s('Type the email support@stockdata.local and the password wrong-password-1, and press "Sign in".', 'A red message "Invalid email or password". You stay on the sign-in page.'),
      s('Clear both boxes, type the email nobody.test@test.stockdata.local and the password test12345, and press "Sign in".', 'The same message "Invalid email or password" (the sign-in page never says whether an email exists).'),
      s('Under the Sign in button, in "Local dev: sign in as", pick "Tech Support — Dev Tech Support". Then click Activity and open the "Sign-ins" tab.', 'The newest rows, top to bottom (column "What"):\n• Signed in (local picker): Dev Tech Support\n• Failed sign-in: nobody.test@test.stockdata.local, Why "No one has this email"\n• Failed sign-in: Dev Tech Support, support@stockdata.local, Why "Wrong password"\n• Signed out: Dev Tech Support\nEach row has When (today), Browser, IP address and Place. No password is shown anywhere.'),
      s('In the drop-down that says "Everything", pick "Failed sign-ins". Then type nobody in the box "Find a person, email, IP or place".', 'With "Failed sign-ins": only red "Failed sign-in" rows. After typing nobody: only the nobody.test@test.stockdata.local row(s).'),
      s('Click the "On now" tab.', "FAILED SIGN-INS TODAY is 2 more than you wrote down."),
      s('Click the "People" tab and find Dev Tech Support.', 'Its "Failed" column counts the wrong password (in red), and its "Sign-ins" number is underlined. Click that number: the Sign-ins tab opens showing only Dev Tech Support, with a button "Showing one person · show everyone".'),
    ],
  },
  {
    id: "activity-change-log-car",
    tab: "Activity",
    title: "Change log: a car edited by hand, field by field",
    scenarios: ["auction-own-sale"],
    steps: [
      s(`${CREATE("Auction sale of our car")} Do not pull yet.`, 'The scenario box says Created.'),
      s('Click Vehicles, type TESTAOWN000000002 in the search box and click the VIN. Press "Edit" (top right of the car page).', 'The edit form for TESTAOWN000000002 opens, with Sale price 19000 and Origin PHOENIX, AZ.'),
      s('Change Sale price to 19500, replace the Origin with ACTIVITY TEST, and press "Save changes".', 'A message that the car was saved; the car page shows Sale price $19,500.'),
      s('Click Activity in the sidebar and open the "Change log" tab.', 'The newest row:\n• When: just now\n• Who: Dev Tech Support (support@stockdata.local under it)\n• Tab: Vehicles\n• What: Edited a car\n• Record: TESTAOWN000000002 · TAOWN002 (underlined)\n• Changed: Origin, Sale price'),
      s('Click that row.', 'A table opens under it:\n• Origin: Before PHOENIX, AZ, After ACTIVITY TEST\n• Sale price: Before 19000.00, After 19500\nBefore is in red, After in green. Under it: IP address. Click the row again to close it.'),
      s('Click the underlined record TESTAOWN000000002 · TAOWN002.', "The car's page opens. Its History card also has the two hand edits (Sale price, Origin) with your email."),
      s('Back on Activity > Change log, type TAOWN002 in the box "Find a person, VIN, stock #, field or value".', 'Only changes to TAOWN002 are listed (your edit, and any older ones to that car).'),
      s('Clear the box. In the drop-down "Every tab" pick Vehicles; in "Everyone" pick Dev Tech Support.', "Only car edits made by Dev Tech Support are listed. Put both drop-downs back to Every tab / Everyone."),
      s('On this Testing page press "Clear" on Auction sale of our car.', 'The test cars are removed. The Change log keeps the edit (the record name is still shown, but the car page no longer opens: the car is gone). The change log is never cleared.'),
    ],
  },
  {
    id: "activity-change-log-title-setting",
    tab: "Activity",
    title: "Change log: a title edit and a setting, before and after",
    scenarios: ["auction-own-sale"],
    steps: [
      s(`${CREATE("Auction sale of our car")}`, 'The scenario box says Created.'),
      s('Click Titles in the sidebar. In the card "Find a vehicle" (near the bottom) type TAOWN001, press "Search" and click the VIN TESTAOWN000000001. On its title page type ACTIVITY TEST in "Title notes", pick "AZ — Arizona" in "Title state", and press "Save changes".', 'A message "Title info saved".'),
      s('Open Activity > Change log.', 'The newest row: Tab "Titles", What "Edited a title", Record TESTAOWN000000001 · TAOWN001, Changed "Title state, Title notes". Click it: Title state Before "blank", After AZ; Title notes Before "blank", After ACTIVITY TEST.'),
      s('Open Settings (sidebar) > Help tab. Click the switch "Explanations on labels for everyone" once, then click it again to put it back.', 'Two "Saved" messages.'),
      s('Open Activity > Change log.', 'The two newest rows are Tab "Settings", What "Changed a setting", Record "Explanations on labels for everyone". Click the older of the two: Switched on, Before No, After Yes (or Yes → No if it was on). The newer one is the other way round.'),
      s('On this Testing page press "Clear" on Auction sale of our car.', "The test data goes; the change log rows stay."),
    ],
  },
  {
    id: "activity-change-log-feeds-uploads",
    tab: "Activity",
    title: "Change log: Pull now, and what the feeds wrote onto cars",
    scenarios: ["auction-own-sale"],
    steps: [
      s(`${CREATE("Auction sale of our car")} Then press "Pull now: Auction" on its box.`, 'Toast "Pulled from Auction".'),
      s('Open Activity > Change log.', 'Near the top: a row Tab "Testing", What "Pulled a feed from Testing", and above or below it "Created test data" (both by Dev Tech Support). Click the Pull row: "Result" lists what the pull did, e.g. "sales 2 · cars updated 2 · fields written 5" (sales can be more when other scenarios\' sales are on the Auction too).'),
      s('Tick "What the feeds wrote" (right of the date boxes; clicking the words ticks it too). Type TAOWN001 in the find box.', 'A row with Who "Auction feed" (a blue "feed" label), Tab "Auction", What "The Auction feed changed a car", Record TESTAOWN000000001 · TAOWN001, Changed "Buy fee, Sale date, Sale price +1 more". Click it:\n• Buy fee: Before blank, After 325\n• Sale date: Before blank, After 2026-09-28 (2 days before the test date)\n• Sale price: Before blank, After 20575\n• Sold to: Before blank, After TEST DEALER AUCTION\nand "Source: Auction feed".'),
      s('Clear the find box. With "What the feeds wrote" still ticked, open the "Everyone" drop-down and pick "The feeds and the upload only".', "Only feed rows (blue feed label): the Auction, CRM and Fleet Command feeds and the STOCK_DATA upload, never a person."),
      s('Untick "What the feeds wrote".', "The feed rows go; only people's changes are listed."),
      s('Optional, needs a sheet: on Recon press the PDI upload and pick a PDI file. Then open Activity > Change log.', 'A row Tab "Recon", What "Uploaded a recon sheet"; clicking it shows File (the file name and size) and Result (the rows read and added).'),
      s(
        'On this Testing page press "Clear" on Auction sale of our car. Then open Activity > Change log, tick "What the feeds wrote" and type TAOWN001 in the find box.',
        'The test data goes; the change log rows stay. The "Auction feed" row for TESTAOWN000000001 · TAOWN001 is still there with the same Before / After values, now with the line "The car was test data; removed since by Clear on the Testing tab." (its Record is no longer a link: the car is gone). Untick the box: that row goes with the other feed rows.',
      ),
    ],
  },
  {
    id: "activity-access",
    tab: "Activity",
    title: "Only people given Open Activity can see it",
    scenarios: [],
    steps: [
      SIGN_IN(ADMIN, "Dashboard"),
      s('Look down the left sidebar.', 'There is no "Activity" item (Full admin does not have "Open Activity" until Tech Support gives it).'),
      s(`Go to the Activity page by typing its address: ${ADDR("/activity")}.`, 'The page does not show anyone\'s activity: the tiles do not load and a red message "Not permitted" appears.'),
      BACK_TO_SUPPORT,
      s('Open Settings > Access. Find the heading "Activity" in the permission list.', 'One row "Open Activity", ticked for Tech Support only (Tech Support\'s column is always all ticked).'),
    ],
  },
  // 2026-12-15: Settings changes in the change log are Tech Support only, whoever else can open Activity
  // 2026-12-15: changes proposed from outside Stock Data (the Vehicle Buyers MCP), approved here
  {
    id: "proposals-review",
    tab: "Activity",
    title: "Proposed changes: approve as sent, approve edited, reject",
    scenarios: ["proposals"],
    steps: [
      s('Look down the left sidebar and click "Proposed Changes".', '"Proposed changes (2)". Two cards for TESTPROP000000001, each "Proposed by TEST PROPOSER": "Change to the car" (Why: price was wrong on the bill of sale) and "Buy Center commission".'),
      s('On "Change to the car" read the table.', "Paid for: Now —, Proposed today. Purchase price: Now 9000.00, Proposed 9500. The car itself still has $9,000 and no paid-for date (open it from the VIN link)."),
      s('Change 9500 to 9400 and press "Approve with my changes".', 'Toast "Approved: Applied with your changes." The card moves to Decided: "Asked: Purchase price 9500, Paid for … Applied: Purchase price 9400 …", Approved by you. The car now has $9,400 and paid for today; its History shows both, set by you; Activity > Change log: "Approved a change proposed by TEST PROPOSER (edited first)".'),
      s('On "Buy Center commission" read the line under the boxes.', '"Lines on this car now: TEST REP A $200. Approving changes TEST REP A\'s unpaid line typed in by hand; it does not add a second."'),
      s('Type a note "Use $250" and change Amount to 250; press "Approve with my changes".', "Buy Center > Lines on cars not sold yet: TEST REP A $250 on TESTPROP000000001, one line only. Decided shows Asked $300, Applied $250, with your note."),
      s("Clear the scenario on the Testing tab.", "The car, its lines and both proposals are gone."),
    ],
  },
  {
    id: "proposals-access",
    tab: "Activity",
    title: "Only Tech Support reviews proposed changes",
    scenarios: [],
    steps: [
      SIGN_IN(ADMIN, "Dashboard"),
      s("Look down the left sidebar.", 'No "Proposed Changes" (Tech Support only, while its switch on Settings > Access is on).'),
      BACK_TO_SUPPORT,
    ],
  },
  {
    id: "activity-settings-tech-only",
    tab: "Activity",
    title: "Settings changes in the change log: Tech Support only",
    scenarios: [],
    steps: [
      s('As Tech Support open Settings > Book setup > Buy Center commission, change Buyer (BC regular) to 201 and Save, then put it back to 200 and Save.', 'Toast "Saved" both times.'),
      s('Open Activity > Change log.', 'Two rows by you, Area "Settings", What "Changed the Buy Center commission rates" (not "PUT /api/settings/bc-rates"). The Area filter lists Settings.'),
      s('In Settings > Access tick "Open Activity" for Full admin (reason "test"). Sign in as a Full admin and open Activity > Change log.', 'No Settings rows at all and no "Settings" in the Area filter; other areas (Vehicles, Seller Payments...) are listed as before.'),
      BACK_TO_SUPPORT,
      s('In Settings > Access untick "Open Activity" for Full admin again (reason "test done").', 'Toast "Saved".'),
    ],
  },
  // payroll package (2026-12-04)
  {
    id: "payroll-retail-run",
    tab: "Payroll",
    title: "Retail run: funded, sale paid date, waiting",
    scenarios: ["payroll-extra"],
    steps: [
      s(`${CREATE("Payroll: retail and a losing car")} Then open Settings > Book Rules and look at the Payroll group.`, 'The scenario box says Created. In the Payroll group none of the settings says "Changed": each has its "Starting choice" ticked ("The Monday after", "Stays on the holiday", "Taken off the buyer\'s pay", "The Retail run, once funded", "On its funded date, or its sale paid date if none is typed", "Waits until a delivered date is typed").'),
      s('Click Payroll in the sidebar. In "Pay run" click the round "Retail" pill and, under Include, "Everything outstanding". Press Ctrl+F and type TEST REP E.', 'Gate: "funded by the bank, or cash in the bank". TEST REP E\'s sheet has two lines (columns Stock, VIN, Role, Sold to, Funded, Commission; no Collected column):\n• TPAYX001, buyer, TEST DEALER PAYROLL X, funded 4 days before the test date, $150.00\n• TPAYX002, buyer, TEST DEALER PAYROLL X, funded 3 days before the test date (its sale paid date), $120.00\n"Pays this period · $270.00".'),
      s('In "Waiting — earned, gate not met" press "Show" and type TPAYX in its find box.', 'One line: TPAYX003, TEST REP E, Waiting on "not funded yet", $100.00.'),
      s('Click the round "Wholesale" pill (Everything outstanding) and find TEST REP E and TEST REP F.', 'TEST REP E: one line, TPAYX004 seller $100.00. TEST REP F: one line, TPAYX004 buyer -$250.00 (red). No TPAYX001 to TPAYX003 here: retail cars are paid on the Retail run.'),
      s('Open Settings > Book Rules (Payroll) and under "A retail car counts as funded" pick "Only on a funded date typed on the car". Back on Payroll, click "Retail".', 'Toast "Saved". TEST REP E now has only TPAYX001 ($150.00); TPAYX002 ($120.00) has moved to Waiting, "not funded yet", beside TPAYX003.'),
      s('Open Vehicles, search TPAYX002, click its VIN and press "Edit". Type yesterday in "Funded date" (shown for an existing car only, beside the help "Retail cars only…") and press "Save changes". Back on Payroll, click "Retail".', 'Toast "Vehicle updated". TPAYX002 is back on TEST REP E\'s sheet with its Funded date, $270.00 again, with the switch still off.'),
      s('Open Settings > Book Rules (Payroll) and under "Cars with a RETAIL GROSS are paid on" pick "The Wholesale run, like any other car". Back on Payroll, click "Retail", then "Wholesale".', 'Retail: a grey note "The Retail lane is switched off in Settings > Book Rules (Payroll), so cars with a retail gross pay in the wholesale lane." and no sheets. Wholesale: TPAYX001, TPAYX002 and TPAYX003 are in Waiting (not delivered, since they now wait on the wholesale gate).'),
      s('In Settings > Book Rules (Payroll) pick the "Starting choice" again in both. Then on this Testing page press "Clear" on Payroll: retail and a losing car.', 'Neither says "Changed" any more; the test data goes.'),
    ],
  },
  {
    id: "payroll-negative-buyer",
    tab: "Payroll",
    title: "A losing car's negative buyer commission: taken off pay, or held",
    scenarios: ["payroll-extra"],
    steps: [
      s(`${CREATE("Payroll: retail and a losing car")} On Payroll, in "Pay run", click "Wholesale" and "Everything outstanding"; Ctrl+F TEST REP F.`, 'TEST REP F has a sheet: TPAYX004, buyer, -$250.00 in red, "Pays this period · -$250.00".'),
      s('Open Settings > Book Rules (Payroll) and under "A car that lost money: the buyer\'s negative commission" pick "Not taken off pay (listed apart)". Back on Payroll, click "Wholesale".', 'TEST REP F has no sheet. A card "Negative buyer commission not taken off pay · 1 · -$250.00" lists TPAYX004 with the note that these show as $0 and stay unpaid. TEST REP E still has TPAYX004 seller $100.00. The Run total no longer includes the -$250.00.'),
      s('Open Settings > Change log.', 'The newest row is "Payroll: take a negative buyer commission off pay", switched off, by you. Activity > Change log has it too ("Changed a payroll setting").'),
      s('In Settings > Book Rules (Payroll) pick "Taken off the buyer\'s pay" again. Back on Payroll, click "Wholesale".', 'TEST REP F\'s sheet is back with -$250.00 (nothing was lost while it was off), and the "not taken off pay" card is gone.'),
      s('On this Testing page press "Clear" on Payroll: retail and a losing car.', "The test data goes."),
    ],
  },
  {
    id: "payroll-weekend-holiday-settings",
    tab: "Payroll",
    title: "Weekend and bank holiday paydays (Settings > Book Rules (Payroll))",
    scenarios: [],
    steps: [
      s('Open Settings > Book Rules. At the bottom of the Payroll group, look at the box "The next paydays, with these settings".', 'Three lists: "Wholesale (1st and 15th)", "Buy Center and Retail (every other Friday)", "Next US bank holidays". A Wholesale payday on a weekend says "(moved off Saturday …)" or "(moved off Sunday …)" and shows the Monday after. The note above reads "A payday on a Saturday or Sunday is paid the Monday after. Bank holidays are not moved."'),
      s('Under "A payday that falls on a Saturday or Sunday is paid" pick "The Friday before".', 'Toast "Saved". The note says "the Friday before" and a weekend Wholesale payday now shows the Friday before it.'),
      s('On Payroll, in "Pay run" click "Wholesale" and type 11/15/2026 (a Sunday) in the Pay date box.', 'The Cycle line ends "· scheduled Sunday 11/15/26, paid Friday 11/13/26". Under it the rule in words, then "Working assumption until it is decided; Tech Support can change it in Settings > Book Rules (Payroll)."'),
      s('Back in Settings > Book Rules (Payroll) under "A payday on a US bank holiday" pick "Moves off the holiday". On Payroll type 1/1/2027 (New Year\'s Day, a Friday) in the Pay date box.', 'The Cycle line says "scheduled Friday 1/1/27 (New Year\'s Day), paid Thursday 12/31/26".'),
      s('In Settings > Book Rules (Payroll) pick "The Monday after". On Payroll type 1/1/2027 again.', '"scheduled Friday 1/1/27 (New Year\'s Day), paid Monday 1/4/27".'),
      s('Put it back: in Settings > Book Rules (Payroll) pick "Stays on the holiday" (The Monday after is already picked).', 'No Payroll setting says "Changed". Settings > Change log has a row for each change you made.'),
    ],
  },
  {
    id: "payroll-packet-uploads",
    tab: "Payroll",
    title: "The payroll packet: PAYROLL, BC_PAID and CHG_COLLECTED uploads",
    scenarios: [],
    steps: [
      s('Needs the PAYROLL, BC_PAID and CHG_COLLECTED sheets saved as CSV (the 17 Sept files). On Payroll scroll to the card "The payroll packet — cheques as they went out".', 'Three rows, PAYROLL, BC_PAID and CHG_COLLECTED, each with an "Import …" button, an export button and "not uploaded yet" (or the last upload\'s date, who and rows).'),
      s('Press "Import PAYROLL" and pick the PAYROLL CSV.', 'A result like "16 cheques in 2 run(s), $25,994.45 before tax; 4 hourly; 0 rows without a person skipped." The card title adds "· 2 runs · $25,994.45 in cheques" and shows a Buy Center run (paid 9/18/26, 15 cheques) and a Retail run (paid 9/16/26, 1 cheque). Clicking a cheque with lines opens the cars paid on it.'),
      s('Press "Import BC_PAID" and pick the BC_PAID CSV.', 'A result listing lines read, filled, already keyed the same, keyed differently and not on the commission file (on the local copy of the book: 35 read, 32 already the same, 2 keyed differently, 1 not on the commission file). A line already paid is never changed: the 2 differences are listed under the runs.'),
      s('Press "Import CHG_COLLECTED" and pick the CHG_COLLECTED CSV.', 'A result "1 blanket row(s), 0 per-car row(s) …". The "$100 buyback chargebacks" card on the Wholesale run follows it (a buyback already taken off the seller shows as collected).'),
      s('Press the export button on each of the three rows.', 'Each downloads a CSV with the sheet\'s own column names, holding what was uploaded.'),
      s('Open Activity > Change log.', 'One row per upload (Tab "Payroll"), each with the file name and the result.'),
    ],
  },
  // dashboard-d2d package (2026-12-04)
  {
    id: "dashboard-retail-back-end",
    tab: "Dashboard",
    title: "GPU + back-end, GPU with both, and Retail: the second leg",
    scenarios: ["retail-leg"],
    steps: [
      s(
        'Before creating anything: on this Testing page make sure "Retail second leg" says "Not created". Click Dashboard in the sidebar (the newest year, 2026, is picked).',
        'Under the six headline tiles there is a second row with two tiles, GPU + BACK-END and GPU WITH BOTH. While the book has no retail figures both show "—" with "No retail sales in the book yet" under it, and the card "Retail: the second leg" below them says "No retail sales in the book yet. A retailed car earns twice: …". (If they show dollar figures instead, a STOCK_DATA upload with retail columns is loaded: write down the figures in the second-leg table before going on.)',
      ),
      s(`${CREATE("Retail second leg (retail-leg)")} Then open Dashboard again (2026). (Back-end = the money a car earns after it leaves wholesale: retail gross, doc fee and recon fee.)`, 'The GPU + BACK-END tile now shows a dollar figure, with "whole book · +$… a car" under it and the blue words "See the cars". GPU WITH BOTH shows a dollar figure with "$… gross" under it.'),
      s('On the GPU + BACK-END tile click "See the cars". Type TRETL in the list\'s find box.', 'Two rows:\n• TRETL001: Sale $11,000\n• TRETL002: Sale $9,800'),
      s(
        'Close the list. Read the small grey paragraph under the two tiles (it starts "Four numbers, one base").',
        'It says the back-end is:\n• retail gross $2,700\n• doc $450\n• recon fees $300\n• "$3,450 across 2 retailed cars"\nand ends "Retail PDI comes off once, in the retail gross; it is not in the wholesale gross." (Figures are higher if step 1 showed retail figures already.)',
      ),
      s(
        'Scroll to the card "Retail: the second leg".',
        'Its sub-title: "2 cars sold in 2026 · $2,325 a car, both legs". The table, column "2 cars":\n• Wholesale leg: gross when it moved to retail $1,200\n• Retail total: the front end $3,200\n• less retail PDI: what the recon cost -$500 (red)\n• Retail gross: front end after PDI $2,700\n• Doc fee $450\n• Recon fee charged $300\n• TOTAL GROSS: both legs $4,650\nColumn "Per car": $600, $1,600, -$250, $1,350, $225, $150, $2,325.',
      ),
      s('Read the grey note under that table.', 'It says Retail gross is RETAIL TOTAL less RETAIL PDI, "true on all 2 of these cars", and "TOTAL GROSS from the sheet is $4,650; the wholesale leg in the book plus the retail parts give $4,650."'),
      s(
        'Check the GPU + BACK-END tile with a calculator: take the GROSS tile, add the $3,450 back-end, and divide by the SALES tile.',
        "The answer equals GPU + BACK-END, give or take $1. Adding the PACK figure (shown under GROSS WITH PACK) to the same sum before dividing gives GPU WITH BOTH.",
      ),
      s('Click Vehicles in the sidebar and press "Export STOCK_DATA". Open the file in a spreadsheet and find the row whose VIN is TESTRETL000000001.', 'The last six columns are RETAIL TOTAL, RETAIL PDI, RETAIL GROSS, DOC, RECON FEE, TOTAL GROSS, and on that row:\n• RETAIL TOTAL 2000.00\n• RETAIL PDI 500.00\n• RETAIL GROSS 1500.00\n• DOC 225.00\n• RECON FEE 300.00\n• TOTAL GROSS 2775.00'),
      s('On this Testing page press "Clear" on Retail second leg. Open Dashboard again.', 'The two tiles show "—" and "No retail sales in the book yet" again (or the figures you wrote down in step 1).'),
    ],
  },
  {
    id: "rules-standing-adjustments",
    tab: "Rules & Data Check",
    title: "Standing adjustments (ADJ_RULES): the list, the cars each rule hits, and the car's Adjustments band",
    scenarios: ["adjustments"],
    steps: [
      s(
        `${CREATE("Standing adjustments (adjustments)")} Then click Rules & Data Check in the sidebar and scroll to the card "Standing adjustments". (A standing adjustment is an arrangement with one dealer, such as "$200 of the $350 buy fee is transportation assistance", that applies to every car sold to them while it runs.)`,
        'The card lists two rows for TEST DEALER ADJ (and any rules already loaded):\n• What: transportation assistance · Amount $200 · Comes out of: the buy / sell fees · When buy fee is $350 · Runs: from (60 days before ' + TD + ') and still running · Cars 2 · Total $400\n• What: outside commission · Amount $100 · Comes out of: gross, before the split · When buy fee is: any · Runs: from (60 days before) to (31 days before) · Cars 1 · Total $100',
      ),
      s('Click the blue "2" in the Cars column of the transportation assistance row.', 'A line opens under it with two cars (newest first):\n• TADJS001 · sold 20 days before the test date · fee $350\n• TADJS002 · sold 40 days before · fee $350\nTADJS003 is not there (its buy fee is $300).'),
      s(
        'Read the grey paragraph under the table.',
        'If no other rules are loaded it starts "2 cars give $400 back out of the fee: $700 in buy fees, $300 kept. Gross is untouched and no rep\'s cheque moves." and goes on "1 car carry $100 of outside commission, taken off the gross before the split".',
      ),
      s(
        'Click TADJS002 in the opened line. On the car page scroll down past the money card to the card "Adjustments".',
        'Two rows:\n• What: transportation assistance · Company: TEST DEALER ADJ · Amount $200.00 · Hits: buy / sell fees · Source: by rule\n• What: outside commission · Company: TEST DEALER ADJ · Amount $100.00 · Hits: gross — before the split · Source: by rule',
      ),
      s(
        'Read "After the adjustments" under that table.',
        'Gross $900.00\n• less outside commission -$100.00\n• Adjusted gross $800.00\n• less seller flat -$100.00\n• The split starts at $700.00\n• Buyer 50% by the rule $350.00, with "-$50.00 against the $400.00 keyed"\n• Buy fee $350.00\n• less given back out of the fee -$200.00\n• Fee the company kept $150.00',
      ),
      s('Go back and open TADJS001 (Vehicles, search TADJS001). Scroll to "Adjustments".', 'One row only: transportation assistance $200.00, buy / sell fees, by rule. After the adjustments: Gross $1,400.00, Adjusted gross $1,400.00, Fee the company kept $150.00. (The outside commission rule had ended before this car was sold.)'),
      s('Open TADJS003 the same way.', 'There is no "Adjustments" card on this car (buy fee $300 does not match the rule\'s $350).'),
      s(
        'Back on Rules & Data Check, press "Export ADJ_RULES" on the Standing adjustments card and open the file.',
        'Headings: DEALER, TYPE, AMOUNT, AGAINST, WHEN BUY FEE, FROM, TO, NOTE. The two TEST DEALER ADJ rows:\n• TEST DEALER ADJ, transportation assistance, 200.00, fees, 350.00, (the from date as M/D/YYYY), (blank), TEST DATA\n• TEST DEALER ADJ, outside commission, 100.00, gross, (blank), (from date), (to date), TEST DATA',
      ),
      s('On this Testing page press "Clear" on Standing adjustments, then open Rules & Data Check again.', 'The TEST DEALER ADJ rows are gone from the Standing adjustments card ("No standing adjustments loaded yet." if there were no others).'),
    ],
  },
  {
    id: "d2d-goodwill-list",
    tab: "Dealer to Dealer",
    title: "The goodwill and assistance list (GOODWILL_TP_ASSISTANCE): on a D2D deal, on a car, and a row that matches nothing",
    scenarios: ["goodwill-register"],
    steps: [
      s(
        `${CREATE("Goodwill and assistance list (goodwill-register)")} Then click Dealer to Dealer in the sidebar, pick "All", and scroll down to the card "Goodwill and assistance list". (Goodwill is money given back to a dealer to settle a complaint; assistance is money given back toward their transport or promotion.)`,
        'Three TEST rows (with any others already loaded):\n• TGOOD001 · goodwill · TEST DATA paint touch-up · $100 · not paid · Lands on: "D2D deal TGOOD001" (blue link)\n• TESTGOOD000000002 · transportation assistance · $75 · TEST DEALER GW TO · not paid · Lands on: "car TGOOD002"\n• TGOOD999 · goodwill · $40 · Lands on, in red: "Not matched: no deal or car with this stock # / VIN"',
      ),
      s(
        'Click "D2D deal TGOOD001". Read the card "Worked out".',
        'Sale fee $300 · Buy fee $300 · Transport margin $0\n• Goodwill line reads "Goodwill ($50 on the deal + $100 from the goodwill and assistance list)" with -$150\n• under it "List: goodwill $100 · TEST DATA paint touch-up · not paid"\n• Gross $450\n• Commission, brought in (TEST REP A) -$30; sold by (TEST REP B) -$30\n• Net $390',
      ),
      s('Go back to Dealer to Dealer. In the "Every deal" table find TGOOD001.', 'Its goodwill shows $150 and its gross $450 (not $550): the list\'s $100 is counted on the deal.'),
      s(
        'On the Goodwill and assistance card click "car TGOOD002". On the car page scroll to the card "Adjustments".',
        'One row: What transportation assistance · Company TEST DEALER GW TO · Amount $75.00 · Hits buy / sell fees · Source not paid. After the adjustments: Gross $900.00, Adjusted gross $900.00, Buy fee $350.00, less given back out of the fee -$75.00, Fee the company kept $275.00.',
      ),
      s(
        'Back on Dealer to Dealer press "Export GOODWILL_TP_ASSISTANCE" and open the file.',
        'Headings: STOCK, VIN, VEHICLE, TYPE, GOODWILL, AGAINST, WHO, COMPANY, DATE, PAID, REASON. Rows include:\n• TGOOD001, (blank VIN), , goodwill, 100.00, , , , (date), , TEST DATA paint touch-up\n• (blank STOCK), TESTGOOD000000002, , transportation assistance, 75.00, , , TEST DEALER GW TO, (date), , TEST DATA\n• TGOOD999, , , goodwill, 40.00, … TEST DATA (matches nothing)',
      ),
      s('On this Testing page press "Clear" on Goodwill and assistance list. Open Dealer to Dealer again.', 'The three TEST rows are gone from the card and TGOOD001 is no longer in the book.'),
    ],
  },
  {
    id: "d2d-auction-costs",
    tab: "Dealer to Dealer",
    title: "The D2D deals' own transport and PDI (the four AUCTION_ sheets) and the setting that counts them",
    scenarios: ["d2d-costs"],
    steps: [
      s(
        'Open Settings > Book Rules and find the Dealer to Dealer group.',
        'Under "The four AUCTION_ sheets (IN_TRANS, OUT_TRANS, KICK_TRANS, PDI)" the ticked choice is "Counted in the deal\'s figures", marked "Starting choice". (If not, pick it first.)',
      ),
      s(
        `${CREATE("D2D transport and PDI (d2d-costs)")} Then click Dealer to Dealer, pick "All", and scroll to the card "Transport and PDI on D2D deals (the AUCTION_ sheets)".`,
        'The sheets table (with any lines already loaded added):\n• AUCTION_IN_TRANS: 2 lines, $500, not matched 0\n• AUCTION_OUT_TRANS: 2 lines, $1,050\n• AUCTION_KICK_TRANS: 1 line, $120\n• AUCTION_PDI: 2 lines, $200, not matched 1 (red)\nIn the lines table, TD2DC999 · PDI · $50 shows in red "Not matched: no D2D deal with this stock # / VIN"; every other TEST line links to TD2DC001 or TD2DC002.',
      ),
      s(
        'Click TD2DC001 in the lines table. Read "Worked out".',
        'Sale fee $300 · Buy fee $300 · Transport margin $200, with "Charged $1,000 · in $200 · out $600" under it (no "from AUCTION_" note: the deal\'s own figures are used)\n• "The deal\'s own PDI and kicked transport (AUCTION_PDI, AUCTION_KICK_TRANS)" -$150\n• Gross $650\n• Net $590\nAt the bottom, "Transport and PDI lines from the AUCTION_ sheets" lists Inbound $200, Outbound $650, PDI $150.',
      ),
      s(
        'Go back and open TD2DC002.',
        'Transport margin $200, labelled "(worked out: charged − in − out, the sheet\'s TRANS PROFIT is blank)", with "Charged $900 · in $300 (from AUCTION_IN_TRANS) · out $400 (from AUCTION_OUT_TRANS)" under it\n• own PDI and kicked transport -$120\n• Gross $580\n• Net $530',
      ),
      s(
        'Back on Dealer to Dealer, scroll to "Data check: the D2D book against itself".',
        'A line "Transport lines agree with the deal\'s own IN / OUT TRANS" (red) reads "TD2DC001: OUT TRANS $600, lines $650. The deal\'s own figure is used."',
      ),
      s(
        'Open Settings > Book Rules (Dealer to Dealer) and under "The four AUCTION_ sheets …" pick "Only listed on the deal". Open TD2DC001 and TD2DC002 again (Dealer to Dealer, find TD2DC).',
        'A "Saved" message. TD2DC001: no PDI line, Gross $800, Net $740. TD2DC002: in / out show $0 with no "from AUCTION_" notes, the worked-out margin is $900 (charged only), Gross $1,400, Net $1,350. Both pages still list their lines, with "Not counted on this deal: …".',
      ),
      s('Open Settings > Change log.', 'The newest row is for the AUCTION_ sheets setting, From "Counted in the deal\'s figures" to "Only listed on the deal", By your email.'),
      s('Pick "Counted in the deal\'s figures" again in Settings > Book Rules (Dealer to Dealer).', 'Its "Changed" label goes; TD2DC001 is back to Gross $650.'),
      s(
        'On Dealer to Dealer press "Export AUCTION_OUT_TRANS" in the Transport and PDI card and open the file.',
        'Headings: STOCK, TRANSPORT, AMOUNT, VENDOR, CHECK #, DATE, INVOICE #, VIN. The TEST rows:\n• TD2DC001, TEST LOT TO BUYER, 650.00, TEST HAULER, 9002, (date), , \n• TD2DC002, TEST OUTBOUND, 400.00, TEST HAULER, , (date), , ',
      ),
      s('On this Testing page press "Clear" on D2D transport and PDI.', 'TD2DC001, TD2DC002 and the seven TEST lines are gone from Dealer to Dealer.'),
    ],
  },
  {
    id: "d2d-blanks-and-unwinds",
    tab: "Dealer to Dealer",
    title: "D2D values worked out when blank (marked on the page), and the setting for both halves of an unwind",
    scenarios: ["d2d-blanks"],
    steps: [
      s(
        'Open Settings > Book Rules (Dealer to Dealer).',
        'Three settings, none marked "Changed": the AUCTION_ sheets "Counted in the deal\'s figures", a blank margin or commission "Worked out", an unwound deal "The original deal still counts". Put any that differ back to their "Starting choice" before going on.',
      ),
      s(
        `${CREATE("D2D blanks and an unwind (d2d-blanks)")} Click Dealer to Dealer, pick "All", and in the "Every deal" table click TD2DB001.`,
        'In "Worked out":\n• Transport margin $250, labelled "(worked out: charged − in − out, the sheet\'s TRANS PROFIT is blank)", with "Charged $1,000 · in $250 · out $500" under it\n• Gross $950\n• Commission, brought in (TEST REP A) -$30 (no marker: it was typed)\n• Commission, sold by (TEST REP B) -$40, labelled "worked out: 10% of the buy fee (blank on the sheet)"\n• Net $880',
      ),
      s('Go back to Dealer to Dealer and find TD2DB001 in "Every deal".', 'Its Transport cell shows $250 with "worked out" under it; its Commission cell $70 with "one side worked out".'),
      s('Scroll to "Data check: the D2D book against itself".', 'A line "Blank values worked out" says at least "1 deal with a blank transport margin worked out as charged − in − out; 1 with one side\'s blank commission worked out as 10% of its fee".'),
      s(
        'In Settings > Book Rules (Dealer to Dealer) under "A D2D deal with its transport margin or one commission left blank" pick "Counted as $0". Open TD2DB001 again.',
        'Transport margin $0 with no "worked out" label · Commission, sold by -$0 · Gross $700 · Net $670. Pick "Worked out" again: Gross $950 again.',
      ),
      s(
        'On Dealer to Dealer scroll to the "Unwinds" card. (An unwind is a deal that came back through arbitration: a second row ending in BB with the dealers swapped.)',
        'It lists TD2DB002BB (UNWIND) and its paragraph ends "The deal it reverses still counts, as in the old book …". TD2DB002 is in "Every deal" tagged UNWOUND, gross $600.',
      ),
      s(
        'Write down the Deals and Gross tiles at the top of Dealer to Dealer. Then in Settings > Book Rules (Dealer to Dealer) under "A D2D deal that was unwound" pick "The original deal is left out too" and open Dealer to Dealer again.',
        'Deals is at least 1 lower and Gross at least $600 lower than written down (more if the book has other unwound deals: each deal an unwind reverses drops out too). TD2DB002 has left "Every deal" and is in the Unwinds card, tagged "UNWOUND · LEFT OUT"; the card\'s paragraph now says the deal it reverses is held out too. Opening TD2DB002 shows "unwound: left out of the D2D totals with its unwind" under its VIN.',
      ),
      s('Pick "The original deal still counts" again. Open Settings > Change log.', 'Its "Changed" label goes. The log shows the two changes of each setting you switched, From / To, By your email.'),
      s('On this Testing page press "Clear" on D2D blanks and an unwind.', 'TD2DB001, TD2DB002 and TD2DB002BB are gone from Dealer to Dealer.'),
    ],
  },
  // titles-dealers-reps package (2026-12-04)
  {
    id: "titles-notes-upload-history",
    tab: "Titles",
    title: "TITLE_NOTES upload: kept as a history, never overwritten, never doubled",
    scenarios: ["titles-driveway"],
    steps: [
      s(`${CREATE("Titles and driveway")}`, "The scenario box says Created."),
      s(
        'Open Notepad and type these three lines exactly (the first is the heading row):\nVIN,DATE,SOURCE,STATUS,NOTE\nTESTTITL000000002,11/20/2026,TEST AUCTION,chasing the seller,Seller says title is in the mail\nTESTTITL000000002,11/25/2026,TEST AUCTION,title received,Shipping to Phoenix Monday\nSave it on the Desktop as notes1.csv (in "Save as type" pick "All files").',
        "A file notes1.csv on the Desktop.",
      ),
      s('Click Titles in the sidebar. Press "Import TITLE_NOTES" (top right) and choose notes1.csv.', 'A message "Import complete": "2 new notes kept, 0 already there (2 rows with a VIN). 1 cars in the book, 0 not in the book yet (kept for when they arrive)."'),
      s('In the card "Find a vehicle" type TTITL002, press "Search" and click the VIN TESTTITL000000002.', 'Below "Title information" a card "Title updates from the TITLE_NOTES sheet" lists, newest first:\n• Date 2026-11-25 (with a "latest" label), From TEST AUCTION, Status title received, Note Shipping to Phoenix Monday\n• Date 2026-11-20, From TEST AUCTION, Status chasing the seller, Note Seller says title is in the mail\nThe "Title notes" box and the title status above are unchanged (the upload never writes them).'),
      s('Go back to Titles and press "Import TITLE_NOTES" again with the same notes1.csv.', 'The message says "0 new notes kept, 2 already there". The car\'s card still has exactly the two rows.'),
      s(
        'In Notepad add a fourth line:\nTESTTITL000000009,11/26/2026,TEST AUCTION,chasing the seller,Car not bought yet\nSave, and import notes1.csv once more.',
        'The message says "1 new notes kept, 2 already there (3 rows with a VIN). 1 cars in the book, 1 not in the book yet".',
      ),
      s('Press "Export TITLE_NOTES" (shown only with "Export the title notes sheet"; Tech Support has it). Open TITLE_NOTES.csv.', "The heading row VIN, DATE, SOURCE, STATUS, NOTE and, among the rows, the three TESTTITL rows above with dates 11/20/2026, 11/25/2026 and 11/26/2026."),
      s('On this Testing page press "Clear" on Titles and driveway.', "The test data goes, the test title notes with it (the Clear result lists Stock Data: title_note 3)."),
    ],
  },
  {
    id: "rules-delivered-upload",
    tab: "Rules & Data Check",
    title: "DELIVERED upload: a date fills a blank, no date marks the car delivered with no date",
    scenarios: ["delivered-sheet"],
    steps: [
      s(`${CREATE("Delivered sheet")}`, "The scenario box says Created."),
      s(
        'Open Notepad and type these five lines exactly:\nSTOCK,VIN,DELIVERED,SOURCE\nTDLVR001,TESTDLVR000000001,,Owner by message\nTDLVR002,TESTDLVR000000002,11/30/2026,Owner by message\nTDLVR003,TESTDLVR000000003,11/29/2026,Owner by message\nTDLVR099,TESTDLVR000000099,,Owner by message\nSave it on the Desktop as delivered1.csv (in "Save as type" pick "All files").',
        "A file delivered1.csv on the Desktop.",
      ),
      s(
        'Click Rules & Data Check in the sidebar. Scroll to the card "Every input, and when it was pulled" (below Data check). Press "Import DELIVERED" and choose delivered1.csv.',
        'A message "Import complete": "4 rows: 2 with a date, 2 without. 1 delivered dates filled in, 1 cars marked delivered with no date. 1 already had a date in the book 1 not found."',
      ),
      s('In the same card find the row File DELIVERED.', 'Source "Owner by message", Uploaded on "Rules & Data Check", Last uploaded is just now with delivered1.csv under it, By is your name (Dev Tech Support).'),
      s(
        'Scroll up to the Data check card, group "Delivery and driveway", line "Delivered on somebody\'s word, not the book". Click its "cars" link.',
        'The line lists "TDLVR001 (no date)" among the cars (other real cars may be listed too). The list that opens has the row TESTDLVR000000001 · TDLVR001.',
      ),
      s('Click Vehicles, search TDLVR002 and open the car.', `Delivered date 2026-11-30 (filled from the sheet). TDLVR003 still has its own delivered date, 12 days before ${TD} (the sheet never replaces a date the book has).`),
      s(
        'Click Payroll. Scroll to "Pay run", click the round "Wholesale" pill and "Everything outstanding". In the card "Waiting — earned, gate not met" press "Show" and type TDLVR in its find box.',
        'Two lines (columns Stock, Person, Role, Waiting on, Commission):\n• TDLVR001, TEST REP E, buyer, "delivered with no date: key the delivered date", $150.00\n• TDLVR002, TEST REP E, buyer, "dealer payment", $150.00',
      ),
      s(
        'Open Settings > Book Rules. Under "A car marked delivered with no date (the DELIVERED sheet)" pick "Can be paid once the dealer has paid". Go back to Payroll, Wholesale, Everything outstanding.',
        'TEST REP E has a pay sheet card with TDLVR001, buyer, Collected 5 days before the test date, $150.00 (it passed the gate on the dealer-paid date). Only TDLVR002 is still waiting.',
      ),
      s('Open Settings > Book Rules and pick "Waits until a delivered date is typed" again.', 'A "Saved" message. On Payroll TDLVR001 is back under Waiting with "delivered with no date: key the delivered date".'),
      s('Press "Export DELIVERED" in the "Every input" card (shown only with "Export the delivered sheet"). Open DELIVERED.csv.', "Headings STOCK, VIN, DELIVERED, SOURCE and the four rows you uploaded, with 11/30/2026 and 11/29/2026 in DELIVERED for TDLVR002 and TDLVR003 and DELIVERED blank for the other two."),
      s('On this Testing page press "Clear" on Delivered sheet.', "The test data goes, with the DELIVERED rows for the test VINs."),
    ],
  },
  {
    id: "rules-open-cars-decision",
    tab: "Rules & Data Check",
    title: "Which cars count as open: the Book Rules setting changes the count",
    scenarios: ["delivered-sheet"],
    steps: [
      s(`${CREATE("Delivered sheet")}`, "The scenario box says Created."),
      s('Click Rules & Data Check. In Data check, group "Money", find "How many cars are open". Write down its number (A) and the three numbers in its text.', 'The text starts "Counted as not sold-and-delivered, and the dealer hasn\'t paid (Settings > Book Rules)" and the number equals the first of the three "other answers".'),
      s('Click the line\'s "cars" link and type TDLVR.', "One car: TDLVR002 (sold, not delivered, unpaid). Not TDLVR001 (the dealer paid) and not TDLVR003 (sold and delivered)."),
      s('Open Settings > Book Rules. In "Which cars count as open" pick "Not sold and delivered". Back on Rules & Data Check, look at "How many cars are open" again and click its cars link, typing TDLVR.', 'The text starts "Counted as not sold-and-delivered"; the number equals the second "other answer". The list has TDLVR001 and TDLVR002 (neither delivered), not TDLVR003 (delivered).'),
      s('Pick "The dealer hasn\'t paid" in Settings > Book Rules and look again.', "The list has TDLVR002 and TDLVR003 (unpaid), not TDLVR001 (paid)."),
      s('Pick "Not sold and delivered, and the dealer hasn\'t paid" again.', "The number is back to A. Settings > Change log lists the three changes as \"Book Rules: which cars count as open …\"."),
      s('On this Testing page press "Clear" on Delivered sheet.', "The test data goes."),
    ],
  },
  {
    id: "recon-retail-pdi-no-date",
    tab: "Recon",
    title: "RETAIL PDI lines with no paid date: not on the sheet, not unpaid",
    scenarios: [],
    steps: [
      s('Needs the RETAIL_PDI sheet uploaded at least once (Recon > "Import RETAIL_PDI"). Open Recon and the fold "When the vendors were paid".', 'Under the amber box "Lines with no vendor payment date" a grey box "RETAIL PDI lines: paid date not on the sheet" with a count and an amount, saying they are not counted as unpaid. Write down both counts.'),
      s('Click the grey box.', 'The line table below filters to them: the "Paid" drop-down reads "Paid date not on the sheet", every line has a RETAIL label and its Vendor paid column reads "paid date not on the sheet" in grey (not "not paid" in red).'),
      s('Open Settings > Book Rules. Under "RETAIL PDI lines with no paid date" pick "Counted as unpaid". Wait a few seconds and open Recon again.', 'Toast "Saved". The grey box is gone; the amber box\'s count is the two counts you wrote down added together. Those lines now read "not paid" in red.'),
      s('Settings > Book Rules: pick "Shown as \"paid date not on the sheet\", not counted as unpaid" again.', "Recon is back to the two boxes you wrote down."),
    ],
  },
  {
    id: "recon-transport-unmatched-lines",
    tab: "Recon",
    title: "Lines that match no car are listed, not lost",
    scenarios: [],
    steps: [
      s('Needs a PDI (or IN_TRANS) sheet with a stock number the book does not have. Upload it on Recon ("Import PDI") or Transport ("Import IN_TRANS").', 'The upload message gives "… did not match a car".'),
      s('Open the fold "Lines that match no car" (above "Every recon line" / "Every load").', 'Its hint shows the count and amount. Each row: Sheet (PDI, RETAIL PDI, IN TRANS, OUT TRANS or KICKED TRANS), Stock, VIN, Date, Vendor or Hauler, the amount and Why ("no car in the book with this stock number or VIN", or "the stock number fits more than one car").'),
      s('Type one of the listed stock numbers in its find box.', "Only that stock's lines show. The page's totals above do not include them (the note under the fold says so)."),
      s("Upload the same sheet again.", "The list is the same, not doubled: each upload replaces that sheet's own unmatched lines."),
      s('Line endings: take a sheet exported from the page (its lines end in CRLF) and add two rows at the end whose lines end in LF only (for example typed in an editor set to Unix / LF line endings). Upload it.', 'Both added rows are read as two rows: the message counts both, and both are in "Lines that match no car" (no row is swallowed by the one before it).'),
      s('Row with too many cells: in a copy of the sheet, delete the line break between two rows so they become one line. Upload it.', '"Import failed": "1 row does not have the same number of columns as the heading row (…): line … has … cells. Nothing was loaded. …". The page\'s lines and totals are as before.'),
      s("Put back: upload the unchanged export.", 'The upload message has no unmatched rows and "Lines that match no car" is back to what it was before this case.'),
    ],
  },
  {
    id: "titles-money-hidden-for-title-staff",
    tab: "Titles",
    title: "Title staff see no money on Titles unless Settings says so",
    scenarios: ["titles-driveway"],
    steps: [
      s(`${CREATE("Titles and driveway")}`, "The scenario box says Created."),
      SIGN_IN(TITLE, "Titles"),
      s('Look at the tiles at the top of Titles, then scroll to the Driveway part.', 'The tiles show car counts only: no "$… at cost" or "$… owed to us" lines under them. No money columns anywhere on Titles: the Inbound tables have no "Money waiting", "Sitting at the auction" and "In the post" no "Owed", "Paid for, no title in house" no "Money" or "At stake", and a tile\x27s car list (click PAID FOR, NO TITLE) no "At stake". The Driveway tables have no "Sale" column and no Gross.'),
      BACK_TO_SUPPORT,
      s('Open Settings > Book Rules. Under "Title staff (Titles without \"See money\") on Titles" pick "See money". Then sign in as Title admin again and open Titles.', 'The tiles now carry "$… at cost" and "$… owed to us", the money columns are back (Money waiting, Owed, At stake), and the Driveway tables have a "Sale" column.'),
      BACK_TO_SUPPORT,
      s('Settings > Book Rules: pick "Don\'t see money" again. On this Testing page press "Clear" on Titles and driveway.', "The setting is back as it started; the test data goes."),
    ],
  },
  {
    id: "vehicles-auction-fee-paid",
    tab: "Vehicles",
    title: "Auction fee paid: typed on the car, counted in total cost",
    scenarios: ["delivered-sheet"],
    steps: [
      s(`${CREATE("Delivered sheet")} Open TDLVR003 (Vehicles, search, click the VIN). Note "less total cost" and "Gross on the car" in its money card.`, "The car page with its money (sold $13,000)."),
      s('Press "Edit". Find "Auction fee paid" (after Pack override; only for someone with "Edit the auction fee paid") and type 300. Press "Save changes".', 'Toast "Vehicle updated". The car page shows "Auction fee paid $300". "less total cost" is $300 more (its note adds "auction fee $300") and "Gross on the car" $300 lower than before.'),
      s('Open Activity > Change log.', 'A row for TDLVR003 with "Auction fee paid", before blank, after 300.'),
      s('Open Settings > Book Rules. Under "The auction fee paid when we bought a car" pick "Left out of cost". Wait a few seconds and open TDLVR003 again.', "Both figures are back to what you noted; the fee still shows on the car."),
      s('Pick "Counted in the car\'s total cost" again. On this Testing page press "Clear" on Delivered sheet.', "The test data goes."),
    ],
  },
  {
    id: "crm-check-channel",
    tab: "CRM",
    title: "Cars the CRM adds: channel worked out, then checked by a person",
    scenarios: ["crm-purchase"],
    steps: [
      s('Follow the case "Add new purchases from the CRM" until TESTCRMP000000001 is added to the book (Turn on with the test date, Pull now).', 'On the CRM page a card "Check the channel" lists TCRMP001, Bought from DDB PHOENIX, AZ, Why "BC regular: not on the DRIVEWAY register; check it is not fleet or driveway", and a Channel drop-down set to BC regular.'),
      s('Pick "BC fleet" in its drop-down and press "Confirm".', 'Toast "Channel confirmed". The car leaves the list. Its car page shows Channel BC fleet, and its History has the channel change by you.'),
      s('Open Activity > Change log.', 'A row "Confirmed a car\'s channel" for TESTCRMP000000001.'),
      s('Turn "Add new purchases" off again and on this Testing page press "Clear" on CRM purchase.', "The test data goes and the switch is back as it was."),
    ],
  },
  {
    id: "dealers-spellings-merge",
    tab: "Dealers",
    title: "Dealer names that differ only by punctuation count as one, and can be kept apart",
    scenarios: [],
    steps: [
      s('Open Dealers and click "Match dealer names". Scroll to "Spellings kept apart".', 'The card explains that names differing only by spaces, punctuation or capitals count as one dealer, with a "Keep apart" box (for someone with "Keep dealer names apart").'),
      s('On the local copy of the book, open Dealers and find 77SUBARU.', "Its cars include the ones written \"77 SUBARU\" on the sheet (the two spellings are counted as one)."),
      s('Back on "Match dealer names" type 77 SUBARU in "The name as written", "test: keep apart" as the reason, and press "Keep apart".', 'Toast "Kept apart". The row "77 SUBARU", status "Kept apart". On Dealers, 77 SUBARU is its own row again.'),
      s('Press "Undo" on the row, type "test: merge again" and press "Undo".', 'Toast "Merged again"; the row says "Merged again … test: merge again". On Dealers the two spellings are one row again.'),
      s('Open Settings > Book Rules. Under "Dealer names that differ only by spaces, punctuation or capitals" pick "Separate dealers", then pick "One dealer" again.', 'While off, Dealers shows each spelling as written; back on, they are one again. Activity > Change log has each step.'),
    ],
  },
  {
    id: "ap-report",
    tab: "Accounts Payable Report",
    title: "Accounts Payable Report: what there is to pay, and Mark as seen",
    roles: ["accounts_payable", "admin_accounts_payable"],
    scenarios: [],
    steps: [
      SIGN_IN("Admin + Accounts Payable — Dev Admin + AP", "the Dashboard"),
      s("In the left sidebar open Accounts Payable Report, just above Seller Payments.", "Five tabs, each with its count: Sellers to pay, New bills, Changed after it was paid, Commission ready, Changed by someone else."),
      s("On Sellers to pay, compare the count with the cars waiting on Seller Payments (All cars).", "The same number of cars, oldest first; over 14 days waiting is red."),
      s('Press "Mark as seen".', 'Toast "Marked as seen". The line under the title says "since you marked it as seen on" today; New bills is 0 and no NEW labels are left. The Sellers to pay and Commission ready counts stay as they were.'),
      s('Pick "Last 7 days" in the box beside the button.', "What came in or changed in the last 7 days is shown again."),
      SIGN_IN("Accounts Payable — Dev Accounts Payable", "Vehicles"),
      s("Open Accounts Payable Report.", "The same tabs without Commission ready."),
      SIGN_IN(ADMIN, "the Dashboard"),
      s("Read the left sidebar.", "No Accounts Payable Report."),
      BACK_TO_SUPPORT,
    ],
  },
  {
    id: "to-pay-set-date",
    tab: "Seller Payments",
    title: "Seller Payments: set the date we paid for a car, and put it back",
    scenarios: [],
    steps: [
      s("Open Seller Payments and pick All cars.", "Cars with no date we paid for them, oldest first, with days waiting (red after a week); CFAS-funded cars say so."),
      s('On one car press "Paid the day bought".', 'Toast "Saved". The car moves to the paid list with its purchase date and your email under Set by.'),
      s("On a car type a date before its purchase date and press Save.", "Refused: the car was bought on that date; the seller can't have been paid before that."),
      s('In the paid list press "Not paid yet" on the car from step 2.', "It is back in the list waiting. Its History has both changes by you; Activity > Change log has both."),
      s('In the paid list press "Not paid yet" on a car whose date came from the sheet or an app.', "A box asks why; the button stays off until a reason is typed. After saving, the reason is in the car's History and in Activity > Change log."),
    ],
  },
  {
    id: "vehicles-import-report",
    tab: "Vehicles",
    title: "STOCK_DATA upload: hand-set paid dates stay, and the report lists what was not taken",
    scenarios: [],
    steps: [
      s('On Seller Payments set a car\'s date we paid to today. Save a STOCK_DATA CSV where that car has a different PAID FOR DATE, plus a row with no VIN, a DUMMY row, the same VIN twice (an older ENTER DATE first) and "next week" as a SALE DATE.', "The file is ready."),
      s("On Vehicles press Import STOCK_DATA CSV and pick the file.", 'Toast "Import complete" with the rows not imported, values not readable and values not changed, and a link "See what was not taken".'),
      s("Open the car.", "Its date we paid is still the one set on Seller Payments."),
      s("Follow the link.", "Rows not imported: the no-VIN row, the DUMMY row and the older row of the VIN (the newer row named). Could not be read: SALE DATE \"next week\". Not changed: PAID FOR DATE, the sheet's date beside Stock Data's, \"Changed by hand in Stock Data by <you>\"."),
      s('Tick Fixed on one line, then press "Download to send".', "The line greys out and hides with Hide fixed on; the CSV has one line per thing not taken with the why, without the fixed line."),
      s("Open Vehicles > Upload History.", "The upload is listed with its counts and how many lines are still to fix."),
    ],
  },
  {
    id: "import-reports-every-sheet",
    tab: "Upload History",
    title: "Every upload keeps a report: a banner after the upload, the Upload History tab, and who sees what",
    scenarios: [],
    steps: [
      s("Save a PDI CSV (STOCK, VIN, AMOUNT, DATE, VENDOR) with a row for a VIN not in the book, a row with AMOUNT \"lots\" and a row with DATE \"someday\". On Recon upload it as PDI.", 'The page\'s own message shows as before, and a banner at the top says "PDI upload: 1 row whose car is not in the book, 2 values not readable. See what was not taken".'),
      s("Follow the link.", "PDI report: Car not in the book (the VIN, \"listed under Lines that match no car\"), Could not be read for AMOUNT (line not loaded) and DATE (loaded without a date), each with its sheet row."),
      s("Do the same with a TITLES_SHIPPED CSV (VIN, SHIPPED): a row with no VIN, a VIN not in the book, SHIPPED \"whenever\".", "Its report lists the three, under Rows not imported, Car not in the book and Could not be read."),
      s("Open the Upload History tab and pick each sheet in the sheet filter.", "Both uploads are listed with their sheet, page, counts and lines still to fix."),
      s("Sign in as someone who may upload Titles but not Recon and open Upload History.", "Only the TITLES_SHIPPED report is listed; opening the PDI report's address answers Not permitted."),
    ],
  },
  {
    id: "to-pay-crm-buyer-paid",
    tab: "Seller Payments",
    title: "A buyer who paid the seller on the spot (CRM): shown to confirm, or sets the date",
    scenarios: [],
    steps: [
      s('In the local CRM, as tech support, open Settings > Paid the Seller Now and turn on "Buyers can record that they paid the seller".', "Saved. A purchased car's page shows a chip \"Paid the seller now: no\" beside the Purchased chip."),
      s('Set a test car to Purchased: in Check the Purchase tick "Paid the seller now", pick How "Check" (the day is the purchase day) and confirm.', 'The car page chip reads "Seller paid <day> · Check"; hovering shows who recorded it.'),
      s("In Stock Data open the CRM page and press Pull now, then open Seller Payments.", 'The car (once in the book) shows "Buyer paid the seller <day> by check (<name>, in the CRM)" with a Confirm button. Its date we paid is still blank.'),
      s('Open Settings > Book Rules and under "When a buyer records in the CRM that they paid the seller" pick "Sets the date we paid for the car". Pull the CRM again.', "The car leaves Seller Payments' waiting list; its date we paid is the CRM's day, and its History shows the CRM feed with the buyer's name."),
      s('On Seller Payments press "Not paid yet" on it, then pull the CRM again.', "It stays not paid: a date set or cleared by hand is never changed by the CRM."),
      s("Put the decision back to \"Shown on Seller Payments for accounts payable to confirm\", untick the CRM car's chip, and turn the CRM setting off.", "Back as it was; the CRM chip is gone."),
    ],
  },
  {
    id: "quickbooks-connect",
    tab: "QuickBooks",
    title: "QuickBooks: connect the sandbox company and read its payments",
    scenarios: [],
    steps: [
      s("Open Settings > Connections and find the QuickBooks card.", '"Not connected", a Connect QuickBooks button, Write payment dates "Turn on", and the callback address to enter on the Intuit app.'),
      s("Press Connect QuickBooks, sign in to Intuit and pick the sandbox company.", 'Back on Settings with "QuickBooks connected"; the card names the company "(sandbox test company)".'),
      s("Open QuickBooks in the sidebar.", '"Connected to <company>", Write payment dates off, and a last pull a few seconds ago. The tabs show counts.'),
      s("In the sandbox company write a check to any payee for a car's exact purchase price with the car's VIN in the memo, then press Pull now.", "The check is under Counted: the car, \"We paid the seller\", Book: blank, \"Fills the date we paid for the car\". The car itself is unchanged (writing is off)."),
      s("In Settings > QuickBooks press Choose accounts, tick the account the check used, Save accounts.", 'The card lists it under Accounts that mean "we paid a seller for a car".'),
    ],
  },
  {
    id: "quickbooks-write",
    tab: "QuickBooks",
    title: "QuickBooks: dates written, kept, and taken off",
    scenarios: [],
    steps: [
      s("With the check from the last case counted, turn on Write payment dates from QuickBooks in Settings.", "Toast; on the car's page the date we paid for it is the check's date, and its History says QuickBooks (Check #<number> <payee>)."),
      s("On Seller Payments find the car under Paid in the last 30 days.", "Set by: QuickBooks (Check …)."),
      s("Void the check in QuickBooks and press Pull now on the QuickBooks page.", "The check moves to Other payments (Voided or $0) and the car's date we paid is blank again, its History says the payment was voided or deleted."),
      s("On another car set the date we paid by hand, then in QuickBooks write a check for its purchase price naming it, and Pull now.", "The check is To check: \"The car already has <date> (set by hand); QuickBooks says <date>\". The car keeps the hand date."),
      s("Press Use it on that row.", "Toast; the car now has QuickBooks' date and its History says \"used by <you>\". The row is Counted with Put back."),
      s("Press Put back.", "The row is decided by the rules again: Counted, since the date is now the one QuickBooks set (the hand date does not come back)."),
      s("Turn Write payment dates off again.", "Nothing more is written; dates already written stay."),
    ],
  },
  {
    id: "quickbooks-dealer",
    tab: "QuickBooks",
    title: "QuickBooks: a dealer paying an invoice sets the date the dealer paid us",
    scenarios: [],
    steps: [
      s("In the sandbox create an invoice for a sold car (its VIN in the description) and receive a payment for part of it. Pull now.", "To check: \"The invoice still has $… owing.\""),
      s("Receive the rest and Pull now (Write payment dates on).", "Counted; the car's date the dealer paid us is the last payment's date and it leaves Dealers' owed list."),
      s("Receive a deposit that names a sold car by its stock number for an amount that is not its price. Pull now.", "To check with the amount and the sale price; Ignore moves it to Ignored."),
    ],
  },
  {
    id: "quickbooks-access",
    tab: "QuickBooks",
    title: "QuickBooks: Tech Support only at first",
    scenarios: [],
    steps: [
      SIGN_IN(ADMIN, "Dashboard"),
      s("Look down the left sidebar.", 'No "QuickBooks" (Tech Support only, while its switch on Settings > Access is on).'),
      BACK_TO_SUPPORT,
    ],
  },
];
