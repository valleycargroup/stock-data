import { getSetting, setSetting, SETTINGS, type SettingName } from "./appSettings";

// Settings > Book Rules: every choice about HOW THE BOOK COUNTS, in one place, grouped by area (Michael 2026-12-09:
// "make it a setting wherever we can, and all the settings grouped and clear"). Each one is a choice made where
// Darren's code or notes didn't settle a question, or where he has been asked. Each is a setting in appSettings.ts,
// read at the moment it is used (cached 15 s), so changing one takes effect without a release; every change is kept
// in app_setting_change and the Activity change log. The starting choice is the setting's default; picking it again
// undoes a change. (Until 2026-12-09 the payroll ones had their own Settings > Payroll tab and the D2D ones were on Connections.)

export interface DecisionChoice {
  value: boolean | number;
  label: string;
}

export type DecisionGroup = "Who wins" | "Payroll" | "Dealer to Dealer" | "Cars and costs" | "Reps and people" | "Titles" | "Dealers";
export const DECISION_GROUPS: { group: DecisionGroup; about: string }[] = [
  { group: "Who wins", about: "When a person, an app and the spreadsheet give a car different values." },
  { group: "Payroll", about: "When people are paid, and what comes off their pay." },
  { group: "Dealer to Dealer", about: "How the D2D book counts a deal." },
  { group: "Cars and costs", about: "A car's channel and what counts in its cost." },
  { group: "Reps and people", about: "What a rep sees, and who a typed name is." },
  { group: "Titles", about: "What title staff see." },
  { group: "Dealers", about: "When two dealer names are one dealer." },
];

export interface Decision {
  name: SettingName;
  group: DecisionGroup;
  label: string;
  help: string;
  choices: DecisionChoice[];
  // "rule": the starting choice is what Darren's code or notes do; "asked": the question is with Darren
  darren?: "rule" | "asked";
}

