// What the labels across Stock Data mean, in plain words (the hover explanations). Keyed by the label as it
// appears on screen, lower case. Rules are Darren's unless a line says otherwise. Shown to Tech Support always,
// and to everyone when Settings > "Explanations on labels for everyone" is on.

import { activeChannels, activeMarkets, bookConfigNow, marketWord, packRuleLong, packRuleShort, type BookChannel, type ClientBookConfig } from "@/lib/bookConfig";

const G: Record<string, string> = {
  // money on a car
  gpu: "Gross profit per unit: gross ÷ number of cars sold. The average profit on each car, after the pack.",
  "gpu with pack": "GPU with the pack added back: the average profit on each car before the company's pack charge.",
  gross: "Sale price − total cost − buy fee. Total cost is purchase + pack + recon + transport.",
  "gross with pack": "Gross with the pack added back: profit before the company's pack charge.",
  "gross on the car": "This car's sale price − total cost − buy fee.",
  "gross on buys": "Gross on the cars this person bought.",
  "gross on sales": "Gross on the cars this person sold.",
  "gpu on buys": "Average gross per car on the cars this person bought (after pack).",
  "gpu on sales": "Average gross per car on the cars this person sold (after pack).",
  "gpu by month": "Average gross per car for the cars sold in each month.",
  net: "Gross − the commissions paid on the car (seller flat and buyer's share).",
  pack: "A fixed company charge added to each car's cost: $250 on a Phoenix wholesale car, $350 on every other car, $0 on a D2D deal. Never shown to reps.",
  "pack amount": "The pack on this car: $250 Phoenix wholesale, $350 everywhere else, $0 on D2D.",
  "pack override": "Ticked when this car's pack is meant to differ from the rule, so it isn't flagged.",
  "total cost": "Purchase price + pack + recon + inbound, outbound and kicked transport.",
  cost: "What we are in the car: purchase + pack + recon + transport.",
  "at cost": "What we are in the car: purchase + recon + transport (without pack for reps).",
  "buy fee": "The fee the buying dealer pays us on top of the car price on our Auction. It's income, and it's taken off gross because the sale price already includes it.",
  "buy fees": "Fees buying dealers pay us on our Auction sales.",
  "sale price": "What the dealer pays: the Auction's final price + buy fee + transport when we move the car.",
  "purchase price": "What we paid for the car. From the CRM for buy center cars, or entered for auction and trade cars.",
  revenue: "The sale prices added up.",
  units: "Number of cars.",
  // channels and markets
  channel: "What kind of purchase the car was: Wholesale (bought at auction), BC regular / BC fleet / BC driveway (bought by the buy center), or Trade.",
  wholesale: "A car bought at an auction (Manheim, ACV and so on) and sold on to a dealer.",
  bc: "Buy Center: our own buying team, which buys cars straight from sellers (private sellers, fleet accounts, driveway pickups), mostly through the CRM.",
  trade: "A car we took in on a trade.",
  "bc regular": "A buy center car bought from a private seller.",
  "bc fleet": "A buy center car bought from one of the four fleet accounts: United Rentals, EZ K Liquidators, Herc Rentals, Golf Cart Farm.",
  "bc driveway": "A buy center car sold straight from the seller's driveway to the dealer, without coming to our lot.",
  market: "Phoenix or Dallas: where the car is.",
  location: "Phoenix or Dallas: where the car is.",
  "channel mix": "How the year's sales split across the channels.",
  // Settings > Book setup
  "counts as": "How every page treats a channel: Wholesale, Buy Center (Buy Center payroll gate and board), Trade (no buyer commission) or D2D.",
  "buy center column": "Which column of the Buy Center board a Buy Center channel fills: Regular, Fleet or Driveway. Fleet cars are left out of the bonus ladder.",
  "other spellings": "Other ways the same thing is written in the data (in capitals). They are read as the one market or account.",
  "rules check matches": "Looser matches used only by Rules & Data Check to name a fleet car's account: letters only, * at the end means \"starts with\".",
  // owed and exposure
  owed: "Sold, and the dealer hasn't paid us yet.",
  "owed to us": "Cars sold where the dealer hasn't paid yet, and the amount.",
  "owed over 30 days": "Owed for more than 30 days since the sale, counted to the newest date in the book.",
  "over 30 days": "More than 30 days, counted to the newest date in the book.",
  "fully exposed": "Owed, the car has been delivered and the title has been sent: the dealer has the car and the title but hasn't paid.",
  exposed: "Owed, delivered, and the title sent to the dealer.",
  "car and title gone": "Delivered and the title sent to the dealer, still not paid.",
  "money on the street": "Money tied up outside the bank: cars we still own, and cars sold but not paid for.",
  "unsold — we own it": "Cars bought and not sold yet, and what we are in them.",
  unsold: "Bought, not sold yet.",
  "days waiting": "For a car still owed: days since it was sold. For a car not sold yet: days since we bought it. Blank when the car is sold and paid. Counted to the newest date in the book.",
  days: "For a car still owed: days since it was sold. For a car not sold yet: days since we bought it. Blank when the car is sold and paid.",
  oldest: "The longest any car here has been waiting, in days.",
  "dealer paid": "The day the dealer paid us for the car. A payroll gate for wholesale commission.",
  "date dealer paid us": "The day the dealer paid us for the car.",
  delivered: "The day the car was delivered to the buying dealer. A payroll gate for wholesale commission.",
  pipeline: "Unsold cars by market and age (days since purchase).",
  "send a statement": "Darren's three billing rules: bill only delivered cars whose title was sent, all delivered cars, or everything sold.",
  // payroll
  earned: "Commission earned on the cars, paid or not.",
  paid: "Commission already paid (the line has a paid date).",
  due: "Unpaid commission whose gate is met: it can be paid now.",
  waiting: "Earned but not payable yet: its gate isn't met.",
  "waiting on the gate": "Earned, but the car hasn't passed its gate yet (wholesale: delivered and dealer paid; Buy Center: we paid for the car).",
  "on the next run": "Due now: will be paid on the next pay run.",
  "paid to date": "Commission already paid.",
  "seller flat paid": "The $100 the seller gets when two different people bought and sold the car (none if the buyer sold it himself, or Darren was the seller).",
  "charged back": "Commission taken back from a person, e.g. on a buyback.",
  lane: "Which pay run a line belongs to: Wholesale (1st and 15th) or Buy Center (biweekly, paid Friday).",
  "payroll access": "Payroll is its own permission on top of full admin (Darren's rule). Tech Support always has it.",
  "bonus ladder (reference only)": "Buy Center bonus: 15 cars = $500, 21 cars = $1,500 (fleet excluded). Reference only.",
  // reps and buy center
  "open cars": "Cars this person bought that aren't sold, or sold and not finished (not delivered or not paid).",
  "not on the board": "People left off the board, with why: the house buyer or seller, trade, or no commission.",
  "his cars": "This rep's cars by stage: in inventory, inbound, on the ground, sold, recon open or ready.",
  "fleet cars": "Buy center cars bought from the four fleet accounts.",
  "lead source": "Where the seller came from (website, Facebook, referral …), from Darren's LEAD_SOURCE file or the CRM.",
  // recon and transport
  recon: "Reconditioning: work done on a car before it's sold (PDI, detail, mechanical …).",
  "cars touched": "Cars with at least one recon line, and the average spent per car.",
  "vendor paid": "The day the vendor's payment run went out.",
  "vendor run": "One payment run to vendors: the lines paid together on one day.",
  inbound: "Transport bringing the car to us.",
  outbound: "Transport taking the car to the buying dealer.",
  kicked: "The dealer sent the car back. Kicked transport is the cost of bringing it back.",
  loads: "Transport lines; one line is one load, as in Darren's file.",
  hauler: "The transport company.",
  // feeds
  "last good pull": "The last time Stock Data read this app successfully.",
  "not in the book": "The app has the car, but Stock Data's book doesn't.",
  "book value is": "Where the book's value came from: the sheet, typed in by hand, or this feed. A value typed in by hand is never overwritten; a sheet value is replaced by the app that owns it (Settings > Connections).",
  "the book says": "What Stock Data's book has for this car.",
  "came back": "Cars Fleet Command shows as kicked or bought back.",
  // D2D
  "dealer to dealer": "Another dealer's car sold through us; we earn fees, it's not our stock.",
  "sale fee": "The fee the selling dealer pays us on a D2D deal.",
  goodwill: "Money given back to a dealer to settle a deal; it comes off D2D gross.",
  "value moved": "The vehicle prices of the D2D deals added up.",
  "not collected": "D2D deals with no sale-paid date yet.",
  "loss ratio": "Share of a dealer's D2D deals that lost money.",
  "losing deals": "D2D deals where gross came out below zero.",
  // the dealer table (copied from the Auction)
  "on the auction": "This dealer is a dealership on our Auction. Its name, city, phone and billing contact are copied from the Auction and kept up to date with every Auction pull; Stock Data never changes them.",
  "local dealer": "A dealer name from the sheet that is not on the Auction, kept as a dealer of our own so its cars stay together.",
  "also known as": "The SOLD TO names on the sheet that mean this dealer. Each was linked to the dealer by the Auction itself or by a person on Match dealer names.",
  "match dealer names": "SOLD TO names on the sheet that are not linked to a dealer yet. Link each to the Auction dealer it means, keep it as a local dealer, or skip it. Nothing is linked by a suggestion alone.",
  "unmatched names": "SOLD TO names on cars that no dealer has yet. Their cars still show on the Dealers tab under the name, as before.",
  suggestions: "The Auction dealers whose names are closest to the sheet name. A dealer the Auction itself sold some of these cars to comes first.",
  "billing contact": "The dealership's payment department contact on the Auction.",
  "billing email": "The payment department's email on the Auction. Email text for a statement is addressed to it. When there is none the To: line stays blank (never the general email); the No billing email report lists those dealers.",
  "general email": "The dealership's own email on the Auction. Shown for information only; statements are never sent to it.",
  "auction purchases": "Completed purchases on the Auction with this dealership as the buyer: purchase orders marked completed, counting only each car's current purchase order (a corrected or re-sold car counts once). \"of N\" is every purchase order, any status.",
  "last purchase": "The date of this dealership's newest completed purchase on the Auction.",
  "sold on the auction": "Cars this dealership listed and sold through our Auction (dealer to dealer).",
  "in the book": "Cars in Stock Data's book linked to this dealer (by the Auction's own sale or by their SOLD TO name), how many are sold and what is still owed.",
  "shared name": "Two or more Auction dealers have exactly this name. A shared name that is not linked yet is never linked by itself: pick the right dealer.",
  "needs a check": "This name was linked to a dealer, and since then a second Auction dealer got the same name. The link and its cars were kept; check the cars are under the right dealer, and clean up the duplicate on the Auction.",
  "possible duplicate dealers": "Auction dealers whose names are the same or very close (the store's own city and anything in brackets left out; never two different cities). Clean them up on the Auction; Stock Data only reads them.",
  "no billing email": "Dealers with no payment department email on the Auction. Their statements leave the To: line blank.",
  archived: "Unlinked by a person (with the reason shown). Nothing is deleted: Restore links the same name again, and its cars come back.",
  // titles and CFAS
  "title status": "In Transit, In House or Clear (Darren's three).",
  "paid for, no title": "We paid for the car but don't hold its title yet.",
  "title sent": "The day the title was sent to the buying dealer (Darren's DATE TITLE SENT). With the car delivered and the dealer not paid, the car is fully exposed.",
  "title shipped": "The day the title was shipped to us (in the post).",
  "cfas funded": "Money CFAS (the flooring company) lent against this car.",
  "cfas paid off": "When this car's CFAS loan was paid back.",
  "cfas interest": "13% a year, charged daily on the money in the CFAS facility.",
  "cash on hand": "Bank balances, leaving out today's deposit lines (they land in tomorrow's balance).",
  "landing today": "Deposits in today's file that aren't in a balance yet.",
  overdrawn: "Accounts whose latest balance is below zero.",
  // rules
  "hit rate": "How many cars the rule holds for, out of those it can be checked on.",
  matched: "Cars where the app's figure equals the sheet's within $1.",
  // Settings > Access
  permission: "One thing a person may see or do in Stock Data, like Open Recon or Edit titles. Every tab and button checks one.",
  permissions: "What a group or a person may see or do. A person has their group's permissions, plus any given to them, less any taken away.",
  group: "A set of permissions people share (Full admin, Wholesale rep …). Each person is in one group.",
  "access group": "A set of permissions people share (Full admin, Wholesale rep …). Each person is in one group.",
  "extra permission": "A permission given to one person on top of their group's, with the reason it was given.",
  "taken away": "A permission one person does not get although their group has it, with the reason.",
  limit: "Narrows what a person sees instead of letting them do more: Only their own cars, Only their own payroll row. Tech Support never has a limit.",
  "only their own cars": "Vehicles and Buyers & Sellers show only the cars this person bought or sold, and their own rep page. They never see pack or other reps.",
  "only their own payroll row": "The Payroll tab shows only this person's own earned, paid and due.",
  "open and close pay runs": "Build a pay run, add bonuses and chargebacks, close it and see runs already paid. On top of seeing payroll totals (Darren: payroll is its own permission).",
  "manage access": "The Access tab in Settings. Whoever has it can change anyone's permissions, their own included, so give it with care.",
  "where it comes from": "Group: the person's group has it. Given: an extra permission for this person. Tech Support: Tech Support always has every permission.",
};

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

