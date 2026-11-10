// The Stock Data test plan: every tab and feature in docs/stock-data-tab-guide.html, the feeds end to end, and
// what each role must and must not see. Shown on the Testing tab (Tech Support only), one case at a time: create
// the case's test data, follow the steps, mark it Pass / Fail / Blocked / Skip.
//
// The values the steps expect (VINs, stock numbers, dealers, reps, amounts, days) are the ones the scenarios in
// apps/server/src/lib/testScenarios.ts create. Change one and change the other.
//
// Reading the values: every test VIN is TEST + a 4-letter scenario code + 9 digits (TESTOWED000000001), its stock
// number T + code + 3 digits (TOWED001); a buyback / unwind adds BB. "20 days ago" means 20 days before the day the
// scenario was created. Where a step says "up by", read the Change column in the "Before and now" box on the Testing page (saved when the test data was created).

export type ScenarioId =
  | "crm-purchase" // a car marked Purchased in the CRM (CRM local DB), not in the book
  | "fc-waiting" // a car in Fleet Command (FC local DB) the book doesn't have: "waiting for purchase details"
  | "fc-costs" // a book car + its Fleet Command car with a completed, locked, paid recon job, an approved unpaid one, inbound + outbound transport, and a kick with its old transport
  | "auction-own-sale" // a book car (bought, unsold) + an Auction vehicle and a completed purchase order for it (Auction local DB)
  | "auction-d2d-sale" // an Auction vehicle that is not our stock with a completed purchase order (a D2D sale)
  | "owed-exposed" // book cars sold to a test dealer: owed > 30 days, delivered + title sent (fully exposed), and one paid
  | "payroll-run" // wholesale + Buy Center cars with commission lines: some due (gates met), some waiting, one paid; plus a BB buyback row for the $100 chargeback suggestion
  | "rep-cars" // cars bought/sold by the test rep and by another rep, for rep scoping, look-up and no-pack checks
  | "d2d-unwind" // D2D deals in the book: normal, losing, and an original + its BB unwind
  | "titles-driveway"; // title cases: paid for no title, in the post, title sent; driveway register rows (standing, gone)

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

// Signing in as another role: the sidebar box "Local dev: sign in as" lists every local user as "<role> — <name>".
// Picking one signs you in as them and jumps to the first tab that role can open.
const SIGN_IN = (who: string, lands: string) =>
  s(`In the sidebar box "Local dev: sign in as", pick "${who}".`, `You are signed in as them and land on ${lands}.`);
const BACK_TO_SUPPORT = s(
  'In "Local dev: sign in as", pick "Tech Support — Dev Tech Support".',
  "You are Tech Support again: Settings and Testing are back in the sidebar.",
);
const ADMIN = "Full admin — Dev Admin";
const REP = "Wholesale rep — Casey Aragon (dev)";
const TITLE = "Title admin — Dev Title Admin";
const TRANSPORT = "Transportation — Dev Transportation";
const D2D = "D2D admin — Dev D2D Admin";
const ONLY = (ids: string) => s(`On the Testing page make sure ${ids} the only scenario(s) created (Clear the others).`, "Other test data can't change this case's numbers.");