export const DECISIONS: Decision[] = [
  // ------------------------------------------------------------------------------------------------ Who wins
  // Michael 2026-12-15: one order for the whole site ("sheet, human edit, app etc"), plus "last change wins"
  {
    name: "whoWins",
    group: "Who wins",
    label: "Who wins when they disagree",
    help: "For every field of a car that more than one of them can set: the sale (Auction), the purchase (CRM), the delivered date and recon / transport costs (Fleet Command), the paid dates, and the channel, location, origin, pack, FROM, CFAS and FLEET BC from the sheet. A higher one is never overwritten by a lower one; a lower one only fills a blank. Typing on a car always changes it. Whichever changed last: no ranking, the newest change stays (a feed or the sheet sending the same value again is not a change). Every value replaced is in the car's History.",
    choices: [
      { value: 1, label: "A person, then the app, then the spreadsheet" },
      { value: 2, label: "A person, then the spreadsheet, then the app" },
      { value: 3, label: "The app, then a person, then the spreadsheet" },
      { value: 4, label: "The spreadsheet, then a person, then the app" },
      { value: 5, label: "The app, then the spreadsheet, then a person" },
      { value: 6, label: "The spreadsheet, then the app, then a person" },
      { value: 7, label: "Whichever changed last" },
    ],
  },
  {
    name: "poWins",
    group: "Who wins",
    label: "The Auction's PO (sale price, sale date, buy fee, sold to)",
    help: "A price or fee that changes is re-PO'd in the Auction, not changed in Stock Data. PO first: for cars sold from the day this is turned on, the PO's numbers and dealer name replace a person's edit and the sheet on every pull; older cars keep following the order above (many of them were kicked and sold again, so their last PO is not the sale that stood). Only a value set as an override (with a reason, by someone with \"Override a value\") stays. As Who wins says: the order above decides, as for every other field.",
    choices: [
      { value: false, label: "As Who wins says" },
      { value: true, label: "PO first, for cars sold from the day it is turned on" },
    ],
  },
  // ------------------------------------------------------------------------------------------------- Payroll
  {
    name: "bcAutoCommission",
    group: "Payroll",
    label: "Buy Center commission lines from the CRM",
    help: "On: a Buy Center car the CRM adds to the book (bought from the day this is turned on) gets its commission lines from the people the CRM names on the purchase (buyer, booker, searcher, agent) and the override, at the amounts in Settings > Book setup > Buy Center commission; someone unticked on People (Paid Buy Center commission) gets none, and a booker's amount then goes to the buyer. They are counted in Payroll once the car is paid for, can be removed on Buy Center like a typed line, and a BUY_CENTER_COMM upload with lines for the car replaces them. Off: every line is typed in or uploaded, as now.",
    choices: [
      { value: false, label: "Off: typed in or uploaded" },
      { value: true, label: "On: made from the rate table" },
    ],
  },
  {
    name: "bcSamePerson",
    group: "Payroll",
    label: "One person in two roles on a Buy Center car",
    help: "When the CRM names the same person as, say, buyer and booker. Used by the rate table above.",
    choices: [
      { value: 1, label: "Paid for both roles (one line, added up)" },
      { value: 2, label: "Paid for the larger role only" },
    ],
  },
  {
    name: "wsAutoCommission",
    group: "Payroll",
    label: "Wholesale commission lines from the apps",
    help: "On: each car sold from the day this is turned on gets its wholesale seller and buyer commission lines without the spreadsheet: the seller is the buying dealership's rep in the Auction, the buyer is the car's Buyer in Fleet Command, at the amounts in Settings > Book setup > Wholesale commission (the seller $100 flat, none when the buyer sold it himself or the owner is the seller; the buyer 50% of the gross after the seller's commission). The buyer's line is worked out again on every pull until it is paid, as costs come in. A line typed in, and every car the spreadsheet's commission upload has a row for, is left alone. Off: the lines come from the spreadsheet, as now.",
    choices: [
      { value: false, label: "Off: from the spreadsheet" },
      { value: true, label: "On: from the Auction and Fleet Command" },
    ],
  },
  {
    name: "payWeekendRule",
    group: "Payroll",
    label: "A payday that falls on a Saturday or Sunday is paid",
    help: "Wholesale is paid on the 1st and 15th. When one of those is a weekend day, this decides the day the run is paid and stamped.",
    choices: [
      { value: 0, label: "The Monday after" },
      { value: 1, label: "The Friday before" },
    ],
  },
  {
    name: "payHolidaysMove",
    group: "Payroll",
    label: "A payday on a US bank holiday",
    help: "The Federal Reserve's bank holidays. When moved, it moves the same way as a weekend payday (above).",
    choices: [
      { value: false, label: "Stays on the holiday" },
      { value: true, label: "Moves off the holiday" },
    ],
  },
  {
    name: "payNegativeBuyerComm",
    group: "Payroll",
    label: "A car that lost money: the buyer's negative commission",
    help: "When a car loses money the buyer's commission comes out negative. Taken off pay, it lowers the buyer's pay on that run. Not taken, it shows as $0 on the run, is listed apart, and stays unpaid until this is changed back.",
    choices: [
      { value: true, label: "Taken off the buyer's pay" },
      { value: false, label: "Not taken off pay (listed apart)" },
    ],
    darren: "asked",
  },
  {
    name: "payRetailLane",
    group: "Payroll",
    label: "Cars with a RETAIL GROSS are paid on",
    help: "A car the STOCK_DATA sheet gives a RETAIL GROSS went on to retail. On the Retail run its buyer and seller commission waits until the car is funded (next setting).",
    choices: [
      { value: true, label: "The Retail run, once funded" },
      { value: false, label: "The Wholesale run, like any other car" },
    ],
    darren: "asked",
  },
  {
    name: "payRetailSalePaidFunded",
    group: "Payroll",
    label: "A retail car counts as funded",
    help: "A funded date can be typed on the car (Edit, \"Funded date\"). With none typed, the SALE PAID DATE can stand in for it, as the spreadsheet does.",
    choices: [
      { value: true, label: "On its funded date, or its sale paid date if none is typed" },
      { value: false, label: "Only on a funded date typed on the car" },
    ],
    darren: "asked",
  },
  {
    name: "showCommissionHow",
    group: "Payroll",
    label: "How each commission was worked out, on a car's page",
    help: "The Commissions card on a car's page can show, beside each line (column \"How it was worked out\"), where it came from and the sum behind it: e.g. \"50% of (gross $1,200.00 - seller $100.00)\", \"Buyer + Booker on a BC regular car\", \"Typed in by ...\" or \"From the commission spreadsheet\".",
    choices: [
      { value: true, label: "Show it" },
      { value: false, label: "Hide it" },
    ],
  },
  {
    name: "showFcWaiting",
    group: "Cars and costs",
    label: "Cars in Fleet Command waiting for purchase details, on the Vehicles page",
    help: "The card above the Vehicles list that counts the cars Fleet Command has and the book does not yet (bought at auction or traded in), with Show and Add. Hidden, the cars are still counted on the Fleet Command page under Not in the book.",
    choices: [
      { value: true, label: "Show the card" },
      { value: false, label: "Hide the card" },
    ],
  },
  {
    name: "payBcSellerWaits",
    group: "Payroll",
    label: "The seller's commission on a Buy Center car can be paid",
    help: "A Buy Center car pays its commission once we have paid for the car. The seller (the rep who sold it to the dealer) can either be paid on that too, or wait, as on a wholesale car, until the car is delivered and the dealer has paid us. Either way the line stays on the Buy Center pay run.",
    choices: [
      { value: false, label: "Once we have paid for the car (as the Buy Center lines)" },
      { value: true, label: "Once the car is delivered and the dealer has paid us" },
    ],
  },
  {
    name: "datelessDeliveryPays",
    group: "Payroll",
    label: "A car marked delivered with no date (the DELIVERED sheet)",
    help: "Wholesale commission waits until the car is delivered and the dealer has paid. A car the DELIVERED upload marks delivered without a date shows \"key the delivered date\" while it waits.",
    choices: [
      { value: false, label: "Waits until a delivered date is typed" },
      { value: true, label: "Can be paid once the dealer has paid" },
    ],
    darren: "rule",
  },
  {
    name: "crmSellerPaidSetsPaid",
    group: "Payroll",
    label: "When a buyer records in the CRM that they paid the seller (company card, check, wire…)",
    help: "Only while the CRM lets buyers record it (a CRM support setting, off at first). The day is sent with the purchase. Either way, a date set here by hand on Seller Payments or Edit is never changed by the CRM. The Buy Center pay rule waits for the date we paid for the car.",
    choices: [
      { value: false, label: "Shown on Seller Payments for accounts payable to confirm" },
      { value: true, label: "Sets the date we paid for the car" },
    ],
  },
  {
    name: "crmPurchasedMeansPaid",
    group: "Payroll",
    label: "A car set to Purchased in the CRM",
    help: "Buyers only set a car to Purchased once the seller and the lien holder have been paid, so the purchase day can be the date we paid for the car, the same day, without waiting for QuickBooks. A date set by hand (Seller Payments, Edit), by QuickBooks or by the sheet is never changed. When a buyer also recorded paying the seller on the spot and the setting above sets the date, that day is used. The Buy Center pay rule waits for the date we paid for the car.",
    choices: [
      { value: true, label: "Counts as paid for on the day it was set to Purchased" },
      { value: false, label: "Waits for QuickBooks, the sheet or a person" },
    ],
  },
  // ---------------------------------------------------------------------------------------- Dealer to Dealer
  {
    name: "d2dAuctionCostsAgainstGross",
    group: "Dealer to Dealer",
    label: "The four AUCTION_ sheets (IN_TRANS, OUT_TRANS, KICK_TRANS, PDI)",
    help:
      "Read as the D2D deals' own transport and PDI bills, matched to a deal by VIN or stock #. Counted: an inbound or outbound line stands in for the deal's IN TRANS or OUT TRANS only where the AUCTION sheet left it blank (the same bill is never counted twice), and PDI and kicked-transport lines come off the deal's gross. Not counted: the lines are only listed on the deal.",
    choices: [
      { value: true, label: "Counted in the deal's figures" },
      { value: false, label: "Only listed on the deal" },
    ],
    darren: "asked",
  },
  {
    name: "d2dFillBlanks",
    group: "Dealer to Dealer",
    label: "A D2D deal with its transport margin or one commission left blank",
    help:
      "Worked out: a blank TRANS PROFIT is CHARGED TRANS less IN TRANS less OUT TRANS (the sheet's own formula), and a blank commission on one side is 10% of that side's fee when it has a rep. A typed value is never replaced, and every worked-out value is marked \"worked out\" on the deal. As $0: as in the spreadsheet.",
    choices: [
      { value: true, label: "Worked out" },
      { value: false, label: "Counted as $0" },
    ],
  },
  {
    name: "d2dUnwindBothHalves",
    group: "Dealer to Dealer",
    label: "A D2D deal that was unwound",
    help: "An unwind is a second row ending in BB with the dealers swapped. The BB row is always left out of the D2D figures. Both rows stay in the book either way.",
    choices: [
      { value: false, label: "The original deal still counts" },
      { value: true, label: "The original deal is left out too" },
    ],
    darren: "rule",
  },
  // ------------------------------------------------------------------------------------------ Cars and costs
  {
    name: "crmAutoChannel",
    group: "Cars and costs",
    label: "The channel of a car the CRM adds",
    help: "Worked out: the buyer's answer to \"Driveway purchase?\" when they bought it in the CRM decides (Yes = BC driveway); with no answer, BC driveway when the DRIVEWAY register has its VIN. Otherwise as \"What BC fleet means\" says. Whether a person is asked to check it is the next setting.",
    choices: [
      { value: true, label: "Worked out" },
      { value: false, label: "Always the channel the apps add cars on (Book setup)" },
    ],
  },
  {
    name: "drivewaySource",
    group: "Cars and costs",
    label: "Where a CRM car's driveway answer comes from",
    help: "Used while the channel above is Worked out. The CRM: the buyer's answer to \"Driveway purchase?\". The Auction: BC driveway when the Auction lists the car at Driveway Vehicles (known once it has a sale there). Either: the buyer's answer, and the Auction's location when the buyer didn't answer. With no answer from either, the DRIVEWAY register decides. Not the CRM alone: a car added before the Auction knows is checked again on every pull until its buyer is paid or a person sets its channel; each change is in the car's history.",
    choices: [
      { value: 1, label: "The CRM buyer's answer" },
      { value: 2, label: "The Auction's Driveway Vehicles location" },
      { value: 3, label: "Either: the CRM buyer's answer, then the Auction's location" },
    ],
  },
  {
    name: "drivewayFcInbound",
    group: "Cars and costs",
    label: "A car Fleet Command transported in",
    help: "Used while the channel above is Worked out. An inbound transport in Fleet Command means the car was brought to our lot. Not driveway: such a car is never BC driveway, whatever the CRM, the Auction or the register say, and a car already added is moved off driveway until its buyer is paid or a person sets its channel. No effect: the transport changes nothing.",
    choices: [
      { value: false, label: "No effect on the channel" },
      { value: true, label: "Not a driveway car" },
    ],
  },
  {
    name: "crmChannelCheck",
    group: "Cars and costs",
    label: "Check the channel of each car the CRM adds",
    help: "The car always counts on the channel the settings above give it, from the moment it is added; checking it never holds up pay or reports. Listed: each new car goes on the \"check channel\" list on the CRM page until a person confirms or changes it. Not listed: no list; a car with the wrong channel is changed on its Edit page.",
    choices: [
      { value: false, label: "Not listed: use the channel the settings give it" },
      { value: true, label: "Listed on the CRM page for a person to confirm" },
    ],
  },
  {
    name: "fleetMeaning",
    group: "Cars and costs",
    label: "What \"BC fleet\" means",
    help:
      "The channel decides the pack and which bonus ladder a car counts toward. Fleet accounts: BC fleet is a car bought from one of the fleet accounts in Book setup (United Rentals, EZ K Liquidators, Herc Rentals, Golf Cart Farm), and a car the CRM adds comes in as the apps' channel (BC regular). Standard inventory: BC fleet is our standard car inventory, so a car the CRM adds (not on the DRIVEWAY register) comes in as BC fleet. Cars already in the book keep their channel either way.",
    choices: [
      { value: 1, label: "Cars bought from a fleet account" },
      { value: 2, label: "Our standard car inventory" },
    ],
    darren: "asked",
  },
  {
    name: "auctionFeeInCost",
    group: "Cars and costs",
    label: "The auction fee paid when we bought a car",
    help: "Typed on the car (Edit, \"Auction fee paid\") by someone with \"Edit the auction fee paid\". The STOCK_DATA sheet has no column for it; the check against the sheet's TOTAL COST leaves it out.",
    choices: [
      { value: true, label: "Counted in the car's total cost" },
      { value: false, label: "Left out of cost" },
    ],
  },
  {
    name: "retailPdiNoPaidDateUnpaid",
    group: "Cars and costs",
    label: "RETAIL PDI lines with no paid date",
    help: "The RETAIL PDI sheet has no paid-date column, so most of its lines have none.",
    choices: [
      { value: false, label: "Shown as \"paid date not on the sheet\", not counted as unpaid" },
      { value: true, label: "Counted as unpaid" },
    ],
  },
  // ----------------------------------------------------------------------------------------- Reps and people
  {
    name: "openCarDefinition",
    group: "Reps and people",
    label: "Which cars count as open",
    help: "Used by the open-car count in Rules & Data check and by each rep's open cars. A car delivered with no date counts as delivered here.",
    choices: [
      { value: 1, label: "Not sold and delivered, and the dealer hasn't paid" },
      { value: 2, label: "Not sold and delivered" },
      { value: 3, label: "The dealer hasn't paid" },
    ],
    darren: "rule",
  },
  {
    name: "repAtCostWithPack",
    group: "Reps and people",
    label: "A rep's own \"at cost\"",
    help: "Pack is a company charge and never appears on a rep's numbers. Admins always see cost with pack.",
    choices: [
      { value: false, label: "Without pack" },
      { value: true, label: "With pack" },
    ],
    darren: "rule",
  },
  {
    name: "peopleDirectoryCounts",
    group: "Reps and people",
    label: "Who a typed name is, in every total",
    help: "By person: every spelling linked to a person on People (\"JOHN SMITH\", \"JOHN SMITH (392671)\", \"JON SMITH\") counts as that one person on Payroll, Buyers & Sellers, Buy Center and a rep's own cars, and a renamed person keeps their history. By spelling: each spelling counts on its own (with the few fixed spellings folded). Totals are the same either way; only the rows change.",
    choices: [
      { value: true, label: "By person (People)" },
      { value: false, label: "By spelling" },
    ],
  },
  // ------------------------------------------------------------------------------------------------- Titles
  {
    name: "titleRoleSeesMoney",
    group: "Titles",
    label: "Title staff (Titles without \"See money\") on Titles",
    help: "Hidden: the cars, stages and dates without sale prices, amounts owed or money at stake. Gross per driveway seller stays admin only either way.",
    choices: [
      { value: false, label: "Don't see money" },
      { value: true, label: "See money" },
    ],
  },
  // ------------------------------------------------------------------------------------------------ Dealers
  {
    name: "dealerNameAutoMerge",
    group: "Dealers",
    label: "Dealer names that differ only by spaces, punctuation or capitals",
    help: "\"ABC MOTORS, LLC\" and \"abc motors llc\". Names that differ in any other way (a city, a group name) stay apart until a person links them. A spelling can be kept apart on Dealers > Match dealer names. Stored names are never changed.",
    choices: [
      { value: true, label: "One dealer" },
      { value: false, label: "Separate dealers" },
    ],
  },
];

export async function decisionsNow() {
  return Promise.all(DECISIONS.map(async (d) => ({ ...d, key: SETTINGS[d.name].key, value: await getSetting(d.name), starting: SETTINGS[d.name].default })));
}

export function findDecision(name: string) {
  return DECISIONS.find((d) => d.name === name) ?? null;
}

export async function setDecision(name: string, value: boolean | number, by: string | null) {
  const d = findDecision(name);
  if (!d) throw new Error("Unknown decision");
  if (!d.choices.some((c) => c.value === value)) throw new Error("Not one of the choices");
  await setSetting(d.name, value, by);
}