// The labels that come from Settings > Book setup (channels, markets, pack, fleet accounts) are worded from it,
// so a renamed or added channel still explains itself. With the setup as shipped the words are the ones above.
const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const orList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);
const titleWords = (s: string) => s.split(" ").map((w) => (w.length <= 2 ? w : w[0] + w.slice(1).toLowerCase())).join(" ");
const KIND_SUFFIX: Record<string, string> = { wholesale: " (bought at auction)", buy_center: " (bought by the buy center)", trade: "", d2d: " (dealer to dealer)" };

function channelSentence(c: ClientBookConfig): string {
  const groups: { kind: string; names: string[] }[] = [];
  for (const x of activeChannels(c)) {
    const g = groups.find((y) => y.kind === x.counts_as);
    if (g) g.names.push(x.name);
    else groups.push({ kind: x.counts_as, names: [x.name] });
  }
  const parts = groups.map((g) => `${g.names.join(" / ")}${KIND_SUFFIX[g.kind] ?? ""}`);
  const list = parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")}, or ${parts[parts.length - 1]}`;
  return `What kind of purchase the car was: ${list}.`;
}
function channelExplain(c: ClientBookConfig, x: BookChannel): string {
  if (x.counts_as === "wholesale") return G.wholesale;
  if (x.counts_as === "trade") return G.trade;
  if (x.counts_as === "d2d") return "A dealer to dealer deal: another dealer's car sold through us. Kept in the D2D book; no pack.";
  if (x.bc_kind === "fleet") {
    const n = c.fleetAccounts.length;
    return `A buy center car bought from one of the ${WORDS[n] ?? n} fleet account${n === 1 ? "" : "s"}: ${c.fleetAccounts.map((f) => titleWords(f.name)).join(", ")}.`;
  }
  if (x.bc_kind === "driveway") return G["bc driveway"];
  return G["bc regular"];
}
function fromBookSetup(k: string): string | null {
  const c = bookConfigNow();
  if (k === "pack") return `A fixed company charge added to each car's cost: ${packRuleLong(c)}. Never shown to reps.`;
  if (k === "pack amount") return `The pack on this car: ${packRuleShort(c)}.`;
  if (k === "channel") return channelSentence(c);
  if (k === "market" || k === "location") return `${orList(activeMarkets(c).map(marketWord))}: where the car is.`;
  const x = activeChannels(c).find((y) => y.name.toLowerCase() === k);
  return x ? channelExplain(c, x) : null;
}

export function explain(label: string): string | null {
  const k = norm(label);
  const configured = fromBookSetup(k);
  if (configured) return configured;
  if (G[k]) return G[k];
  // "Purchase price (CRM)", "Sale price (Auction)": explain the part before the brackets
  const base = k.replace(/\s*\(.*\)\s*$/, "");
  if (base !== k && G[base]) return G[base];
  return null;
}
