// What the labels across Stock Data mean, in plain words (the hover explanations). Keyed by the label as it
// appears on screen, lower case. Rules are Darren's unless a line says otherwise. Shown to Tech Support always,
// and to everyone when Settings > "Explanations on labels for everyone" is on.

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
  "book value is": "Where the book's value came from: the sheet, typed in by hand, or this feed. A hand or sheet value is never overwritten.",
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
};

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export function explain(label: string): string | null {
  const k = norm(label);
  if (G[k]) return G[k];
  // "Purchase price (CRM)", "Sale price (Auction)": explain the part before the brackets
  const base = k.replace(/\s*\(.*\)\s*$/, "");
  if (base !== k && G[base]) return G[base];
  return null;
}