export const TEST_PLAN: TestCase[] = [
  // ───────────────────────────── Dashboard ─────────────────────────────
  {
    id: "dashboard-year-tiles",
    tab: "Dashboard",
    title: "Year buttons and the six headline tiles",
    scenarios: [],
    steps: [
      s("Open Dashboard.", "The newest year's button is picked. Six tiles: Sales, Revenue, Gross, Gross with pack, GPU, GPU with pack."),
      s("Read the Gross with pack tile.", 'Under it: "$… pack", the pack added back. Gross with pack minus Gross equals that figure.'),
      s(
        "Check the GPU tile with a calculator: divide the Gross tile by the Sales tile (for example $3,912,229 ÷ 3,727 cars). Then do the same with Gross with pack ÷ Sales.",
        "The first answer equals the GPU tile (here $1,050) and the second equals the GPU with pack tile, give or take $1 for rounding. GPU is simply gross per car sold.",
      ),
      s("Click the year before.", "Every tile, the channel mix and GPU by month change to that year. Click the newest year again."),
    ],
  },
  {
    id: "dashboard-test-sales-move-tiles",
    tab: "Dashboard",
    title: "New sales move the headline tiles by exactly their figures",
    scenarios: ["owed-exposed"],
    steps: [
      s("Press Create for owed-exposed (if it already exists, Clear it first so the Before figures are fresh).", "Created: 4 TEST cars sold this year (TOWED001–TOWED004). A \"Before and now\" box appears below the test data."),
      s("In the \"Before and now\" box, read the Change column for Dashboard Sales, Revenue, Gross and Gross with pack (then open Dashboard to see the same tiles).", "Sales up by 4; Revenue up by $46,300 (12,500 + 13,000 + 11,000 + 9,800); Gross up by $7,200 (2,250 + 1,750 + 1,650 + 1,550); Gross with pack up by $8,300 (the $1,100 of pack added back)."),
      s('Open Dashboard. On the Sales tile (top left), click the blue words "See the cars". A list of cars opens; type TOWED in its "Find a car" box.', "Each shows its Sale and Gross: TOWED001 $12,500 / $2,250, TOWED002 $13,000 / $1,750, TOWED003 $11,000 / $1,650, TOWED004 $9,800 / $1,550."),
    ],
  },
  {
    id: "dashboard-tile-cars",
    tab: "Dashboard",
    title: "Clicking a tile lists the cars behind it",
    scenarios: [],
    steps: [
      s('On the Sales tile, click "See the cars".', 'A list "Sales in <year>": "<n> cars … Click a VIN to open the car." The count equals the Sales tile.'),
      s("Check the columns.", "VIN, Stock #, Market, Channel, Bought, Sold, Sold to, Cost, Sale, Gross, Days."),
      s("Click any VIN.", "The car's own page opens."),
    ],
  },
  {
    id: "dashboard-channel-mix-gpu-month",
    tab: "Dashboard",
    title: "Channel mix bar and GPU by month",
    scenarios: [],
    steps: [
      s("Look at Channel mix.", 'One bar split into Wholesale, BC regular, BC fleet, BC driveway (and any other channel in the book). Hovering a part shows "<channel>: <n> units (<pct>%)".'),
      s("Hover a month bar in GPU by month.", "It shows that month's GPU and number of cars."),
      s("Pick a year with no sales, if there is one.", '"No sales in this year yet." in both panels instead of a broken chart.'),
    ],
  },
  {
    id: "dashboard-street-owed",
    tab: "Dashboard",
    title: "Money on the street: owed, over 30 days and fully exposed",
    scenarios: ["owed-exposed"],
    steps: [
      s("Open Dashboard and find Money on the street.", 'Four tiles: "Unsold — we own it", "Owed to us", "Owed over 30 days", "Fully exposed". The note: "Today, whatever year is picked."'),
      s('Click "Owed to us".', "The list includes TOWED001 (TEST DEALER 1, $12,500), TOWED002 (TEST DEALER 1, $13,000) and TOWED004 (TEST DEALER 2, $9,800); TOWED003 (paid today) is not in it."),
      s('Click "Owed over 30 days".', "It includes TOWED001 (45 days) and TOWED004 (35 days); not TOWED002 (20 days)."),
      s('Click "Fully exposed".', "It includes TOWED002 only of the test cars: delivered 15 days ago, title sent to the dealer 10 days ago, not paid."),
      s("Click TOWED001's VIN.", "Its page: Sold to TEST DEALER 1; Delivered and Date dealer paid us read \"missing\" in red."),
    ],
  },
  {
    id: "dashboard-street-unsold",
    tab: "Dashboard",
    title: "Unsold stock and its cost, before and after an Auction sale",
    scenarios: ["auction-own-sale"],
    steps: [
      s('Before pulling the Auction, click "Unsold — we own it".', "The list includes TESTAOWN000000001 (TAOWN001) at a cost of $16,250 ($16,000 + $250 pack); TAOWN002 is not in it (the book already has it sold)."),
      s("Open Auction, press Pull now, then come back to Dashboard.", "TAOWN001 is now sold, so it has left Unsold and the tile's cost has dropped by $16,250."),
    ],
  },
  {
    id: "dashboard-channel-market-months",
    tab: "Dashboard",
    title: "By channel, by market and month by month",
    scenarios: [],
    steps: [
      s("Find By channel and By market.", "For each channel and market: Units, Revenue, Gross, GPU. The units add up to the Sales tile."),
      s("Click a channel's number.", 'A list "<channel> sales in <year>" opens with that many cars.'),
      s("In Month by month, click a month.", "A breakdown by Channel and by Market for that month; its units equal the month's Units."),
      s("Click a count in the breakdown.", 'A list "Sales in <month> <year>" opens.'),
    ],
  },
  {
    id: "dashboard-pipeline",
    tab: "Dashboard",
    title: "Pipeline: unsold cars by market and age",
    scenarios: ["auction-own-sale"],
    steps: [
      s("Before pulling the Auction, find Pipeline.", "One row per market: Unsold, 0–30 days, 31–60 days, Over 60 days, Cost. The note says age counts from the purchase date."),
      s("Click PHOENIX's 0–30 days number.", 'A list "PHOENIX: unsold 0-30 days" that includes TAOWN001 at 15 days.'),
      s("Click a number in Over 60 days.", "Every car in that list has Days over 60."),
    ],
  },
  {
    id: "dashboard-buy-fees",
    tab: "Dashboard",
    title: "Buy fees: charged, collected, owed and tiers",
    scenarios: ["auction-own-sale"],
    steps: [
      s("Press Pull now for the Auction here (or on the Auction page), then Refresh the \"Before and now\" box.", "Buy fees charged has gone up by $700 (TAOWN001 and TAOWN002, $350 each). Both are unpaid, so Owed has gone up by $700 and Collected is unchanged. Charged = Collected + Owed."),
      s("Click the $350 tier.", 'A list "<year> sales with a $350 buy fee" that includes TAOWN001 and TAOWN002.'),
    ],
  },
  {
    id: "dashboard-kicks-d2d",
    tab: "Dashboard",
    title: "Kicks and buybacks, and the Dealer to dealer fold",
    scenarios: ["fc-costs", "d2d-unwind"],
    steps: [
      s("Press Pull now for Fleet Command, then Refresh the \"Before and now\" box.", 'Kicks has gone up by 1 (TFCCO002, kicked back by TEST DEALER KICKED). The note "Who kicked and who bought back waits on VB-859."'),
      s("Find Dealer to dealer.", "Deals, Sale fees, Buy fees, Goodwill for the year. With d2d-unwind: 3 more deals, Sale fees +$800, Buy fees +$950, Goodwill +$600; the BB unwind (TD2DU003BB) is not counted."),
      s("Compare Deals with the Deals tile on Dealer to Dealer (Year to date).", "They match."),
    ],
  },
  {
    id: "dashboard-gross-buy-fee",
    tab: "Dashboard",
    title: "Gross takes off the buy fee",
    scenarios: ["auction-own-sale"],
    steps: [
      s("Open Auction and press Pull now. Open Vehicles, search TESTAOWN000000001 and open it.", "Sale price $20,600, Buy fee $350, Sold to TEST DEALER AUCTION."),
      s('Read "What the company made".', "Sale price $20,600; less total cost −$16,250; less buy fee −$350; Gross on the car $4,000."),
    ],
  },

  // ───────────────────────────── Vehicles ─────────────────────────────
  {
    id: "vehicles-search",
    tab: "Vehicles",
    title: "Search by VIN, stock #, dealer, buyer or seller",
    scenarios: ["owed-exposed", "rep-cars"],
    steps: [
      s("Open Vehicles and type TEST in the search box.", "Only test cars: the TOWED and TREPS cars."),
      s("Type TOWED003.", "Just TESTOWED000000003."),
      s("Type TEST DEALER 2.", "Just TOWED004 (searching the dealer works for admins)."),
      s("Type TEST REP D.", "TREPS006 (TEST REP D bought it)."),
      s("Type TE (two letters).", 'The hint "Dealer, make, model, buyer, seller and FROM need 3 characters or more"; only VIN / stock matches are listed.'),
    ],
  },
  {
    id: "vehicles-filters",
    tab: "Vehicles",
    title: "Location, channel and title status pick-lists",
    scenarios: [],
    steps: [
      s("Open the Location list.", "It lists only locations that are in the book. Pick one: every row shows that location."),
      s("Open the Channel list and pick BC fleet.", "Every row's Channel is BC fleet; the total drops."),
      s("Open Title status and pick In House.", "Every row's Title is In House. Clear the three filters."),
      s("Change Rows per page at the bottom and go to page 2.", "The list pages correctly; the total does not change."),
    ],
  },
  {
    id: "vehicles-car-page",
    tab: "Vehicles",
    title: "The car's page: cards and missing fields in red",
    scenarios: ["owed-exposed"],
    steps: [
      s("Search TOWED001 and click its VIN.", "Cards: Purchase, Location & channel, Sale, Cost lines, Commissions. Purchase price $10,000, Pack amount $250, PHOENIX, Wholesale."),
      s("Read the Sale card.", 'Sale price $12,500, Sold to TEST DEALER 1; Delivered and Date dealer paid us read "missing" in red, because the car is sold.'),
      s("Open TOWED003.", "Delivered and Date dealer paid us (today) show dates; nothing on the Sale card is red."),
      s("Read the Purchase card of TOWED003.", 'Date we paid for the car is red "missing" (the scenario sets no paid-for date and the car is not CFAS-funded).'),
    ],
  },
  {
    id: "vehicles-waterfall",
    tab: "Vehicles",
    title: "The money waterfall, with a rule broken",
    scenarios: ["payroll-run"],
    steps: [
      s("Search TPAYR001 and open it.", 'Below Commissions: "What the company made · gross, less the flat, then split with the buyer".'),
      s("Read the steps.", "Sale price $12,000; less total cost −$10,250; less buy fee $0; Gross on the car $1,750; less seller flat −$100 (TEST REP B); to split $1,650; less the buyer's half −$150 (TEST REP A); The company keeps $1,500 (13% of the sale)."),
      s("Read the red box under it.", '"Buyer commission is $150; the rule gives $825 (half of gross less the flat)." The test line deliberately breaks the rule.'),
    ],
  },
  {
    id: "vehicles-edit-wins",
    tab: "Vehicles",
    title: "Editing a figure saves and is logged",
    scenarios: ["owed-exposed"],
    steps: [
      s("Open TOWED003 and press Edit.", "The Edit Vehicle form with its values (Sale price 11000)."),
      s("Change Sale price to 11100 and press Save changes.", 'Toast "Vehicle updated"; the page shows $11,100.'),
      s("Scroll to Across the apps → History.", "The change: Sale price, From $11,000, To $11,100, Source edited here, with your name."),
      s("Press Edit again, clear the VIN and press Save changes.", '"VIN is required"; nothing saved. Set the price back to 11000.'),
    ],
  },
  {
    id: "vehicles-add",
    tab: "Vehicles",
    title: "Add Vehicle with Bought from and channel",
    scenarios: [],
    steps: [
      s("Open Vehicles and press Add Vehicle.", "Add Vehicle: VIN, Stock #, Title status, Location, Channel, Origin, Bought from, Purchase price / date, Sale price / date, Pack amount, Pack override."),
      s("Enter VIN TESTADDV000000001, Stock # TADDV001, Location PHOENIX, Channel Wholesale, Bought from TEST AUCTION, Purchase price 10000, today's Purchase date, Pack amount 250. Press Create vehicle.", 'Toast "Vehicle created"; the new car\'s page opens with those values.'),
      s("Go back to Vehicles and search TESTADDV.", "The car is listed. Clear all test data on the Testing page removes it (its VIN starts TEST)."),
    ],
  },
  {
    id: "vehicles-pack-rule",
    tab: "Vehicles",
    title: "The pack-rule check",
    scenarios: ["owed-exposed"],
    steps: [
      s("Open TOWED001 (PHOENIX, Wholesale), press Edit, set Pack amount to 999 and save.", '"Pack amount doesn\'t match the location/channel rule (Phoenix wholesale $250, $350 everywhere else, $0 on D2D)." in red.'),
      s("Go back to Vehicles and search TOWED.", 'TOWED001\'s Pack column says "Pack mismatch"; the others say OK.'),
      s("Edit it, tick Pack override, save.", "The banner is gone: an override may differ."),
      s("Untick Pack override, set Pack amount back to 250, save.", "No banner; the list says OK."),
    ],
  },
  {
    id: "vehicles-waiting-fc",
    tab: "Vehicles",
    title: "Cars in Fleet Command waiting for purchase details",
    scenarios: ["fc-waiting"],
    steps: [
      s("Open Fleet Command and press Pull now.", 'Toast "Pulled from Fleet Command". Not in the book counts TESTFCWT000000001.'),
      s("Open Vehicles.", 'An amber card "<n> cars in Fleet Command waiting for purchase details" with Show.'),
      s("Press Show.", "Row: Car 2020 Honda Accord EX, VIN TESTFCWT000000001, Stock # TFCWT001, Bought from TEST AUCTION SOURCE · PHOENIX, AZ, Date 3 days ago, Fleet Command status active, and Add."),
      s("Press Add.", "Add Vehicle is filled in: VIN TESTFCWT000000001, Stock # TFCWT001, Origin PHOENIX, AZ, Bought from TEST AUCTION SOURCE, Purchase date 3 days ago, Channel Wholesale."),
      s("Enter Purchase price 8500, Location PHOENIX and press Create vehicle.", 'Toast "Vehicle created"; the car page opens.'),
      s("Go back to Vehicles.", "TESTFCWT000000001 has left the waiting card (the card is gone if it was the only one)."),
    ],
  },
  {
    id: "vehicles-add-bc-commission",
    tab: "Vehicles",
    title: "Add a Buy Center commission from the car",
    scenarios: ["payroll-run"],
    steps: [
      s("Open TPAYR005 (BC regular) and press Add Buy Center commission on its Commissions card.", 'Dialog "Add a Buy Center commission" with the car already found (BC regular).'),
      s("Leave Person blank and press Save commission.", '"Enter the person\'s name." Nothing saved.'),
      s("Enter Person TEST REP B, Amount 75, press Save commission.", 'Toast "Commission saved: $75 for TEST REP B on TPAYR005"; the Commissions card now has bc_buyer TEST REP A $200 and bc_buyer TEST REP B $75.'),
    ],
  },
  {
    id: "vehicles-across-apps",
    tab: "Vehicles",
    title: "Across the apps: the car in Fleet Command and the Auction",
    scenarios: ["fc-costs", "auction-own-sale"],
    steps: [
      s("Press Pull now on Fleet Command and on Auction.", "Both pulls finish without an error toast."),
      s("Open TFCCO001 and scroll to Across the apps.", '"2. Recon and transport — Fleet Command": Status, On the ground, Delivered to dealer (yes, 3 days ago), and the cost lines TEST VENDOR DETAIL $300 (paid, check TEST1001), TEST VENDOR MECH $400 + $100 (approved, not paid), TEST TRANSPORT IN $450, TEST TRANSPORT OUT $275.'),
      s("Read 4. Money in the book.", "Recon and transport $1,525; Costs came from Fleet Command $1,525; Pack $250; Sale price $18,000; Gross $1,225."),
      s("Open TAOWN001 and scroll to Across the apps.", '"3. Sold — Auction": Buyer TEST DEALER AUCTION, Final price $20,000, Buy fee $350, Transport $250, PO status completed. "1. Bought" says "Not in the CRM: bought at auction or traded in".'),
      s("Read History.", "Sale price, Sale date, Buy fee and Sold to written with Source Auction."),
    ],
  },
  {
    id: "vehicles-story-bands",
    tab: "Vehicles",
    title: "Kicked and buyback bands on the car",
    scenarios: ["fc-costs", "payroll-run"],
    steps: [
      s("Pull Fleet Command, then open TFCCO002.", 'A "Kicked — the deal came apart — what it cost" band: Kicked by TEST DEALER KICKED, Date kicked 25 days ago, reason "TEST kick: frame damage", Return transport.'),
      s("Open TPAYR007BB.", 'A "Buyback — the car came back to us" band: The line this undid TPAYR007 (a link), Sold to originally TEST DEALER PAYROLL, Seller on that line TEST REP B, Seller flat paid "$100 on <35 days ago>".'),
    ],
  },
  {
    id: "vehicles-import-button",
    tab: "Vehicles",
    title: "STOCK_DATA upload is there for admins",
    scenarios: [],
    steps: [
      s("Open Vehicles.", "Import STOCK_DATA CSV and Add Vehicle at the top right."),
      s("(Optional, only with a real export) press Import STOCK_DATA CSV and pick the file.", 'Toast "Import complete: <n> vehicles processed from <rows> rows." A car already in the book is updated, never added twice.'),
    ],
  },

  // ───────────────────────────── Buyers & Sellers ─────────────────────────────
  {
    id: "reps-board",
    tab: "Buyers & Sellers",
    title: "The board: bought, sold, GPU",
    scenarios: ["rep-cars"],
    steps: [
      s("Open Buyers & Sellers on this year.", "The board: Rep, Bought, GPU on buys, with pack, Sold, GPU on sales, with pack, Pack on his buys, Open cars."),
      s("Find TEST REP C.", "Bought 2, GPU on buys $1,250 (with pack $1,500), Sold 4, GPU on sales $1,500 (with pack $1,750), Pack on his buys $500 (6 sides, so on the board)."),
      s("Click TEST REP C's Bought number.", 'A list "TEST REP C: bought" with exactly TREPS004 and TREPS005.'),
      s("Find CASEY ARAGON.", "His Bought is 3 higher and Sold 2 higher than without the scenario (TREPS001–003 bought, TREPS004–005 sold)."),
    ],
  },
  {
    id: "reps-not-on-board",
    tab: "Buyers & Sellers",
    title: "Not on the board, and Phoenix against Dallas",
    scenarios: ["rep-cars"],
    steps: [
      s('Open "Not on the board".', "TEST REP D is listed with 1 car (TREPS006) and why: fewer than 5 sides."),
      s("Find Phoenix against Dallas.", "Per market on the wholesale channel only: Bought / Sold, GPU, with pack; Where the gap comes from; The same buyer in both markets."),
      s("Click PHOENIX's Bought number.", 'A list "Phoenix (AZ): bought, wholesale" that includes the TREPS cars.'),
    ],
  },
  {
    id: "reps-rep-page",
    tab: "Buyers & Sellers",
    title: "A rep's page",
    scenarios: ["rep-cars"],
    steps: [
      s("Click TEST REP C on the board.", "Tiles: Bought 2, Sold 4, Gross on buys $2,500, Gross on sales $6,000, Open cars."),
      s("Read Still coming in.", "Sold, not paid for: TREPS002 and TREPS003. Sold, not delivered: TREPS003."),
      s("Read His commission.", "Paid to date, On the next run, Waiting on the gate. On the next run includes TREPS001 and TREPS006 as seller ($100 each); Waiting includes TREPS002 and TREPS003."),
      s("Read GPU on buys by market, By month, and the commission lines.", "PHOENIX: Bought 2, Gross $2,500, GPU $1,250. Commission lines as buyer: TREPS004, TREPS005 ($150 each); as seller: TREPS001, 002, 003, 006 ($100 each)."),
    ],
  },
  {
    id: "reps-commission-upload",
    tab: "Buyers & Sellers",
    title: "Commission upload button (admins)",
    scenarios: [],
    steps: [
      s("Open Buyers & Sellers.", "Import STOCK_DATA CSV (commissions) at the top."),
      s("(Optional, with a real export) import it.", 'Toast "<n> new, <n> updated (<n> rows had no matching vehicle)". Negative buyer commissions (losses charged back) are loaded too.'),
    ],
  },

  // ───────────────────────────── Buy Center ─────────────────────────────
  {
    id: "bc-board",
    tab: "Buy Center",
    title: "Buy Center board by person",
    scenarios: [],
    steps: [
      s("Open Buy Center.", "By person: Person, Cars, GPU, GPU with pack, Pack, Regular, Fleet, Driveway, Commission. A coverage line: named on X of Y BC cars."),
      s("Read the held-off line.", '"<n> held off, <cars> cars" (fewer than 3 cars) or "nobody held off".'),
      s("Click a person's Cars number.", 'A list "<name>: cars" opens.'),
      s("Check James Onken.", "He is left off the board (named in the note) but his lines still count in Payroll."),
    ],
  },
  {
    id: "bc-person-page",
    tab: "Buy Center",
    title: "A Buy Center person's page",
    scenarios: ["payroll-run"],
    steps: [
      s("Click any person on the Buy Center board.", "Tiles: Cars, Gross, GPU, GPU with pack, Commission, and <month> month to date (book's last sale)."),
      s("Read By month and Bonus ladder (reference only).", "Month rows with Cars, Gross, GPU; the ladder with Ladder-eligible cars and Ladder pays (15 cars $500, 21 cars $1,500)."),
      s("Type /buy-center/TEST%20REP%20A in the address bar.", "Its commission lines list TPAYR005: Commission $200, Sale date blank (unsold), not paid. TEST REP A is not on the board: the board counts BC cars sold this year."),
    ],
  },
  {
    id: "bc-add-remove-commission",
    tab: "Buy Center",
    title: "Typing a Buy Center commission in and removing it",
    scenarios: ["payroll-run"],
    steps: [
      s("On Buy Center press Add a commission.", 'Dialog "Add a Buy Center commission": "Car: VIN, stock # or last six".'),
      s("Type TPAYR001 and press Enter.", '"not a Buy Center channel car" (it is Wholesale).'),
      s("Type xxxxxx and press Enter.", '"No car in the book matches that."'),
      s("Type TPAYR006, pick it, Person TEST REP B, Amount 0, Save commission.", '"Enter an amount other than zero."'),
      s('Amount 50, Note "test", Save commission.', 'Toast "Commission saved: $50 for TEST REP B on TPAYR006".'),
      s("Open /buy-center/TEST%20REP%20B.", "Two lines on TPAYR006: $100 (from the scenario) and $50 marked Entered, with the note."),
      s("Remove the $50 line.", '"Remove this commission line? Only lines typed in by hand can be removed." → OK → "Commission line removed". The $100 line has no remove.'),
    ],
  },

  // ───────────────────────────── Payroll ─────────────────────────────
  {
    id: "payroll-summary",
    tab: "Payroll",
    title: "Earned, paid, due and waiting per person",
    scenarios: ["payroll-run"],
    steps: [
      ONLY("payroll-run is"),
      s("Open Payroll.", "Tiles Earned, Paid, Due, Waiting; By person with the same four columns."),
      s("Find TEST REP A.", "Earned $950, Paid $300, Due $350, Waiting $300."),
      s("Find TEST REP B.", "Earned $500, Paid $200, Due $100, Waiting $200."),
    ],
  },
  {
    id: "payroll-wholesale-gate",
    tab: "Payroll",
    title: "Wholesale lane: delivered and the dealer paid",
    scenarios: ["payroll-run"],
    steps: [
      s("In Pay run pick Wholesale and Everything outstanding.", 'Gate: "delivered AND the buying dealer paid". Cycle: "Semi-monthly, the 1st and the 15th".'),
      s("Find the TEST REP A and TEST REP B pay sheets.", "TEST REP A: TPAYR001 buyer $150. TEST REP B: TPAYR001 seller $100. Sold to TEST DEALER PAYROLL, Delivered 15 days ago, Collected 10 days ago."),
      s('Open "Waiting — earned, gate not met" with Show.', 'TPAYR002 TEST REP A $150 and TEST REP B $100 waiting on "delivery + dealer payment"; TPAYR003 TEST REP A $150 waiting on "dealer payment".'),
      s("Look for TPAYR004 and TPAYR007.", "On no sheet and not waiting: already paid."),
    ],
  },
  {
    id: "payroll-bc-lane",
    tab: "Payroll",
    title: "Buy Center lane: we paid for the car",
    scenarios: ["payroll-run"],
    steps: [
      s("In Pay run pick Buy Center.", 'Gate: "we paid for the vehicle". Cycle: "Biweekly, Wednesday to Tuesday, paid the Friday".'),
      s("Find TEST REP A's sheet.", "TPAYR005, buy center, $200 (we paid for it 12 days ago; it doesn't need to be sold)."),
      s("Open Waiting with Show.", 'TPAYR006 TEST REP B $100 waiting on "we have not paid for it yet".'),
      s("Pick Retail.", "A note that the book has no retail data yet; no sheets."),
    ],
  },
  {
    id: "payroll-pay-date",
    tab: "Payroll",
    title: "Pay date, this period only, weekend paydays",
    scenarios: ["payroll-run"],
    steps: [
      s("Under Pay date click one of the suggested dates.", 'The run reloads: "this run covers <start> to <end>".'),
      s("Pick This period only.", "Only lines whose gate cleared inside that window stay; Everything outstanding brings the rest back."),
      s("In Wholesale, type a 1st or 15th that falls on a Saturday or Sunday.", '"scheduled Sat …, paid Mon …": a weekend payday moves to the Monday after (Working assumption).'),
      s("Type a date that is not a payday.", '"<date> is not a scheduled payday (window of …)".'),
    ],
  },
  {
    id: "payroll-bonus-chargeback",
    tab: "Payroll",
    title: "Bonus and chargeback on a pay sheet",
    scenarios: ["payroll-run"],
    steps: [
      s("On TEST REP A's wholesale sheet ($150), enter Bonus 200 with no reason and add it.", '"Say what the bonus is for — it prints on the sheet". Not added.'),
      s('Add it with the reason "test bonus".', 'The sheet shows bonus $200.00 and totals $350.00; Run total goes up $200 and says "includes bonus".'),
      s("Add a Chargeback: stock TPAYR004, amount 50, no reason.", '"Say why — it is required and prints on the sheet."'),
      s('Add it with the reason "test chargeback".', "The sheet shows chargeback −$50.00 (TPAYR004 was paid 45 days ago) and totals $300.00."),
      s("Try a chargeback on TPAYR002.", "Refused: he has not been paid on that car yet, so it can't be charged back."),
      s("Remove the bonus and the chargeback.", "TEST REP A's sheet is back to $150.00."),
    ],
  },
  {
    id: "payroll-buyback-suggestion",
    tab: "Payroll",
    title: "$100 buyback chargeback suggestion: take it or waive",
    scenarios: ["payroll-run"],
    steps: [
      s('In the Wholesale run find "$100 buyback chargebacks — suggested, pending VB-859".', "A row: Seller TEST REP B, Buyback TPAYR007BB, Original TPAYR007 \"flat paid <35 days ago>\", Bought back 7 days ago, Resold \"not resold yet\", Amount −$100.00, Take it / Waive."),
      s("Press Take it.", '"on the sheet" with undo; TEST REP B\'s sheet shows "Buyback chargeback" −$100.00 and totals $0.00.'),
      s("Press undo.", "Back to Take it / Waive; the sheet is $100.00 again."),
      s('Press Waive, reason "test waive".', '"waived" (hover shows the reason) with undo; nothing comes off the sheet.'),
      s("Press undo.", "Suggested again."),
    ],
  },
  {
    id: "payroll-payment-details-close",
    tab: "Payroll",
    title: "Payment details, print / CSV / copy, and Close the run",
    scenarios: ["payroll-run"],
    steps: [
      s("Read first: closing a run stamps EVERY due line in that lane paid, real local lines included, and clearing the scenario does not undo stamps on real lines. Use the Buy Center lane with This period only and a pay date whose window holds only TPAYR005 (paid for 12 days ago), or mark this case Skipped.", "The run shows only TEST REP A's sheet with TPAYR005 $200."),
      s("Leave How they're paid on — pick — and press Close the run.", 'Toast "The run can\'t close yet: 1 pay sheet is missing payment details", with what is missing in red.'),
      s("Pick Check; enter a check number, a date and From which account.", '"1099: a check gets written." and no "Missing before the run can close".'),
      s("Press Print / save all sheets, then Export CSV, then Copy as text.", 'A print window with TEST REP A\'s sheet; toasts "Copied: The run is on the clipboard as CSV" and "… as text".'),
      s("Press Close the run, then Close the run in the dialog.", 'Toast "Run closed: 1 pay sheets, $200.00. 1 commission lines stamped paid <pay date>."'),
      s("Reload Payroll.", "TEST REP A: Paid $500, Due $150. TPAYR005 has left the Buy Center run."),
      s("Open Runs already paid and pick the run.", '"closed here", Buy Center $200.00 by you, the check details and the TPAYR005 line; "Copy this run as text" copies it.'),
    ],
  },
  {
    id: "payroll-past-runs",
    tab: "Payroll",
    title: "Runs already paid: lookback",
    scenarios: [],
    steps: [
      s('Open "Look back at a run already paid…".', "Paid dates with Lines and Paid out; How far back: Last 24 paid dates / Last 60 / All."),
      s("Pick an older run.", "People and car lines rebuilt from the commission paid dates, with the note that bonuses paid outside Stock Data are not in the book. Back to the list returns."),
    ],
  },

  // ───────────────────────────── Recon ─────────────────────────────
  {
    id: "recon-tiles-market",
    tab: "Recon",
    title: "Recon tiles and the market picker",
    scenarios: [],
    steps: [
      s("Open Recon.", "Tiles Spent, Wholesale, Retail, Cars touched ($ a car); When the vendors were paid; Recon by month; What the money went on; Who was paid; Heaviest cars; Every recon line."),
      s("Pick Phoenix, then Dallas, then Other, then All.", "Every number changes with the market; All is the sum of the three."),
      s("Click Cars touched.", '"Cars with a recon line": most recon first, with Recon, Total cost and Gross.'),
    ],
  },
  {
    id: "recon-narrow-lines",
    tab: "Recon",
    title: "Clicking a month, vendor, kind of work or run narrows the lines",
    scenarios: [],
    steps: [
      s("Click a month in Recon by month.", "Every recon line shows only that month; a chip names the filter."),
      s("Also click a vendor in Who was paid.", "Both filters apply. Clear <filter> removes one; Clear filters removes all."),
      s("Use the Book, Paid and Source pickers above the lines.", "Wholesale PDI / Retail PDI, Vendor paid / Not paid, Sheet only / Fleet Command only each narrow the table; 100 lines a page."),
    ],
  },
  {
    id: "recon-fc-lines",
    tab: "Recon",
    title: "Fleet Command recon jobs, with approved / paid / check number",
    scenarios: ["fc-costs"],
    steps: [
      s("Open Fleet Command and press Pull now.", "The pull finishes."),
      s("Open Recon; in Who was paid click TEST VENDOR DETAIL.", "One line: TFCCO001, $300, marked FC, Check TEST1001, Vendor paid 6 days ago. (TFCCO002's $250 Detail is NOT there: the sheet already has a PDI line for that car.)"),
      s("Clear filters and click TEST VENDOR MECH.", 'Two lines on TFCCO001: Wholesale PDI $400 and Retail PDI $100 (retail), both "not paid".'),
      s("Set Source = Sheet only and click TEST SHEET VENDOR.", "TFCCO002's $200 \"TEST sheet PDI\" line."),
      s("Click Cars touched and find TFCCO001.", "Recon $800, Gross $1,225."),
    ],
  },

  // ───────────────────────────── Transport ─────────────────────────────
  {
    id: "transport-legs",
    tab: "Transport",
    title: "Inbound, outbound and kicked kept apart",
    scenarios: [],
    steps: [
      s("Open Transport.", "Tiles Inbound, Outbound, Kicked, All transport (loads and $ each); When the haulers were paid; Each leg, month by month; Haulers; Lanes; Kicked transport: what the unwinds cost; Every load."),
      s("Pick Phoenix, Dallas, Other, All.", "Every number follows the market."),
      s("Click a month, then a hauler, then a lane.", "Every load narrows each time; Clear filters brings everything back."),
      s("Click See the loads on Kicked.", "Only kicked-leg loads."),
    ],
  },
  {
    id: "transport-fc-lines",
    tab: "Transport",
    title: "Fleet Command transport, and the transport kept from before a kick",
    scenarios: ["fc-costs"],
    steps: [
      s("Pull Fleet Command, open Transport and click hauler TEST TRANSPORT IN.", "Two inbound loads, FC: TFCCO001 $450 and TFCCO002 $350."),
      s("Clear filters, click TEST TRANSPORT OUT.", "Two outbound loads: TFCCO001 $275 and TFCCO002 $225."),
      s("Clear filters, set Leg = Kicked.", "TFCCO002's transport from before its kick: TEST TRANSPORT KICK IN $300 and TEST TRANSPORT KICK OUT $200."),
      s("Read Kicked transport: what the unwinds cost.", "It includes those two loads ($500)."),
    ],
  },

  // ───────────────────────────── Dealers ─────────────────────────────
  {
    id: "dealers-tiles",
    tab: "Dealers",
    title: "Dealers owing, fully exposed, over 30 days",
    scenarios: ["owed-exposed"],
    steps: [
      s("Create owed-exposed (Clear it first if it exists), then read the Dealers rows in the \"Before and now\" box.", "Dealers owing up by $35,300 on 3 vehicles; Fully exposed up by 1 vehicle ($13,000); Over 30 days up by 2 vehicles ($22,300); Dealers in the book up by 2."),
      s("Find TEST DEALER 1 in By dealer.", "Bought 3, Owes on 2, Owed $25,500, Exposed $13,000, Oldest 45d, Chase notes 1."),
      s("Find TEST DEALER 2.", "Bought 1, Owes on 1, Owed $9,800, Oldest 35d."),
      s('Click "Over 30 days".', "Includes TOWED001 (45 days, TEST DEALER 1) and TOWED004 (35 days, TEST DEALER 2)."),
      s('Click "Fully exposed".', "Includes TOWED002 (delivered, title gone), not TOWED001."),
    ],
  },
  {
    id: "dealers-search-detail",
    tab: "Dealers",
    title: "Find a dealer and the dealer's page",
    scenarios: ["owed-exposed"],
    steps: [
      s("Type TEST DEALER in Find a dealer.", 'TEST DEALER 1 and TEST DEALER 2. Type ZZZZ: "No dealer in the book matches that."'),
      s("Open TEST DEALER 1.", "Owes on 2 ($25,500), Over 30 days 1 ($12,500), Car and title gone 1 ($13,000 · no leverage left), Oldest 45d, All time $36,500 revenue."),
      s("Read the table.", 'TOWED001 (45 days, $12,500, not delivered, chase note "TEST: promised a check Friday") and TOWED002 (20 days, $13,000, delivered, shaded: car and title gone). Total $25,500. TOWED003 is not listed.'),
      s("Press Back to Dealers.", "Back on Dealers."),
    ],
  },
  {
    id: "dealers-statement",
    tab: "Dealers",
    title: "Send a statement under three billing rules",
    scenarios: ["owed-exposed"],
    steps: [
      s("On TEST DEALER 1 find Send a statement.", "Three rules: Delivered and title sent (1 vehicle, $13,000), Delivered (1, $13,000), Everything sold (2, $25,500)."),
      s("Pick Delivered and title sent and press Copy as text.", 'Toast "Statement copied". Pasted, it lists TOWED002 only, total $13,000.'),
      s("Pick Everything sold and press Email text.", 'A box: "Subject: Outstanding balance — TEST DEALER 1 — $25,500.00 (everything sold)" with TOWED001 and TOWED002 and the chase note; "Stock Data does not send it."'),
    ],
  },
  {
    id: "dealers-chase-notes",
    tab: "Dealers",
    title: "Michelle's chase notes (CHECK_STATUS)",
    scenarios: ["owed-exposed"],
    steps: [
      s("Find TEST DEALER 1 in By dealer.", "Chase notes 1."),
      s("Scroll to Michelle's chase notes (CHECK_STATUS).", 'The last upload (by whom, when) or "No CHECK_STATUS file has been uploaded."'),
      s("(Optional, with a real CHECK_STATUS file) press Import CHECK_STATUS.", 'Toast "<n> chase notes loaded from <rows> rows (… match a car …), replacing the … from the last upload."'),
    ],
  },

  // ───────────────────────────── Dealer to Dealer ─────────────────────────────
  {
    id: "d2d-tiles",
    tab: "Dealer to Dealer",
    title: "D2D tiles and where the money comes from",
    scenarios: ["d2d-unwind"],
    steps: [
      s("Create d2d-unwind (Clear it first if it exists), then read the Dealer to Dealer rows in the \"Before and now\" box.", "Deals +3 and \"unwound as well\" +1; Gross +$1,150; Net +$975; Value moved +$56,000; Sale fees +$800; Buy fees +$950; Losing deals +1."),
      s("Click See the deals on Deals.", "TD2DU001, TD2DU002, TD2DU003 listed; TD2DU003BB is not."),
      s("Click Losing deals.", "TD2DU002: Gross −$150 (fees $450 − goodwill $600), Net −$195."),
      s("Read Where the money comes from.", "Sale fees + Buy fees + Transport margin − Goodwill = Gross."),
    ],
  },
  {
    id: "d2d-periods-grouping-pct",
    tab: "Dealer to Dealer",
    title: "All / year to date / month to date, grouping, the % picker",
    scenarios: ["d2d-unwind"],
    steps: [
      s("Switch All deals, Year to date, Month to date.", "Every tile follows the period (the TEST deals are within the last 20 days)."),
      s("Group By month, Buying dealer, Selling dealer.", 'The Grouped table regroups (Deals, Value moved, Fees, Gross, Net, Not collected); "Unwinds are left out here". Selling dealer: TEST D2D DEALER A has 3 deals.'),
      s("Read the per-rep table at 10%.", "TEST REP A brought in 3 deals, sale fees $800, commission $80; TEST REP B sold 3, buy fees $950, commission $95; all Not yet run."),
      s("Change Commission rate on a fee to 15.", "Those become $120 and $142.50 (or $143). Reload the page: back to 10% (nothing saved)."),
    ],
  },
  {
    id: "d2d-by-dealer-unwind",
    tab: "Dealer to Dealer",
    title: "By dealer with loss ratio, and an unwind matched to its deal",
    scenarios: ["d2d-unwind"],
    steps: [
      s("Find the test dealers in By dealer.", "TEST D2D DEALER C: sold to 1, Goodwill $600, Losing deals 1, Loss ratio 100%. TEST D2D DEALER B: sold to 2, Loss ratio 0%."),
      s("Find TD2DU003BB.", '"reversal, not a loss", BB, reversing TD2DU003.'),
      s("Open TD2DU003.", "Unwound by TD2DU003BB. Worked out (Darren's rule): Sale fee $300, Buy fee $300, Gross $600, commission $30 + $30 (10% by rule), Net $540, Collected 15 days ago."),
      s("Open TD2DU003BB.", '"an unwind: a reversal, not a loss, and left out of the D2D totals" and "Reverses TD2DU003".'),
    ],
  },
  {
    id: "d2d-add-edit-deal",
    tab: "Dealer to Dealer",
    title: "Add a deal and edit it",
    scenarios: [],
    steps: [
      s("Press Add Deal.", "New D2D Deal: VIN, Stock #, Year, Make, Model, Vehicle price, From, Sold to, Brought in by, Sold by, dates, fees, transport, goodwill, commissions, gross / net as typed."),
      s("Leave VIN blank and press Create deal.", '"VIN is required".'),
      s("Enter VIN TESTD2DA000000001, Stock # TD2DA001, From TEST D2D DEALER X, Sold to TEST D2D DEALER Y, Sale fee 300, Buy fee 400, today's Sale date. Create deal.", 'Toast "Deal created"; the deal page: Gross $700, commissions $30 and $40 "10% of the … fee", Net $630.'),
      s("Edit it: Goodwill 100, Save changes.", 'Toast "Deal updated"; Gross $600, Net $530. Saving again unchanged says "Nothing changed". Clear all test data removes the deal (its VIN starts TEST).'),
    ],
  },
  {
    id: "d2d-data-check",
    tab: "Dealer to Dealer",
    title: "D2D's own data check",
    scenarios: ["d2d-unwind"],
    steps: [
      s('Scroll to "Data check: the D2D book against itself".', "Gross = sale fee + buy fee + transport margin − goodwill; Net = gross − both commissions; Commission is 10% of its own fee; Deals with no sale fee; Deals with no dealer we took the car from; Unwinds that do not match a deal; No pack on any of them."),
      s("Read Unwinds that do not match a deal.", "TD2DU003BB is matched, so it is not listed."),
    ],
  },

  // ───────────────────────────── Titles ─────────────────────────────
  {
    id: "titles-tiles",
    tab: "Titles",
    title: "Paid for with no title, sold and owed, unsold, inbound",
    scenarios: ["titles-driveway"],
    steps: [
      s("Open Titles.", "Tiles: Paid for, no title (at cost), Sold and still owed (owed to us), Unsold (at cost), Inbound (at the auction · in the post); then In house."),
      s("Click Paid for, no title.", "Includes TTITL001 (unsold, $9,000, paid 38 days ago) and TTITL002; not TTITL003 (title Clear, sent)."),
      s("Click Unsold.", "Includes TTITL001 and TTITL004."),
      s("Click Inbound.", "Includes TTITL002 (in the post) and TTITL004 (at the auction)."),
    ],
  },
  {
    id: "titles-in-post-certificates",
    tab: "Titles",
    title: "In the post, at the auction, certificates held",
    scenarios: ["titles-driveway"],
    steps: [
      s("Find In the post.", "TTITL002: Shipped 9 days ago, Days 9 (counted in the over-7 stale number), From TEST AUCTION, Addressed to PHOENIX, Tracking 1ZTEST0000000002, Sold to TEST DEALER TITLES, Owed $14,000."),
      s("Find Sitting at the auction.", "TTITL004 since 3 days ago, Who has it TEST AUCTION DALLAS, unsold."),
      s("Find Certificates of title held.", "On file includes TTITL003 (A123450003, AZ); it is not on any chase list (sold, paid, title sent)."),
    ],
  },
  {
    id: "titles-find-edit",
    tab: "Titles",
    title: "Find a vehicle and set its title",
    scenarios: ["titles-driveway"],
    steps: [
      s("In Find a vehicle type TTITL001 and press Search.", 'TESTTITL000000001 listed. A nonsense search: "No matches."'),
      s("Click it.", "Title information: Title status, Title number, Title state, Title sent to the dealer (mark sent), Title shipped to us (in the post), Title in house (mark received), Title notes."),
      s("Set Title status In House, Title number TEST123, Title state AZ, today's Title in house date, a note; Save changes.", 'Toast "Title info saved".'),
      s("Go back to Titles and click Paid for, no title.", "TTITL001 has left it."),
    ],
  },
  {
    id: "titles-mark-sent-exposed",
    tab: "Titles",
    title: "The title-sent date decides fully exposed",
    scenarios: ["owed-exposed"],
    steps: [
      s("Open Dealers.", "TEST DEALER 1: Exposed $13,000 (TOWED002)."),
      s("On Titles, Find a vehicle TOWED002, open it, clear Title sent to the dealer and Save changes.", 'Toast "Title info saved".'),
      s("Open Dealers again.", "Fully exposed has dropped by 1 vehicle and $13,000; TEST DEALER 1's Exposed is empty."),
      s("Set Title sent to the dealer back (10 days ago) and save.", "Fully exposed is back up by TOWED002."),
    ],
  },
  {
    id: "titles-driveway",
    tab: "Titles",
    title: "The driveway register",
    scenarios: ["titles-driveway"],
    steps: [
      s('Scroll to "Driveway: the register, and what the book says about it".', "Tiles: On the register, Still standing, Gone register not ticked, Paid for and still here, Tagged in the book, Ticked no delivery date."),
      s("Click Still standing.", "TTITL005 (2018 Nissan Altima, seller TEST REP A): not ticked, no delivery, 10d standing."),
      s("Click Gone, register not ticked.", "TTITL006 (2017 Ford Fusion): the book has it delivered 14 days ago."),
      s("Read On the register, no such VIN in the book.", "The 2015 Kia Optima (TESTTITL000000007) is named."),
      s("Read who sells driveway.", "TEST REP A: 2 deals, 1 still standing; TEST REP B: 1 deal. Gross column shown (full admin)."),
    ],
  },
  {
    id: "titles-imports",
    tab: "Titles",
    title: "Title and driveway uploads are there",
    scenarios: [],
    steps: [
      s("Open Titles.", "Import TITLES_SHIPPED, Import TITLE_PRESENT, Import TITLES_IN_HOUSE, Import DRIVEWAY."),
      s("(Optional, with real files) import each.", "A toast with the rows matched; TITLES_SHIPPED keeps From, Addressed to and Tracking."),
    ],
  },

  // ───────────────────────────── Accounts ─────────────────────────────
  {
    id: "accounts-cash",
    tab: "Accounts",
    title: "Cash on hand, landing today, overdrawn, the daily grid",
    scenarios: [],
    steps: [
      s("Open Accounts.", "Cash on hand (CFAS cash in bank included), Landing today (deposit lines, not yet a balance), Days of balances, Overdrawn."),
      s("Read Latest balances and Bank accounts.", "Account, Balance, As of; Entity, Bank, Account, Purpose, Last 4, Active."),
      s("Scroll the daily balances grid, press Show all.", "Last 14 days first, then all; below-zero in red; a dash means no figure that day."),
    ],
  },
  {
    id: "accounts-cfas-interest",
    tab: "Accounts",
    title: "CFAS interest and the cash-moved check",
    scenarios: [],
    steps: [
      s("Scroll to CFAS interest.", "Interest for the current month (days of days), In the facility today, Out in cars, CFAS cash; By month with Days, Average in facility, Opened, Closed, Peak, Cars funded, Interest."),
      s("Find September 2026 in By month (Darren's 30 Sept files loaded).", "Interest $6,114.23."),
      s('Read "Cash moved and the cars do not explain it".', 'Gaps with Cash moved, Paid back, Money put in, Unexplained, Cars funded in between; or "Every cash movement is explained."'),
      s("Check the import buttons.", "Import CFAS_FUNDED, CFAS_SETTLED, CFAS_CAPITAL, BANK_ACCOUNTS, CFAS_BALANCES."),
    ],
  },

  // ───────────────────────────── Fleet Command ─────────────────────────────
  {
    id: "fc-tiles-pull",
    tab: "Fleet Command",
    title: "Pull now, the tiles and what the pull wrote",
    scenarios: ["fc-waiting", "fc-costs"],
    steps: [
      s("Open Fleet Command and press Pull now.", 'Toast "Pulled from Fleet Command: <n> vehicles read; <n> delivered dates written".'),
      s("Read the tiles.", "Last good pull today; In Fleet Command (… found in the book); Not in the book includes TESTFCWT000000001; Came back."),
      s('Read "Written by the Fleet Command feed (latest 50)".', "Delivered for TESTFCCO000000001 (3 days ago) and TESTFCCO000000002 (8 days ago), Was blank."),
    ],
  },
  {
    id: "fc-came-back",
    tab: "Fleet Command",
    title: "Came back: kick or buyback",
    scenarios: ["fc-costs"],
    steps: [
      s("After Pull now, read Came back.", "TESTFCCO000000002 (TFCCO002) is listed with Sold to, Sold, Kicked, Dealer paid \"not paid\", Price $14,500."),
      s("Read Where it stands.", 'The dealer had not paid, so it is a kick: "Kick: nothing to create", no Create buyback record button.'),
    ],
  },
  {
    id: "fc-differences",
    tab: "Fleet Command",
    title: "Delivered and sold disagreements",
    scenarios: ["fc-costs"],
    steps: [
      s("Read Delivered in Fleet Command, no delivered date in the book.", "TFCCO001 and TFCCO002 are NOT here: the pull wrote both dates."),
      s("Read Delivered date differs, Delivered in the book not in Fleet Command, Sold in the book not in Fleet Command, Sold in Fleet Command not in the book.", 'Each shows VIN, Stock #, The book says, Fleet Command says, Book value is; or "None."'),
    ],
  },
  {
    id: "fc-pause",
    tab: "Fleet Command",
    title: "Pause sync and resume",
    scenarios: [],
    steps: [
      s("Press Pause sync.", '"Pause the Fleet Command sync? Nothing from Fleet Command will reach the book until you resume it." → OK → toast "Fleet Command sync paused".'),
      s("Look at the page and the Connections strip.", '"The Fleet Command sync is paused (by you, …)"; Pull now is greyed out; the strip shows Fleet Command red "paused" and "Needs attention".'),
      s("Press Resume sync.", 'Toast "Fleet Command sync resumed"; Pull now works; the strip is green again.'),
    ],
  },

  // ───────────────────────────── CRM ─────────────────────────────
  {
    id: "crm-tiles-not-in-book",
    tab: "CRM",
    title: "CRM purchases not in the book, and the blanks it fills",
    scenarios: ["crm-purchase"],
    steps: [
      s("Open Vehicles and search TCRMP / TESTCRMP.", "Only TESTCRMP000000002: no stock number, no purchase price (red missing), purchase date 10 days ago."),
      s("Open CRM and press Pull now.", 'Toast "Pulled from the CRM: <n> purchased cars read; … values written …".'),
      s("Read the tiles.", "Last good pull, Bought in the CRM (… found in the book), Not in the book, Disagree."),
      s('Read "Bought in the CRM, not in the book".', "TESTCRMP000000001: 2021 Toyota Camry SE, Bought today, Price $18,500, Buy center DDB Phoenix, AZ, Source website."),
      s("Open TESTCRMP000000002 again.", "Purchase price $21,000 and Stock # TCRMP002 filled in by the CRM; purchase date still 10 days ago."),
      s("Read Purchase date differs.", "TESTCRMP000000002: The book says 10 days ago, The CRM says 8 days ago (the CRM only fills a blank date)."),
    ],
  },
  {
    id: "crm-auto-add",
    tab: "CRM",
    title: "Add new purchases from the CRM",
    scenarios: ["crm-purchase"],
    steps: [
      s("On CRM find Add new purchases from the CRM.", '"Off: cars the CRM buys are only updated in the book, not added." with a date box and Turn on.'),
      s("Leave the date blank (today) and press Turn on.", 'Toast "New CRM purchases from <today> are added to the book"; the card says "On since <today>".'),
      s("Press Pull now.", "The toast says a car was added; Added lists TESTCRMP000000001, Stock # TCRMP001, $18,500, Bought today, Channel BC regular, Buy center DDB PHOENIX, AZ."),
      s("Open it from the Added table.", "The car page: Purchase price $18,500, Bought from DDB PHOENIX, AZ, Origin PHOENIX, AZ, Channel BC regular."),
      s("Press Turn off.", '"New CRM purchases are no longer added". (Clearing the scenario also restores the switch to how it was.)'),
    ],
  },
  {
    id: "crm-price-differs",
    tab: "CRM",
    title: "Purchase price differs: a hand edit is never overwritten",
    scenarios: ["crm-purchase"],
    steps: [
      s("Pull the CRM once, open TESTCRMP000000002, press Edit, set Purchase price 21500, save.", "Saved: $21,500."),
      s("Back on CRM press Pull now.", "The book keeps $21,500."),
      s("Read Purchase price differs.", "TESTCRMP000000002: The book says $21,500, The CRM says $21,000, Book value is edited here."),
      s("Read Stock number differs, Purchased in the CRM without a price or date, Purchased more than once in the CRM.", 'Each lists its cars or "None."'),
    ],
  },
  {
    id: "crm-pause",
    tab: "CRM",
    title: "Pause the CRM sync",
    scenarios: ["crm-purchase"],
    steps: [
      s("Press Pause sync on CRM and confirm.", "Paused banner; Pull now greyed out; the strip shows CRM paused."),
      s("Turn on Add new purchases (today) and wait past the next pull time.", "TESTCRMP000000001 is not added while paused."),
      s("Press Resume sync, then Pull now.", "The pull runs and TESTCRMP000000001 is added. Turn Add new purchases off again."),
    ],
  },

  // ───────────────────────────── Auction ─────────────────────────────
  {
    id: "auction-sale-written",
    tab: "Auction",
    title: "An Auction sale is written onto our car",
    scenarios: ["auction-own-sale"],
    steps: [
      s("Open TESTAOWN000000001 first.", "Bought 15 days ago for $16,000; no sale price, no sale date."),
      s("Open Auction and press Pull now.", 'Toast "Pulled from the Auction: <n> sales read; <n> values written to <n> cars".'),
      s("Open TESTAOWN000000001 again.", "Sale price $20,600 (20,000 + 350 buy fee + 250 transport), Sale date 2 days ago, Buy fee $350, Sold to TEST DEALER AUCTION."),
      s("Scroll to Across the apps → History.", "Each value written with Source Auction."),
    ],
  },
  {
    id: "auction-differences",
    tab: "Auction",
    title: "Sale price differs: the sheet's price is kept",
    scenarios: ["auction-own-sale"],
    steps: [
      s("After Pull now, read the tiles.", "Last good pull, Our cars sold (… found in the book), Not in the book (sold in the Auction only), Dealer to dealer."),
      s("Open TESTAOWN000000002.", "Sale price still $19,000 (as typed in); Buy fee $350 filled in by the Auction."),
      s("Read Sale price differs.", "TESTAOWN000000002: The book says $19,000, The Auction says $21,600, Book value is from the sheet upload."),
      s("Read Sale date differs, Buy fee differs, Sale undone in the Auction.", 'TAOWN001 and TAOWN002 are in none of them; each lists other cars or "None."'),
    ],
  },

  // ───────────────────────────── Rules & Data Check ─────────────────────────────
  {
    id: "rules-money",
    tab: "Rules & Data Check",
    title: "The money rules re-checked against the book",
    scenarios: ["payroll-run"],
    steps: [
      s("Open Rules & Data Check.", '"The money — re-checked against the book": Rule, Matched, Hit rate, Cars that miss. Every rule near 100%.'),
      s("Find the buyer-commission rule and click its Cars that miss.", 'A list "<rule> — cars that miss" that includes TPAYR001 (buyer $150 where the rule gives $825).'),
      s("Read What the build applies and Open — not ruled.", "Both are listed."),
    ],
  },
  {
    id: "rules-data-check",
    tab: "Rules & Data Check",
    title: "The 43 data checks",
    scenarios: ["owed-exposed"],
    steps: [
      s("Scroll to Data check.", "Groups: Money, Buybacks and kicks, Delivery and driveway, Costs and vendors, Titles, Dates, Lead source, Accounts, Keys; each check with a count."),
      s('Click "Delivered and still unpaid".', "The list includes TOWED002."),
      s("Find the checks left out.", "Named: those needing PAYROLL, BC_PAID, CHG_COLLECTED, ADJ_RULES or retail data."),
    ],
  },
  {
    id: "rules-fleet-lead",
    tab: "Rules & Data Check",
    title: "Fleet credit and where the Buy Center cars came from",
    scenarios: [],
    steps: [
      s("Find the fleet credit table.", 'Person, Fleet cars, Gross, GPU, Commission for BC fleet cars; clicking a count lists them, including "BC fleet cars that name nobody".'),
      s("Find Where the Buy Center cars came from.", 'Came from, Cars, Share, Sold, Bought for, Gross, GPU; or "No LEAD_SOURCE sheet loaded yet." with Import LEAD_SOURCE CSV.'),
      s("Find All FLEET BC values.", "Value, Count, Ruled as."),
    ],
  },

  // ───────────────────────────── Settings ─────────────────────────────
  {
    id: "settings-pull-timing",
    tab: "Settings",
    title: "Pull timing per app",
    scenarios: [],
    steps: [
      s("Open Settings.", "Connections: CRM, Fleet Command, Auction with Now, Pull every, Pause / Resume."),
      s("Set CRM to 3 and press Save.", 'Toast "Saved: CRM: every 5 minutes" (at least 5). Now: "Pulls every 5 minutes"; under the box "set here · use the server\'s (…)".'),
      s("Set CRM to 0 and Save.", 'Now: "Automatic pulls off (pulls on request and when the app pings)". Hovering CRM on the Connections strip: "updates when the CRM pings".'),
      s('Press "use the server\'s (…)".', "Back to the server's setting. The Change log lists each change with When, Setting, From, To, By."),
    ],
  },
  {
    id: "settings-pause",
    tab: "Settings",
    title: "Pause and resume from Settings",
    scenarios: [],
    steps: [
      s("Press Pause on the Auction row.", 'Toast "Saved: Auction paused"; Now: Paused, by you. The Auction page shows the paused banner.'),
      s("Press Resume.", "Back to Pulls every … minutes."),
    ],
  },
  {
    id: "settings-crm-auto-add",
    tab: "Settings",
    title: "Add new purchases from the CRM (from Settings)",
    scenarios: [],
    steps: [
      s("In Adding cars to the book, pick a From date and press Turn on.", 'Toast "Saved: New CRM purchases will be added"; On, "Cars purchased from <date>". The CRM page shows the same.'),
      s("Press Turn off.", '"CRM purchases are no longer added". Both changes are in the Change log.'),
    ],
  },
  {
    id: "settings-fc-costs-switch",
    tab: "Settings",
    title: "Fleet Command costs on / off",
    scenarios: ["fc-costs"],
    steps: [
      s("Pull Fleet Command, then read Recon and transport costs from Fleet Command.", 'On, "Now: <n> lines on <n> cars, $…; <n> paid, <n> approved and not paid yet" (the TEST lines included).'),
      s("Press Turn off, then Pull now on Fleet Command.", 'Toast "Fleet Command costs off (lines already written stay)". TFCCO001 still has its five Fleet Command lines.'),
      s("Press Turn on.", '"Fleet Command costs on".'),
    ],
  },
  {
    id: "settings-auction-d2d-switch",
    tab: "Settings",
    title: "D2D sales from the Auction on / off",
    scenarios: ["auction-d2d-sale"],
    steps: [
      s("Turn D2D sales from the Auction off, then Pull now on Auction.", "TESTAD2D000000001 does not appear in Dealer to Dealer."),
      s("Turn it on and Pull now again.", 'TAD2D001 appears in Dealer to Dealer marked Auction; Settings: "<n> deals from the Auction, <n> still need a sale fee", each 1 higher.'),
    ],
  },
  {
    id: "settings-payroll-access",
    tab: "Settings",
    title: "Payroll access per full admin",
    scenarios: [],
    steps: [
      s("Find Payroll access.", 'Person, Role, Payroll. Tech Support: "always on"; Dev Admin (Full admin): Turn on / Turn off.'),
      s("Turn Dev Admin's payroll Off.", 'Toast "Saved: Dev Admin: payroll off".'),
      SIGN_IN(ADMIN, "Dashboard"),
      s("Open Payroll.", '"Pay runs need payroll access on top of full admin. Ask Tech Support to switch it on for you." No Pay run.'),
      BACK_TO_SUPPORT,
      s("Turn Dev Admin's payroll On, sign in as Dev Admin and open Payroll.", "The Pay run is there. Sign back in as Tech Support."),
    ],
  },

  // ───────────────────────────── Cross-app ─────────────────────────────
  {
    id: "x-crm-purchase-to-book",
    tab: "Cross-app",
    title: "CRM purchase → book",
    scenarios: ["crm-purchase"],
    steps: [
      s("Open CRM, press Pull now.", "TESTCRMP000000001 under Bought in the CRM, not in the book."),
      s("Turn on Add new purchases from today and press Pull now.", "Added: TESTCRMP000000001, then on Vehicles."),
      s("Open it and scroll to Across the apps.", '"1. Bought — CRM": Car 2021 Toyota Camry SE, Purchase price (CRM) $18,500, Purchased (CRM) today, Buy center DDB Phoenix, AZ, Lead source website. 4. Money in the book: Purchase price (CRM).'),
      s("Clear the crm-purchase scenario on the Testing page.", "Both CRMP cars are gone from the book and the CRM; Add new purchases is back to how it was before the scenario."),
    ],
  },
  {
    id: "x-fc-costs-sheet-wins",
    tab: "Cross-app",
    title: "Fleet Command costs → book, and the sheet wins",
    scenarios: ["fc-costs"],
    steps: [
      s("Before pulling, open TFCCO001 and TFCCO002.", "TFCCO001: no cost lines. TFCCO002: one line, pdi $200 TEST sheet PDI."),
      s("Pull Fleet Command; open TFCCO001.", "Five cost lines from Fleet Command: PDI Detail $300 (paid, check TEST1001), PDI Mechanical $400, Retail PDI Mechanical $100, inbound $450, outbound $275 = $1,525. Gross $1,225. The Bodyshop job (in progress) is not there."),
      s("Open TFCCO002.", "The sheet's $200 PDI stays and Fleet Command's $250 Detail is NOT added (the sheet wins); inbound $350, outbound $225 and the two [KICKED] transport lines $300 + $200 are added."),
      s("Pull again.", "Nothing is added twice."),
    ],
  },
  {
    id: "x-fc-delivered-date",
    tab: "Cross-app",
    title: "Fleet Command delivered date → book (a commission gate)",
    scenarios: ["fc-costs"],
    steps: [
      s("Before pulling, open TFCCO001.", 'Delivered reads "missing" in red.'),
      s("Pull Fleet Command and open TFCCO001 again.", "Delivered = 3 days ago; History shows Delivered written by Fleet Command."),
      s('Open Rules & Data Check and find "Delivered dates written by Fleet Command".', "Its count has gone up by 2 (TFCCO001 and TFCCO002)."),
    ],
  },
  {
    id: "x-auction-own-sale",
    tab: "Cross-app",
    title: "Auction sale → book → Dealers",
    scenarios: ["auction-own-sale"],
    steps: [
      s("Pull Auction and open TESTAOWN000000001.", "Sale price $20,600, Sale date 2 days ago, Buy fee $350, Sold to TEST DEALER AUCTION."),
      s("Open Dealers and find TEST DEALER AUCTION.", "Owes on 2, Owed $39,600 (TAOWN001 $20,600 + TAOWN002 $19,000)."),
      s("Clear the auction-own-sale scenario.", "Both cars, the Auction vehicles, purchase orders, buyer and dealership are removed; TEST DEALER AUCTION is gone from Dealers."),
    ],
  },
  {
    id: "x-auction-d2d",
    tab: "Cross-app",
    title: "Auction D2D sale → D2D book, never the main book",
    scenarios: ["auction-d2d-sale"],
    steps: [
      s("With Settings → D2D sales from the Auction On, press Pull now on Auction.", "The pull finishes."),
      s("Open Dealer to Dealer, See the deals.", "TAD2D001 marked Auction: sale date yesterday, From TEST DEALER D2D SELLER, To TEST DEALER D2D BUYER, Buy fee $300, no sale fee, commission \"by the rule\"."),
      s("Read Deals with no sale fee in the data check.", "TAD2D001 is listed."),
      s("Open the deal, type Sale fee 250, Save changes.", '"Deal updated"; it leaves Deals with no sale fee. Pull Auction again: the typed fee is kept.'),
      s("Search Vehicles for TESTAD2D.", "Nothing: a D2D car is never our stock."),
    ],
  },
  {
    id: "x-pings",
    tab: "Cross-app",
    title: "An app pinging Stock Data starts a pull",
    scenarios: ["fc-waiting"],
    steps: [
      s('Note "Last told …" on the Fleet Command page.', 'A time and reason, or "Not told anything since this server started."'),
      s("In the local Fleet Command app, change something on TESTFCWT000000001 (e.g. its notes). Do not touch real cars.", 'Within about 30 seconds the page says "Last told <time>" and Last good pull updates by itself.'),
      s("Pause Fleet Command and change the test car again.", "The ping is recorded but nothing is pulled until you resume."),
    ],
  },
  {
    id: "x-connections-strip",
    tab: "Cross-app",
    title: "The Connections strip on every page",
    scenarios: [],
    steps: [
      s("Open any tab.", 'Connections at the top: CRM, Fleet Command, Auction each with a dot and "updated <n> min ago"; Automatic on the right.'),
      s("Hover a feed.", '"<app>: updates by itself (when the <app> pings, and every <n> min). Last update <time>."'),
      s("Pause one feed.", 'Its dot turns red, "paused"; the right side says Needs attention. Resume it.'),
      s("Click a feed name.", "Its feed page opens."),
    ],
  },
  {
    id: "x-clear-all",
    tab: "Cross-app",
    title: "Clear all test data",
    scenarios: [],
    steps: [
      s("Create every scenario on the Testing page, pull all three feeds, then press Clear all test data.", "A count per system and table of what was removed."),
      s("Search Vehicles for TEST; open Dealers, Dealer to Dealer, Titles, Payroll, Buy Center.", "No TEST car, TEST DEALER, TEST REP or test deal is left anywhere."),
      s("Pull CRM, Fleet Command and Auction.", "Nothing TEST comes back: the rows in the other apps are gone too."),
      s("Open Settings.", "Every switch a scenario changed (e.g. Add new purchases) is back to its earlier value."),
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
      s("Press Log out at the bottom of the sidebar.", 'The sign-in page (Email, Password, Sign in). A wrong password: "Login failed".'),
      s("Sign in as support@stockdata.local with its local password.", "Dashboard, with Settings and Testing in the sidebar."),
    ],
  },
  {
    id: "role-tech-support",
    tab: "Roles",
    title: "Tech Support sees everything, plus Settings and Testing",
    scenarios: [],
    steps: [
      s("Signed in as Tech Support, read the sidebar.", "Every tab, Settings and Testing."),
      s("Open Payroll.", "The Pay run is there (Tech Support always has payroll access)."),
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
      s("Read the sidebar.", "Dashboard to Rules & Data Check; no Settings and no Testing."),
      s("Type /settings in the address bar.", 'Refused: toast "Failed to load settings", nothing to change.'),
      s("Type the Testing page address in the address bar.", "Refused: the server answers 403; no scenario can be created or cleared, no result saved."),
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
      SIGN_IN(REP, "Vehicles"),
      s("Read the sidebar.", "Only Vehicles, Buyers & Sellers, Payroll."),
      s("Read Vehicles and search TREPS.", '"Look up any car", then "My cars": TREPS001, 002, 003, 004, 005 and 007 — not TREPS006. No Pack column, no Import STOCK_DATA CSV, no Add Vehicle, no Edit.'),
      s("Open TREPS001.", "No Pack amount, no Pack override, no money waterfall, no Across the apps; Commissions shows only CASEY ARAGON wholesale_buyer $150 (not TEST REP C's $100)."),
      s("In Look up any car, enter TREPS006.", "One row: Car, We are in it $8,000 (no pack), Buyer TEST REP D, Seller TEST REP C, Status Sold TEST DEALER REPS, Location PHOENIX, Channel Wholesale."),
      s("Look it up by full VIN TESTREPS000000006, then by its last six (000006, with only rep-cars created).", 'Same car. Nonsense: "No car with that VIN, stock number or last six."'),
      s("Note TREPS006's address as Tech Support beforehand (/vehicles/<id>) and type it in.", '"Vehicle not found.": a rep can\'t open another rep\'s car.'),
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
      SIGN_IN(REP, "Vehicles"),
      s("Open Buyers & Sellers.", 'Straight to Casey\'s own page (/reps/me): no board, no other rep; Open cars "at cost (no pack)" and "At cost leaves out pack."'),
      s("Type /reps/TEST%20REP%20C in the address bar.", "Still Casey's own figures, not TEST REP C's."),
      s("Open Payroll.", "Only CASEY ARAGON's row (his TEST lines included: $150 on each of TREPS001–003 as buyer, $100 on TREPS004–005 as seller); no Pay run."),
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
      s("Read the sidebar.", "Only Titles."),
      s("Read the Titles page.", "Sale prices and money at stake are shown (TTITL002 Owed $14,000); the driveway seller table has no Gross."),
      s("Open TTITL004's title, add a note, Save changes.", '"Title info saved".'),
      s("Type /vehicles and then /dashboard in the address bar.", 'Refused: "Failed to load vehicles", then "Failed to load dashboard".'),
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
      SIGN_IN(TRANSPORT, "Transport"),
      s("Read the sidebar.", "Only Transport."),
      s("Read the page (after a Fleet Command pull as Tech Support).", "All three legs, haulers, lanes and loads, including TEST TRANSPORT IN / OUT / KICK; nothing to edit a transport cost by hand."),
      s("Type /recon and then /vehicles in the address bar.", 'Refused: "Failed to load the recon report", then "Failed to load vehicles".'),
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
      s("Read the sidebar.", "Only Dealer to Dealer."),
      s("Use the page: tiles, grouping, the % picker, open TD2DU001.", "All work; Add Deal is there."),
      s("Type /dealers and then /payroll in the address bar.", 'Refused: "Failed to load dealers", then "Failed to load payroll summary".'),
      BACK_TO_SUPPORT,
    ],
  },
];
