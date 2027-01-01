// "About this test" for every case in testPlan.ts, shown at the top of the case on the Testing page: what is
// being tested, what it should do, and why we test it, in plain words for a non-technical tester.
// Every case in TEST_PLAN needs an entry here; add one with each new case.

export interface CaseAbout {
  feature: string; // what is being tested and where, as it appears on screen
  does: string; // what it is supposed to do
  why: string; // why we test it: what it's used for, what goes wrong if it breaks
}

export const CASE_ABOUT: Record<string, CaseAbout> = {
  "dashboard-year-tiles": {
    feature: "The year buttons and the six headline tiles at the top of the Dashboard.",
    does: "The year buttons pick which year the whole Dashboard shows. The six tiles give that year's totals: \"Sales\" (cars sold), \"Revenue\" (money taken for them), \"Gross\" (profit after the car's costs), \"Gross with pack\" (the same profit with the pack, the company's fixed $250 or $350 charge per car, added back), and \"GPU\" and \"GPU with pack\" (gross per unit: the profit per car sold).",
    why: "These are the first numbers the owners look at to judge how the year is going. If a tile adds up wrong or a year button shows the wrong year, decisions get made on the wrong profit.",
  },
  "dashboard-test-sales-move-tiles": {
    feature: "The headline tiles on the Dashboard, checked against a few known test sales.",
    does: "When new sold cars land in the book, the \"Sales\", \"Revenue\", \"Gross\" and \"Gross with pack\" tiles should go up by exactly those cars' count, sale prices, profit and pack. \"See the cars\" on the Sales tile lists the cars behind the number.",
    why: "This proves the tiles count every sale once, with the right money. If a sale were missed or counted twice, the year's totals the owners rely on would be wrong.",
  },
  "dashboard-tile-cars": {
    feature: "The \"See the cars\" list behind the tiles on the Dashboard.",
    does: "Clicking \"See the cars\" on a tile opens a list of exactly the cars that make up that number, with their VIN, stock number, market, channel, dates, buyer, cost, sale price, gross and days waiting. Clicking a VIN opens that car's own page.",
    why: "When a number looks odd, people need to see which cars are behind it and check them. If the list didn't match the tile, nobody could trust or explain the figure.",
  },
  "dashboard-channel-mix-gpu-month": {
    feature: "The \"Channel mix\" bar and the \"GPU by month\" chart on the Dashboard.",
    does: "The \"Channel mix\" bar splits the year's sales by how the car was sold (Wholesale, the Buy Center's regular, fleet and driveway cars, and Trade), with each part's number of cars and share. \"GPU by month\" shows the profit per car sold (GPU, gross per unit) for each month, and how many cars sold. A year with no sales says so instead of showing a broken chart.",
    why: "The owners use these to see where the business comes from and whether profit per car is rising or falling. Wrong shares or monthly figures would point them at the wrong part of the business.",
  },
  "dashboard-street-owed": {
    feature: "The \"Owed to us\", \"Owed over 30 days\" and \"Fully exposed\" tiles in \"Money on the street\" on the Dashboard.",
    does: "\"Owed to us\" lists cars we sold that the dealer hasn't paid for yet. \"Owed over 30 days\" is the part of those that has been waiting more than 30 days. \"Fully exposed\" is the riskiest group: the dealer has the car and its title but still hasn't paid.",
    why: "This is the money dealers owe the company, and the list used to chase it. If a car were missing or a paid car still listed, unpaid money could be forgotten or a dealer chased for nothing.",
  },
  "dashboard-street-unsold": {
    feature: "The \"Unsold — we own it\" tile in \"Money on the street\" on the Dashboard.",
    does: "It counts the cars we have bought and not yet sold, and what they cost us (purchase price plus pack). Its list shows each car and how many days since it was bought. Once a car's sale comes in from the Auction, it leaves this tile.",
    why: "This is how much of the company's money is tied up in stock. If a sold car stayed here, or an unsold one were missing, the owners would misjudge cash and could lose track of a car.",
  },
  "dashboard-channel-market-months": {
    feature: "The \"By channel\", \"By market\" and \"Month by month\" cards on the Dashboard.",
    does: "They break the year's sales down by channel (how the car was sold), by market (city, such as PHOENIX or DALLAS) and by month, each with number of cars, revenue, gross and GPU (profit per car). Clicking a channel or a month opens the cars behind it, and a month's box splits that month by channel and market.",
    why: "Owners use these to compare cities, channels and months. If the breakdowns didn't add up to the year's total, cars would be missing or counted twice and comparisons would mislead.",
  },
  "dashboard-pipeline": {
    feature: "The \"Pipeline\" card on the Dashboard.",
    does: "For each market it shows how many unsold cars we have and how old they are: \"0–30 days\", \"31–60 days\" and \"Over 60 days\" since the purchase date, plus what they cost. Old cars show in red, and each number opens its list of cars.",
    why: "Cars that sit too long cost money and lose value, so this is how aging stock gets spotted and moved. If a car landed in the wrong age group or market, it could sit unnoticed.",
  },
  "dashboard-buy-fees": {
    feature: "The \"Buy fees\" card on the Dashboard.",
    does: "The buy fee is what the buying dealer pays us on top of the car's price. The card shows the year's buy fees \"Charged\", \"Collected\" and still \"Owed\" (Charged = Collected + Owed), and \"Tiers\" chips counting sales at each fee amount, which open their list of cars.",
    why: "Buy fees are real income, and unpaid ones need chasing. If they were counted wrong, the company would misstate its income or miss fees still owed.",
  },
  "dashboard-kicks-d2d": {
    feature: "The \"Kicks and buybacks\" and \"Dealer to dealer\" cards on the Dashboard.",
    does: "\"Kicks and buybacks\" counts the year's kicks (a dealer sent the car back before paying) and buybacks (we took a car back after the dealer paid). \"Dealer to dealer\" sums the year's D2D deals (cars sold between two other dealers through us): number of deals, sale fees, buy fees and goodwill. A deal that was undone is not counted as a deal, and the deal count matches the Dealer to Dealer tab.",
    why: "Kicks and buybacks are deals that came apart and cost money, and D2D fees are separate income. Wrong counts would hide problems or misstate what D2D brings in.",
  },
  "dashboard-gross-buy-fee": {
    feature: "How gross is worked out for a sold car, shown on the car's page from the Vehicles tab.",
    does: "Gross on a car is the sale price, less the total cost (purchase price plus pack and other costs), less the buy fee. The \"What the company made\" card shows each step and what the company keeps.",
    why: "Gross must take off the buy fee the same way the owner's own sheet does. If it didn't, every gross and GPU figure in the app would be too high and wouldn't match the owner's numbers.",
  },
  "vehicles-search": {
    feature: "The search box on the Vehicles tab.",
    does: "It finds cars by VIN or stock number (any part of either). Admins can also search by dealer, make, model, buyer, seller or FROM (where the car came from), which needs 3 letters or more; a tip says so when fewer are typed.",
    why: "This is how anyone finds a car in the book. If search missed cars or showed the wrong ones, people would edit or report on the wrong car.",
  },
  "vehicles-filters": {
    feature: "The \"Location\", \"Channel\" and \"Title status\" drop-downs and the page controls on the Vehicles tab.",
    does: "The drop-downs narrow the car list to one location, one channel (how the car is sold, such as BC fleet, BC meaning Buy Center) or one title status, and only offer values that are in the book. \"Rows per page\" and the page buttons move through the list without changing the total.",
    why: "People use these to pull up a group of cars, such as all Phoenix cars with the title in house. If a filter let other cars through or dropped some, work and counts based on that list would be wrong.",
  },
  "vehicles-car-page": {
    feature: "A car's own page, opened from the Vehicles tab.",
    does: "It shows everything about one car in cards: Purchase, Location & channel, Sale, Cost lines, Commissions, \"What the company made\" and \"Across the apps\". Any important field the book has no value for shows \"missing\" in red, for example delivered date or date the dealer paid us on a sold car.",
    why: "This page is where the full record of a car is checked. If values were wrong or gaps weren't shown in red, missing dates that hold up payments or commissions would go unnoticed.",
  },
  "vehicles-waterfall": {
    feature: "The \"What the company made\" card (the money waterfall) on a car's page.",
    does: "It walks the money down step by step: sale price, less total cost, less buy fee, gives the gross; less the seller's fixed $100 \"seller flat\"; the rest is split, less the buyer's half; ending with what \"The company keeps\". Each commission shows who it's for and whether it has been paid on a pay run. A red box warns when a commission doesn't match the rule.",
    why: "This shows exactly how a car's profit is shared between the company and the reps. If it were wrong, or a broken rule weren't flagged, reps could be overpaid or underpaid.",
  },
  "vehicles-edit-wins": {
    feature: "The \"Edit\" button on a car's page and the \"History\" card.",
    does: "Edit lets an admin correct a car's figures and save them; the VIN can't be changed. Every change is kept in the car's \"History\" card with the old value, the new value, and who made it. A value typed by hand wins over anything the live feeds send later.",
    why: "Corrections must stick and must be traceable. If an edit didn't save, or wasn't logged, the book could be changed with no record of who did it or why.",
  },
  "vehicles-add": {
    feature: "The \"Add Vehicle\" page on the Vehicles tab.",
    does: "It adds a new car to the book by hand: VIN, stock number, location, channel, where it was bought from, purchase price and date, sale details and pack. A VIN is required. While typing it shows the expected pack, and an emptied box saves as empty.",
    why: "Some cars don't come in from the other systems and must be entered by hand. If a car couldn't be added, or blanks or dates were saved wrong, a car would be missing from the book or carry false figures.",
  },
  "vehicles-pack-rule": {
    feature: "The pack-rule check on the Edit and Add Vehicle pages and the \"Pack\" column on the Vehicles list.",
    does: "Pack is the company's fixed charge per car: $250 on Phoenix wholesale cars, $350 everywhere else, $0 on dealer-to-dealer deals. If a car's pack doesn't match that rule, a red warning shows on the form and on the car's page, and the list says \"Pack mismatch\". Ticking \"Pack override\" marks a different amount as on purpose.",
    why: "Pack changes every car's gross and the reps' commissions. A wrong pack typed by mistake would quietly change profit and pay unless it's flagged.",
  },
  "vehicles-waiting-fc": {
    feature: "The \"cars in Fleet Command waiting for purchase details\" card on the Vehicles tab.",
    does: "It lists cars that Fleet Command (the reconditioning system) has but the book doesn't yet, usually cars bought at auction or traded in. Each row shows the car, VIN, stock number, where it came from, date and status, and \"Add\" opens Add Vehicle already filled in. Once added, the car leaves the card.",
    why: "Without this, cars bought outside the CRM could be worked on and sold without ever being in the money book. It makes sure every car gets its purchase details.",
  },
  "vehicles-add-bc-commission": {
    feature: "The \"Add Buy Center commission\" button on a car's Commissions card.",
    does: "It opens a box to add a Buy Center commission to that car, with the car already picked. A person's name is required; once saved, the commission appears on the car's Commissions card.",
    why: "Buy Center staff are paid commission per car, and some lines have to be added by hand. If this saved to the wrong car or allowed a line with no person, staff could be paid wrongly or not at all.",
  },
  "vehicles-across-apps": {
    feature: "The \"Across the apps\" section and the \"History\" card on a car's page.",
    does: "It shows the same car as the other company systems see it: where it was bought, its reconditioning and transport in Fleet Command (each cost, vendor, amount and whether it's paid), its sale on the Auction (buyer, price, buy fee, transport, purchase order status), and the money that ends up in the book. History shows which values the Auction filled in.",
    why: "This is where someone checks that the book agrees with the other systems for a car. If costs or sale details didn't come across, a car's profit would be wrong without anyone knowing why.",
  },
  "vehicles-story-bands": {
    feature: "The \"Kicked\" and \"Buyback\" bands on a car's page.",
    does: "A \"Kicked\" band shows when a dealer sent the car back before paying: who kicked it, when, and the transport cost that was lost. A \"Buyback\" band shows when we took a car back after the dealer paid: the original sale it undid (with a link), who it was sold to, the seller and the commissions on that original sale.",
    why: "These deals cost money and can affect commission already paid. If the bands were wrong or missing, losses would be hidden and commission might not be clawed back.",
  },
  "vehicles-import-button": {
    feature: "The \"Import STOCK_DATA CSV\" button on the Vehicles tab.",
    does: "It loads the cars from an export of the owner's STOCK_DATA spreadsheet into the book: purchase, location, channel, pack, sale and related dates. A car already in the book is updated, never added twice.",
    why: "The spreadsheet is still a way data comes in, so admins need the button. If it were missing, or added cars twice, the book would fall behind or double-count cars.",
  },
  "reps-board": {
    feature: "\"The board\" on the Buyers & Sellers tab.",
    does: "It lists the wholesale reps for the chosen year with the cars each bought and sold, the GPU (profit per car) on their buys and sales with and without pack, the pack on their buys, and open cars. GPU is greyed when fewer than 5 cars are behind it. Clicking a rep's name opens their own page.",
    why: "Owners use the board to see what each rep's buying and selling brings in. If a rep's cars or GPU were counted wrong, their results and pay decisions would be based on false numbers.",
  },
  "reps-not-on-board": {
    feature: "The \"Not on the board\" fold and the \"Phoenix against Dallas\" card on the Buyers & Sellers tab.",
    does: "\"Not on the board\" names people who sold 5 or more cars this year but have no commission on any of them, so they are left off the board. \"Phoenix against Dallas\" compares the two markets on wholesale cars only: cars bought and sold, GPU (profit per car) and pack, where the gap comes from, and buyers who buy in both. Its numbers open the cars behind them.",
    why: "These show who might be missing from the board and why one market makes more per car than the other. Wrong lists would hide people or cars and lead to the wrong conclusions about each market.",
  },
  "reps-rep-page": {
    feature: "A single rep's page, opened by clicking a rep's name on the Buyers & Sellers board.",
    does: "It shows one wholesale rep's year: how many cars they bought and sold, the gross profit on those buys and sales, and their open cars. The \"Still coming in\" row shows money not yet collected (sold but not paid for, not delivered, or owed with the title not sent), and \"His commission\" splits his commission into paid to date, due on the next pay run, and waiting until the car is delivered and the dealer has paid. Further down it lists his cars by month and every commission line as buyer and as seller.",
    why: "Admins use this page to see what a rep has earned and what is still outstanding, and a rep sees it as their own page. If it is wrong, a rep could be told the wrong commission, or money owed on their cars could go unnoticed.",
  },
  "reps-commission-upload": {
    feature: "The \"Import STOCK_DATA CSV (commissions)\" button at the top right of Buyers & Sellers.",
    does: "It loads the commission lines from an export of the company's stock spreadsheet into Stock Data. It adds new lines, updates ones it already has, counts rows it could not match to a car, and also loads negative commissions (losses charged back to a buyer).",
    why: "While the spreadsheet is still in use, this upload is how rep commissions get into the app, and the board, rep pages and Payroll all read from it. If it is missing or broken, reps' commission and pay figures would be out of date or wrong.",
  },
  "bc-board": {
    feature: "The \"By person\" board on the Buy Center tab.",
    does: "It lists each Buy Center person with their number of cars, GPU (gross profit per unit) with and without pack (a set amount added to each car's cost), how many were regular, fleet or driveway cars, and their commission. The grey box explains where the numbers come from and who is held off the board (people with fewer than 3 cars, and a manager named on almost every car who is not a buyer), and a line under the table says how many Buy Center cars have a person named on them. Clicking a number lists the cars behind it.",
    why: "Managers use it to compare Buy Center people and check their commission. If people are counted wrongly or left off by mistake, results and commission would be judged on the wrong numbers.",
  },
  "bc-person-page": {
    feature: "A Buy Center person's own page, opened by clicking their name on the Buy Center board.",
    does: "It shows that person's tiles (cars, gross, GPU (gross profit per unit), GPU with pack, commission, and month to date), a table of their cars by the month each sold, and a \"Bonus ladder\" for reference (15 cars in a month pays $500, 21 pays $1,500, fleet left out). It also lists every commission line for them in every year with whether it is paid, due or waiting and how it was entered; a person with fewer than 3 cars still has a page, with a note saying why they are not on the board.",
    why: "It is where someone checks one person's results and every commission line behind their pay. If it is wrong, a person could be paid the wrong amount or miss a bonus they earned.",
  },
  "bc-add-remove-commission": {
    feature: "The \"Add a commission\" button on Buy Center, and the \"Remove\" button on hand-typed commission lines.",
    does: "It lets an admin type a single Buy Center commission in by hand: pick the car (by VIN, stock number or last six), the person, an amount that is not zero, an optional paid date and a note. The line is saved with who added it and when, and only lines typed in by hand can be removed; uploaded lines cannot.",
    why: "It is used to correct or add a commission the upload missed. If it accepted the wrong car or a zero amount, or let uploaded lines be deleted, people's pay would be wrong and there would be no record of who changed it.",
  },
  "payroll-summary": {
    feature: "The tiles and the \"By person\" table at the top of the Payroll tab.",
    does: "For each person it shows commission \"Earned\" (all of it), \"Paid\" (already paid), \"Due\" (the condition for paying it has been met but it is not paid yet) and \"Waiting\" (that condition is not met yet). The tiles at the top give the same four totals for everyone.",
    why: "This is the quick view of what the company owes its people in commission. If the split is wrong, someone could be paid too early, paid twice, or not paid at all.",
  },
  "payroll-wholesale-gate": {
    feature: "The \"Wholesale\" lane of the Pay run on the Payroll tab.",
    does: "It builds a pay sheet for each wholesale rep with only the commission lines whose car has been delivered and whose buying dealer has paid (the \"gate\"). Lines that have not met the gate are listed in the \"Waiting\" card with what they are waiting on, and lines already paid do not appear at all. Wholesale pays on the 1st and the 15th.",
    why: "The company only pays wholesale commission once the deal is truly done. If the gate is wrong, reps could be paid on cars the dealer never paid for, or not paid on cars that are finished.",
  },
  "payroll-bc-lane": {
    feature: "The \"Buy Center\" and \"Retail\" lanes of the Pay run on the Payroll tab.",
    does: "The Buy Center lane pays a commission once we have paid for the car, whether or not it has been sold, on a two-week cycle (Wednesday to Tuesday, paid the Friday). Lines where we have not paid for the car yet sit in \"Waiting\". The Retail lane shows a note that there is nothing to pay yet, because the book has no retail sales loaded.",
    why: "Buy Center people are paid by a different rule and calendar from wholesale reps. If the lanes are mixed up, Buy Center people could be paid too early or too late.",
  },
  "payroll-pay-date": {
    feature: "The \"Pay date\" box and the \"Include\" choice in the Pay run on the Payroll tab.",
    does: "Picking a pay date sets which pay period the run covers, shown on the Cycle line. \"This period only\" keeps just the lines that became payable inside that period, and \"Everything outstanding\" shows all unpaid lines. A payday that falls on a weekend moves to the Monday after, and a date that is not a payday is flagged.",
    why: "Pay runs must cover the right period. If the dates are wrong, lines could be paid in the wrong run, missed, or paid twice, and people could be told the wrong payday.",
  },
  "payroll-bonus-chargeback": {
    feature: "The Bonus and Chargeback rows on each person's pay sheet in the Pay run.",
    does: "A bonus adds money to a person's sheet and needs a reason, which prints on the sheet. A chargeback takes money back for a car the person was already paid on, also needs a reason, and is refused for a car they were never paid on. Each one changes the sheet's \"Pays this period\" total and can be removed before the run is closed.",
    why: "These are the hand adjustments to someone's pay. If reasons were not required, or a chargeback could hit a car never paid on, people would be paid the wrong amount with no explanation on their sheet.",
  },
  "payroll-buyback-suggestion": {
    feature: "The \"$100 buyback chargebacks\" card in the Wholesale Pay run.",
    does: "When we take a car back after the dealer had paid (a buyback), the seller's $100 flat commission on it should come back off his pay. The card suggests each one, with the original car, the dealer, the buyback date and the amount. \"Take it\" puts the -$100 on the seller's sheet, \"Waive\" skips it with an optional reason, and \"undo\" puts it back to a suggestion.",
    why: "It stops sellers keeping commission on deals that were reversed, while letting a manager waive it when that is fair. If it is wrong, money could be taken from someone by mistake, or a buyback could be missed.",
  },
  "payroll-payment-details-close": {
    feature: "The payment details on each pay sheet, the Print / Export CSV / Copy as text buttons, and \"Close the run\" on Payroll.",
    does: "Each person's sheet needs \"How they're paid\" (Pay Velocity, ACH or Check) with a reference or check number, date and account before the run can close. The run can be printed, exported or copied. \"Close the run\" refuses while anything is missing; once closed, it marks every due line in that lane as paid on the pay date and saves the run, which then shows under \"Runs already paid\".",
    why: "Closing the run is what records that people have been paid. If it closed with details missing, or marked the wrong lines as paid, the company could lose track of who was paid, pay twice, or skip someone.",
  },
  "payroll-past-runs": {
    feature: "The \"Runs already paid\" card on the Payroll tab.",
    does: "It lists past pay dates with how many lines were paid, the amount paid out, and whether the run was closed in Stock Data. Clicking a date rebuilds that run's people and car lines from the commission paid dates. Bonuses and chargebacks only show for runs closed in Stock Data, because ones paid outside it are not in the book.",
    why: "It is how anyone checks what was paid to whom on a past payday, for example when a person asks about their pay. If it is wrong, there is no reliable record to answer pay questions.",
  },
  "recon-tiles-market": {
    feature: "The tiles, the market buttons and the \"Cars touched\" list on the Recon tab.",
    does: "Recon is reconditioning work done on a car before it is sold. The tiles show total recon spent, split into wholesale and retail, and how many cars had recon with the average per car. The Phoenix, Dallas, Other and \"All markets\" buttons change every number to that market, and clicking \"Cars touched\" lists every car with recon, its total cost and its gross.",
    why: "It shows how much the company spends getting cars ready and in which market. If the totals or the market split are wrong, managers would misjudge recon costs and profit per car.",
  },
  "recon-narrow-lines": {
    feature: "The filters on the \"Every recon line\" table on the Recon tab.",
    does: "Clicking a month, a vendor, a kind of work or a payment run elsewhere on the page narrows the line table to just those lines, shown as a grey chip that can be cleared. A new click replaces the earlier one. Three drop-downs (wholesale or retail, paid or not paid, the spreadsheet or Fleet Command) narrow it further and combine with each other.",
    why: "This is how someone finds the exact recon lines behind a number, for example a vendor's bill or a month's spend. If the filters are wrong, the shown lines would not match the totals and costs could be missed.",
  },
  "recon-fc-lines": {
    feature: "Recon lines that come in from Fleet Command, shown on the Recon tab with an \"FC\" tag.",
    does: "Recon jobs finished in Fleet Command (the recon management app) come into Stock Data by themselves, with the amount, whether the vendor was paid, the paid date and the check number. Unpaid jobs show \"not paid\" in red. If the spreadsheet also has a recon line for that car, Fleet Command's lines are used and the spreadsheet's are set aside (kept, not counted), because Fleet Command is where the recon is done.",
    why: "It means recon costs reach the book without anyone retyping them. If the feed were wrong, a car's cost could be counted twice or left out, and its profit would be wrong.",
  },
  "export-sheet-round-trip": {
    feature: "The \"Export …\" buttons beside every \"Import …\" button, and the \"Export …\" permissions in Settings > Access.",
    does: "Each Export button downloads that sheet as a CSV file with the sheet's own column headings, holding the book as Stock Data has it now, including what the CRM, Fleet Command and the Auction sent (marked in a SOURCE column). The file can be uploaded again through its Import button without changing anything: rows that came from an app are skipped. Only Tech Support can export until a group or a person is given the sheet's Export permission.",
    why: "Spreadsheets are still a second way to put data in, so people need the same sheets out again to work on them, keep a copy or check figures. If an export could not be uploaded again cleanly, costs could be counted twice; if anyone could export, the company's money data could leave the app unnoticed.",
  },
  "transport-legs": {
    feature: "The tiles, market buttons and filters on the Transport tab.",
    does: "It shows transport spend in three separate groups: inbound (bringing a car to us), outbound (taking it to the buyer) and kicked (transport on deals where the dealer sent the car back before paying). Each tile shows the number of loads and the cost per load, every number follows the market picked, and clicking a month, hauler or lane narrows the \"Every load\" table.",
    why: "Transport is a big cost on every car, and kicked loads are money lost on deals that fell apart. If the groups are mixed up or the filters are wrong, managers would misread what transport is costing and where.",
  },
  "transport-fc-lines": {
    feature: "Transport loads that come in from Fleet Command, on the Transport tab.",
    does: "Fleet Command's inbound and outbound transport costs come into Stock Data by themselves, tagged FC. When a car was kicked (the dealer sent it back before paying), the transport from before the kick is kept as kicked transport, which also shows in the card \"Kicked transport: what the unwinds cost\".",
    why: "It gets transport costs into the book without retyping and keeps the cost of failed deals visible. If it is wrong, transport could be missing from a car's cost, or the cost of a kick could be lost.",
  },
  "dealers-tiles": {
    feature: "The tiles and the \"By dealer\" table on the Dealers tab.",
    does: "It shows every dealer who owes us for cars they bought: how much, on how many cars, and the oldest debt in days. \"Fully exposed\" means the car and its title have both gone to the dealer and they still have not paid, and \"Over 30 days\" means owed for more than 30 days. Clicking a tile lists its cars, and the search box finds cars by VIN, stock number or dealer.",
    why: "This is where the company sees who owes it money and which debts are most at risk. If it is wrong, an unpaid car could be missed and the money never chased.",
  },
  "dealers-search-detail": {
    feature: "The \"Find a dealer\" box and a dealer's own page on the Dealers tab.",
    does: "The box finds a dealer by name. A dealer's page shows what they owe, how much is over 30 days, how much is on cars where the car and title are both gone, their oldest debt and their all-time cars and revenue. Its \"Owed\" table lists each unpaid car with the days owed, whether it was delivered, the title status and any chase note; paid cars are not listed.",
    why: "It is used before calling a dealer about money they owe. If the page shows the wrong cars or amounts, the company could chase the wrong debt or miss one.",
  },
  "dealers-statement": {
    feature: "The \"Send a statement\" card on a dealer's page on the Dealers tab.",
    does: "It builds a statement of what the dealer owes under one of three rules: cars delivered with the title sent, cars delivered, or everything sold. \"Copy as text\" copies it including the chase notes; \"Email text\" shows a subject and body to paste into your own email, without the internal chase notes. Stock Data never sends anything itself.",
    why: "Statements are how the company asks dealers to pay. If the wrong cars or totals appear, or internal notes end up in the email, a dealer could be billed wrongly or see notes meant only for staff.",
  },
  "dealers-chase-notes": {
    feature: "The chase notes card (CHECK_STATUS) and the \"Import CHECK_STATUS\" button on the Dealers tab.",
    does: "Chase notes are the notes kept on chasing a dealer's payment, uploaded from the CHECK_STATUS file. Each upload replaces the last one, and the card says when it was uploaded and by whom. The notes show per car, as a count in the \"Chase notes\" column, and on copied statements.",
    why: "They let everyone see what has already been done to collect each debt. If the upload failed or matched notes to the wrong car, someone could chase a dealer with the wrong story or repeat a call already made.",
  },
  "d2d-tiles": {
    feature: "The tiles and the \"Where the money comes from\" card on the Dealer to Dealer tab.",
    does: "D2D (dealer to dealer) is when we move one dealer's car to another dealer and earn fees; an unwind is a deal that was reversed. The tiles show the number of deals, unwinds, gross, net, the value of cars moved, and the losing deals, and each opens a list of its deals. \"Where the money comes from\" shows that gross = sale fees + buy fees + transport margin − goodwill (money given up on a deal).",
    why: "It shows whether the D2D side of the business makes money. If the tiles are wrong, losing deals could be hidden and profit overstated or understated.",
  },
  "d2d-periods-grouping-pct": {
    feature: "The period pills, the \"Grouped\" card and the commission rate picker on the Dealer to Dealer tab.",
    does: "\"All deals\", \"Year to date\" and \"Month to date\" change every figure to that period, counted by sale date. \"Grouped\" shows deals by month, by buying dealer or by selling dealer, leaving unwinds out. \"Who gets paid, and on what\" shows each rep's commission at 10% of their fee, and the % picker lets you try another rate without saving it.",
    why: "Managers use these to compare periods, see which dealers bring in the business, and work out rep commission. If periods or groups are wrong, or a trial rate were saved by accident, reps could be paid the wrong amount.",
  },
  "d2d-by-dealer-unwind": {
    feature: "The \"By dealer, and the loss ratio\" card, the \"Unwinds\" card and a deal's own page on the Dealer to Dealer tab.",
    does: "\"By dealer\" lists each dealer's D2D deals and the loss ratio (the share of their deals that lost money), and its box finds a dealer by name or by one of their deals. \"Unwinds\" lists reversed deals, each matched to the original deal it reverses and left out of the D2D totals as a reversal, not a loss. A deal's page works out its fees, gross, both reps' commissions and net.",
    why: "It shows which dealers cost us money and makes sure a reversed deal is not counted as a loss or counted twice. If unwinds are not matched, totals and commissions would be wrong.",
  },
  "d2d-add-edit-deal": {
    feature: "The \"Add Deal\" button and the deal page on the Dealer to Dealer tab.",
    does: "It lets you type in a D2D (dealer to dealer) deal by hand: a car we took from one dealer and sold to another, with its fees, transport, goodwill and commissions. The page works out the money for you: gross is the sale fee plus the buy fee plus the transport margin, minus goodwill; each side's commission is 10% of its own fee; net is gross minus both commissions. You can then change the deal, including setting or clearing the \"Collected\" date (the day the sale was paid).",
    why: "D2D deals are real income, and some never come in by themselves, so people need to add and correct them. If the sums or the saving were wrong, the D2D book would show the wrong profit and commissions, or a deal would look collected when it isn't.",
  },
  "d2d-data-check": {
    feature: "The \"Data check: the D2D book against itself\" card at the bottom of the Dealer to Dealer tab.",
    does: "It checks every D2D deal against the D2D rules and counts the ones that break them: gross or net that don't add up, a commission that isn't 10% of its fee, deals with no sale fee or no dealer we took the car from, and unwinds (a deal reversed, with the dealers swapped) that can't be matched to their original deal. A green count means nothing is wrong; amber means there are deals to look at.",
    why: "It is how mistakes in the D2D book are found before anyone relies on the totals. If it missed problems, wrong fees or commissions would go unnoticed, and an unwind left unmatched could be counted as a loss.",
  },
  "titles-tiles": {
    feature: "The four tiles at the top of the Titles tab: \"Paid for, no title\", \"Sold and still owed\", \"Unsold\" and \"Inbound\".",
    does: "They count the cars we have paid for but whose title (the ownership paper) is not yet in our hands, with the money tied up in them. \"Sold and still owed\" is the part of those already sold where the dealer still owes us, \"Unsold\" is the part still in stock, and \"Inbound\" is cars whose title someone has told us is on its way (sitting at the auction or in the post). Clicking a tile lists its cars.",
    why: "Without a title we cannot pass a car on cleanly or get paid for it, so these tiles are the title team's daily chase list. If they were wrong, a car with a missing title could be forgotten while its money sits unpaid.",
  },
  "titles-in-post-certificates": {
    feature: "The \"In the post\", \"Sitting at the auction\" and \"Certificates of title held\" sections on the Titles tab.",
    does: "\"In the post\" lists titles that have been shipped to us, with the ship date, how many days ago, who sent it, where it was addressed and the tracking number; rows over 7 days are shown in pink. \"Sitting at the auction\" lists titles still held at an auction and for how long. \"Certificates of title held\" counts the titles we have on file and lets you find one car among them.",
    why: "These lists tell the title team which titles to track down and which are safely in hand. If they were wrong, a lost title in the post or one left at an auction could go unchased, holding up the sale or the dealer's payment.",
  },
  "titles-find-edit": {
    feature: "The \"Find a vehicle\" search and a car's \"Title information\" page on the Titles tab.",
    does: "You search for a car by VIN or stock number and open its title page. There you set the title status, title number, state, the day the title was sent to the dealer, shipped to us or received in house, and notes, then save. Marking a title as in house takes the car off the \"Paid for, no title\" list.",
    why: "Only a person can say a title has actually arrived, so this page is where the title team records it. If saving failed or the lists did not update, cars would stay on the chase list after their title came in, or drop off it before it did.",
  },
  "titles-mark-sent-exposed": {
    feature: "The \"Title sent to the dealer\" date on a car's title page, and how it changes the \"Fully exposed\" tile on the Dealers tab.",
    does: "\"Title sent to the dealer\" is the day we posted the title to the dealer who bought the car. A car counts as \"fully exposed\" when the dealer has the car (delivered) and its title (sent) but has not paid us yet. Setting or clearing the sent date moves the car into or out of the Fully exposed amount.",
    why: "Fully exposed money is the riskiest money we are owed, because the dealer already has everything and we have nothing to hold back. If the sent date were not saved or ignored, the company would misjudge how much is at risk and which dealers to chase first.",
  },
  "titles-driveway": {
    feature: "The \"Driveway\" section on the Titles tab: the register tiles, \"Not picked up\", \"Gone, but still open on the register\", \"The register against the book\" and \"Who sells driveway, and how fast they move\".",
    does: "Driveway deals are Buy Center cars the buying dealer collects straight from the seller's driveway; the register is the sheet that tracks them. This section shows how many are on the register, still standing or gone, lists cars not yet picked up and how many days they have waited, cars gone but still open on the register, register cars the book has no record of, and each seller's driveway deals and how many are still standing.",
    why: "A car left sitting on a seller's driveway is money and a customer waiting on us. If this section were wrong, cars could be left uncollected, the register and the book would drift apart, and deals missing from the book would go unnoticed.",
  },
  "titles-imports": {
    feature: "The four upload buttons at the top right of the Titles tab: \"Import TITLES_SHIPPED\", \"Import TITLE_PRESENT\", \"Import TITLES_IN_HOUSE\" and \"Import DRIVEWAY\".",
    does: "Each button loads one spreadsheet into the book: titles shipped to us (with sender, address and tracking), titles sitting at the auction, titles in house, and the driveway register. After loading, a message says how many rows matched a car in the book.",
    why: "These sheets are how most title and driveway information gets into Stock Data. If an upload were missing or failed quietly, the title lists would be out of date and cars would be chased, or not chased, for the wrong reasons.",
  },
  "accounts-cash": {
    feature: "The cash tiles, \"Latest balances\", \"Bank accounts\" and \"Daily balances\" on the Accounts tab.",
    does: "\"Cash on hand\" adds up the latest balance of every bank account; \"CFAS cash in bank\" is the part held in the CFAS accounts (CFAS is the lender that funds car purchases). \"Landing today\" shows deposits not yet in a balance, \"Days of balances\" how many days of balance figures are loaded, and \"Overdrawn\" any account below zero. The daily grid shows each account's balance day by day, red when below zero, and \"—\" when there is no figure for that day.",
    why: "This is where the company sees how much money it actually has to buy cars with. If the figures were wrong, someone could spend money that isn't there or miss an overdrawn account.",
  },
  "accounts-cfas-interest": {
    feature: "The \"CFAS interest\" section and the \"Cash moved and the cars do not explain it\" card on the Accounts tab.",
    does: "CFAS is the lender that funds car purchases, and it charges interest every day on everything in the facility: cash in the CFAS accounts plus cars it funded that have not been paid back. This section shows this month's interest, what is in the facility today, how much is out in cars and how much is cash, and a month-by-month table. The second card lists times the CFAS cash moved by more than the cars paid back and money put in can explain.",
    why: "Interest is a real cost the company pays the lender, so it has to be right to the cent. The cash-moved check catches money that moved without a matching car, such as a payment nobody recorded.",
  },
  "fc-tiles-pull": {
    feature: "The \"Pull now\" button, the four tiles and the \"Written by the Fleet Command feed\" card on the Fleet Command tab.",
    does: "\"Pull now\" reads every car from Fleet Command (the recon and transport app) straight away. The tiles show when the last pull worked, how many cars Fleet Command has and how many of those are in the book, how many are in Fleet Command only, and how many came back (kicked or bought back). The bottom card lists what the pull changed in the book, mainly the delivered date, with the old and new value.",
    why: "The delivered date is one of the conditions for paying a commission, so it has to reach the book. If the pull or its record were wrong, commissions could be held up or paid early, and cars missing from the book would go unseen.",
  },
  "fc-came-back": {
    feature: "The \"Came back\" card on the Fleet Command tab.",
    does: "It lists sold cars that came back from the dealer. When Fleet Command recorded which it was (Kicked or Buyback button), that is used. For an older kick, or one from Fleet Command's spreadsheet upload, the book decides: paid and delivered is a buyback, otherwise a kick. A buyback gets its own record (the VIN with BB on the end); a kick gets nothing new. The \"Where it stands\" column says which. A buyback with no record yet has a \"Create buyback record\" button, so a full admin can make it early (for example while the car is still on its way back).",
    why: "A returned car changes what we are owed and what the car is worth to us. If kicks and buybacks were mixed up, the book could record money paid back that never was, or miss a refund we owe.",
  },
  "fc-kick-buyback": {
    feature: "Kicks and buybacks entered in Fleet Command, and what Stock Data does with them.",
    does: "Fleet Command's Kicked button (the dealer sent the car back before paying) and Buyback button (they had paid and we buy it back; only on a delivered car) tell Stock Data which it was, and when the car was back on our ground. A buyback gets its BB record by itself once the car is back; a kick doesn't. The original sale keeps its dealer. The Dashboard counts each once and lists which dealers kicked and which we bought back from.",
    why: "Kicks and buybacks are entered in Fleet Command only. If Stock Data guessed wrong or counted a buyback as a kick too, the kick and buyback counts, the BB records and the $100 chargebacks would all be off.",
  },
  "fc-differences": {
    feature: "The difference lists on the Fleet Command tab, such as \"Delivered in Fleet Command, no delivered date in the book\" and \"Delivered date differs\".",
    does: "They put the book next to Fleet Command and list every car where the two disagree: delivered in one but not the other, a different delivered date, or sold in one but not the other. Each row shows what the book says and what Fleet Command says, and a filter box finds a car by VIN, stock number or name.",
    why: "The delivered date decides when commissions can be paid, and a sale missing on either side means the book is incomplete. If these lists were wrong, staff would not know which cars to fix, and pay or money owed would be held up.",
  },
  "fc-pause": {
    feature: "The \"Pause sync\" and \"Resume sync\" buttons on the Fleet Command tab, and the Connections strip at the top of the page.",
    does: "\"Pause sync\" stops Fleet Command from changing the book at all until someone resumes it. While paused, the page shows red text saying who paused it and when, \"Pull now\" is greyed out, and the Connections strip shows a red dot with \"paused\". \"Resume sync\" turns it back on.",
    why: "It is the emergency stop if Fleet Command starts sending bad data. If it did not really stop the feed, bad dates or costs could keep flowing into the book; if it did not show clearly, people might not know the book has stopped updating.",
  },
  "crm-tiles-not-in-book": {
    feature: "The \"Pull now\" button, the tiles, \"Bought in the CRM, not in the book\" and \"Purchase date differs\" on the CRM tab.",
    does: "A pull reads every car the CRM (where the buyers record what they buy) marks as Purchased. It fills in a blank purchase price, stock number or purchase date in the book, but never replaces a date already there. The tiles count cars bought in the CRM, those found in the book, those not in the book, and those where the price, date or stock number disagree; the lists name the cars.",
    why: "The CRM's purchase price is the price of record, so the book needs it to work out profit. If the pull or lists were wrong, cars could be missing from the book or carry the wrong purchase price, and every figure built on them would be off.",
  },
  "crm-auto-add": {
    feature: "The \"Add new purchases from the CRM\" card on the CRM tab.",
    does: "When it is off, the CRM only updates cars already in the book. When turned on with a start date, every car the CRM buys from that date on is added to the book as a new car on the next pull, with its price, purchase date, buy center and channel, and shown in a table under the card. \"Turn off\" stops it.",
    why: "It saves people typing new purchases into the book by hand. If it added the wrong cars, added cars from before the start date, or kept adding after being turned off, the book would fill with cars that shouldn't be there.",
  },
  "crm-price-differs": {
    feature: "The \"Purchase price differs\" list and related difference lists on the CRM tab.",
    does: "A purchase price from the spreadsheet is replaced by the CRM's, where the purchase happens. One typed in by a person in Stock Data is never overwritten; instead the car is listed under \"Purchase price differs\" with both prices and where the book's value came from (e.g. \"edited by hand\"). Other lists show stock numbers that differ, CRM purchases with no price or date, and cars purchased more than once in the CRM.",
    why: "A person's correction must not be silently undone by a feed, but the disagreement still has to be seen and settled. If the feed overwrote hand edits, or the list hid the difference, the book's cost of a car, and so its profit, could be wrong without anyone knowing.",
  },
  "crm-pause": {
    feature: "The \"Pause sync\" and \"Resume sync\" buttons on the CRM tab.",
    does: "\"Pause sync\" stops the CRM from changing the book at all, including the automatic pulls and adding new purchases, until someone resumes it. While paused the page shows red text saying who paused it and when, \"Pull now\" is greyed out, and the Connections strip shows the CRM as paused. After \"Resume sync\", pulls work again.",
    why: "It is the emergency stop if the CRM starts sending bad data. If a paused CRM still added or changed cars, wrong purchases could reach the book while everyone believes it is stopped.",
  },
  "auction-sale-written": {
    feature: "The \"Pull now\" button on the Auction tab, and the sale it writes onto a car's page.",
    does: "A pull reads every completed sale on our Auction and writes it onto our car in the book: the sale price (the final price plus the buy fee plus transport when we move the car), the sale date, the buy fee and the dealer it was sold to. The buy fee is the one the Auction works out for the sale: the car's own buy fee if it has one, else the buying dealership's, else the Auction's default. Each change is shown in the car's \"History\" card with the source \"Auction\".",
    why: "This is how sales reach the book without being typed in, and the sale price drives profit, commissions and what the dealer owes us. If it were wrong, the book would show the wrong profit and the wrong amount to collect.",
  },
  "auction-differences": {
    feature: "The tiles and difference lists on the Auction tab, such as \"Sale price differs\", \"Sale undone in the Auction\", \"Sale date differs\" and \"Buy fee differs\".",
    does: "The tiles count our cars sold on the Auction, sales not in the book, and D2D (dealer to dealer) sales. A sale price from the spreadsheet is replaced by the Auction's, where the sale happens. One typed by a person in Stock Data is not overwritten; the Auction fills only blanks such as the buy fee, and lists the car under \"Sale price differs\" with both prices. The other lists show sales undone in the Auction and dates or fees that disagree.",
    why: "People need to see and settle every disagreement without the feed undoing their work. If these lists were wrong, a mistaken sale price could stay in the book and give the wrong profit, commission or amount owed.",
  },
  "rules-money": {
    feature: "The card \"The money — re-checked against the book\" on the Rules & Data Check tab.",
    does: "It takes each money rule, such as total cost, gross, net and the buyer and seller commissions, works it out again for every car and compares the result with what the book holds. Each row shows how many cars match, the hit rate (shown in red below 90%) and a count of the cars that miss, which you can click to list them. Below it, \"What the build applies\" lists the rules in use and \"Open — not ruled\" lists questions not yet decided.",
    why: "It proves the book's money follows the agreed rules. If it were wrong, cars with the wrong gross or commission would not be caught and people could be paid the wrong amount.",
  },
  "rules-data-check": {
    feature: "The \"Data check\" card on the Rules & Data Check tab.",
    does: "It runs a set of checks on the book, grouped under Money, Buybacks and kicks, Payroll packet, Delivery and driveway, Costs and vendors, Adjustments, Titles, Dates, Lead source, Accounts and Keys, for example cars \"Delivered and still unpaid\". Each check has a green, amber or red count, and clicking the count lists the cars. The checks on the payroll packet (PAYROLL, BC_PAID), chargebacks collected (CHG_COLLECTED), standing adjustments (ADJ_RULES) and TOTAL GROSS against its retail parts run as soon as their sheet is loaded.",
    why: "It is the main way to find gaps and mistakes in the book before they cost money. If a check counted wrong or missed cars, problems such as unpaid delivered cars or missing dates would go unnoticed.",
  },
  "rules-fleet-lead": {
    feature: "The \"Who is credited on Buy Center fleet cars\", \"Where the Buy Center cars came from\" and \"All FLEET BC values\" cards on the Rules & Data Check tab.",
    does: "The first card shows, for one year, each person credited on Buy Center fleet cars (cars bought direct from fleet accounts) with their number of cars, gross, GPU (gross profit per unit) and commission, plus how many fleet cars name nobody. The second shows where Buy Center cars came from (a fleet account or a lead source), with cars, share, sold, amount paid, gross and GPU, and has a button to upload the lead source sheet. The last lists every value found in the book's FLEET BC column and how each one is counted.",
    why: "These show who gets credit and commission for fleet cars and which sources bring in profitable cars. If they were wrong, credit or commission could go to the wrong person, and money could be spent on sources that do not pay.",
  },
  "settings-pull-timing": {
    feature: "The \"Pull every\" box for each app in the \"Connections\" card, on the Connections tab of Settings.",
    does: "It sets how often Stock Data automatically reads the CRM, Fleet Command and the Auction, in minutes (at least 5). Typing 0 turns automatic pulls off, so the app is read only on request or when it signals a change, and \"use the server's\" goes back to the standard timing. Each change is recorded in the \"Change log\" tab with who made it.",
    why: "This controls how fresh the book is. If the setting did not take effect, the book could fall behind the other apps without anyone knowing, or changes could be made with no record of who made them.",
  },
  "settings-pause": {
    feature: "The \"Pause\" and \"Resume\" buttons for each app on the Connections tab of Settings.",
    does: "They do the same as the pause button on each app's own page: \"Pause\" stops that app from changing the book at all and shows who paused it, and \"Resume\" turns it back on. The app's own page then shows the red paused text and a greyed-out \"Pull now\".",
    why: "Support staff need one place to stop a feed that is sending bad data. If pausing here did not really stop the feed, or the app's page did not show it, bad data could keep reaching the book.",
  },
  "settings-crm-auto-add": {
    feature: "The \"Add new purchases from the CRM\" switch, in the \"Adding cars to the book\" card on the Settings \"Connections\" tab.",
    does: "When it is turned on with a \"From\" date, every car marked Purchased in the CRM on or after that date is added to the book as a new car on its own. When it is off (the normal setting), CRM purchases are only listed on the CRM page, not added. The CRM page's own card shows the same On / Off state.",
    why: "This decides whether new purchases reach the book without anyone typing them in. If it ignored the switch or the date, cars could be missed from the book, or old purchases could pour in as duplicates.",
  },
  "settings-fc-costs-switch": {
    feature: "The \"Recon and transport costs from Fleet Command\" switch, in \"Money from the other apps\" on the Settings \"Connections\" tab.",
    does: "When on, each pull copies the repair (recon) and transport costs recorded in Fleet Command onto the matching cars in the book, with whether each one is approved or paid. The \"Now:\" line counts those cost lines, the cars and the total. Turning it off stops new lines coming in but keeps the lines already written.",
    why: "Recon and transport costs come straight off each car's profit. If the switch did not work, costs could be missing (profit looks too high) or cost lines could vanish from cars that already had them.",
  },
  "settings-auction-d2d-switch": {
    feature: "The \"D2D sales from the Auction\" switch, on the Settings \"Connections\" tab.",
    does: "When on, D2D (dealer to dealer) deals done on our Auction, where one dealer sells to another and the car is not our stock, are copied into the Dealer to Dealer book, marked \"Auction\". The \"Now:\" line counts those deals and how many still need a sale fee typed in. Turning it off stops new deals coming in but keeps the ones already there.",
    why: "The D2D book is how the company tracks its fee income and commission on these deals. If the switch failed, deals could be missing from the D2D book or keep arriving when someone has turned them off.",
  },
  "settings-access-grid": {
    feature: "The \"Permissions\" grid on the Settings \"Access\" tab.",
    does: "It shows every thing a person may see or do, grouped by tab, with one column of tick boxes per group (Tech Support, Full admin, Wholesale rep and so on). Ticking or unticking a box changes it for everyone in that group. Before access is taken away, a red warning names who loses it, and nothing saves until the group name and a reason are typed; the change is logged and can be restored.",
    why: "This is what controls who can see the company's money. If it were wrong, people could see figures they should not, or lose a tab they need without warning.",
  },
  "settings-access-tech-only": {
    feature: "The \"Tech Support only\" switches on the Settings \"Access\" tab.",
    does: "Testing, Proposed Changes and QuickBooks are each kept to Tech Support while their switch is on, whatever a group or person is ticked for. Access and Users are always Tech Support only. Two more switches turn the Testing tab off on this site and the forgot password link on or off.",
    why: "These pages can change who sees the company's money, or the book itself. If a lock failed, someone could give themselves access or approve a change that should have been checked.",
  },
  "settings-access-people": {
    feature: "\"Open and close pay runs\" on the Settings \"Access\" tab, and one person's permissions under \"Show\" on the \"Users\" tab.",
    does: "\"Open and close pay runs\" lists who may run payroll, with Turn on / Turn off; Tech Support always has it. \"Show\" on a person lists every permission they have, marking the ones \"Given to this person\" or taken away from them beyond their group, and lets Tech Support give or take away one permission with a reason. Some rules are fixed: there is always at least one Tech Support person, and reps' limits (\"only their own cars\" and \"only their own payroll row\") are shown in an amber box.",
    why: "Pay runs pay real commission money, so only the right people should open or close them. If one-person changes or the fixed rules failed, someone could get payroll or another tab by mistake, or the company could be left with nobody able to manage access.",
  },
  "settings-users": {
    feature: "The \"Users\" tab in Settings.",
    does: "It is the list of everyone who can sign in to Stock Data, with their group, rep name, On / Off and last sign-in. Tech Support can add a person (who gets a temporary password shown once and must choose their own at first sign-in), reset a password, edit a person, and turn a person off or on; nobody is ever deleted. A rep is tied to their buyer / seller name in the book so they only see their own cars, and every change asks why and goes in the Change log.",
    why: "This is the front door to the company's money book. If it failed, a person who has left could still sign in, a rep could be tied to the wrong name and see someone else's cars, or a new person could not get in at all.",
  },
  "x-crm-purchase-to-book": {
    feature: "A car bought in the CRM reaching the book, seen on the CRM page, Vehicles and the car's \"Across the apps\" card.",
    does: "A car marked Purchased in the CRM is first listed as \"Bought in the CRM, not in the book\". With \"Add new purchases from the CRM\" turned on, the next pull adds it to the book with the CRM's purchase price, date, buy center and lead source. The CRM price is the price of record and is labelled \"Purchase price (CRM)\".",
    why: "The CRM is where purchases start, so this is how the book learns what we paid. If it broke, bought cars would be missing from the book or carry the wrong purchase price, and every profit figure for them would be wrong.",
  },
  "x-fc-costs-sheet-wins": {
    feature: "Recon and transport costs from Fleet Command reaching each car's cost lines (the Cost lines card and \"Across the apps\" on a car's page).",
    does: "Each pull copies the car's finished or approved repair jobs and its inbound, outbound and kicked (returned car) transport from Fleet Command onto the car as cost lines. Jobs still in progress are left out. Where the uploaded spreadsheet also has that kind of cost for the car, Fleet Command's lines are used and the spreadsheet's are set aside (kept, not counted, and put back if Fleet Command stops sending that cost). Pulling again never adds a line twice. The switch \"The apps win over the spreadsheet\" in Settings puts the old rule back, where the spreadsheet won.",
    why: "These costs come off each car's profit and decide commissions. Stock Data is replacing the spreadsheet, so the costs should come from Fleet Command, where the work is done. If they were missed or counted twice, gross profit and the money paid out to reps would be wrong.",
  },
  "x-fc-delivered-date": {
    feature: "The \"Delivered\" date from Fleet Command reaching the book, shown on the car's Sale card and in Rules & Data Check.",
    does: "When Fleet Command records that a car has been delivered to the dealer, the next pull writes that date into the car's \"Delivered\" field in the book where it is blank, and the car's History shows it came from Fleet Command. Rules & Data Check counts how many delivered dates Fleet Command has written.",
    why: "The delivered date is one of the checks that must pass before wholesale commission is paid. If it did not come through, reps' commission would be held up for cars that were really delivered.",
  },
  "x-auction-own-sale": {
    feature: "A sale of one of our cars on the Auction reaching the book and the Dealers tab.",
    does: "When one of our cars is sold on our Auction, the next pull writes the sale price, sale date, buy fee and the buying dealer onto that car in the book. The buying dealer then shows on Dealers with the cars it owes us for and the amount owed.",
    why: "This is how the book knows a car is sold and who owes us for it. If it failed, sold cars would look unsold and dealers who owe us money would be missing from the chase list.",
  },
  "x-auction-d2d": {
    feature: "A D2D (dealer to dealer) sale on the Auction reaching the Dealer to Dealer page, never Vehicles.",
    does: "When one dealer sells a car to another dealer on our Auction, the next pull adds it to \"Every deal\" on Dealer to Dealer, tagged \"Auction\", with the buy fee, commission and net worked out. The sale fee is typed in by hand and a later pull keeps what was typed. Such a car is never added to our own stock on Vehicles.",
    why: "The company earns fees on these deals but never owns the car. If it went wrong, deals would be missing from the D2D book, a typed sale fee could be wiped out, or a car we don't own would appear as our stock.",
  },
  "x-pings": {
    feature: "Fleet Command telling Stock Data when a car changes, shown in the grey line under the Fleet Command page's description.",
    does: "When a car is changed in Fleet Command, Fleet Command tells Stock Data straight away and Stock Data pulls the new details about 30 seconds later, without waiting for the usual every-15-minutes pull. The grey line shows when it was last told. While the feed is paused, nothing is pulled until it is resumed.",
    why: "This keeps the book up to date within a minute of a change in Fleet Command. If it broke, the book would lag behind; if it ignored a pause, data would keep flowing when someone had stopped it on purpose.",
  },
  "x-connections-strip": {
    feature: "The \"Connections\" strip at the very top of every page.",
    does: "It shows the three feeds, CRM, Fleet Command and Auction, each with a coloured dot (green is fine, red means a problem or paused) and when it last updated. The right end says \"Automatic\" when all is well or \"Needs attention\". Hovering a name explains how it updates, and clicking it opens that feed's page.",
    why: "It is the quick way to tell whether the book's figures are fresh. If it showed green when a feed was paused or stuck, people would trust out-of-date numbers.",
  },
  "x-clear-all": {
    feature: "The red \"Clear all test data\" button on the Testing page.",
    does: "It removes every piece of test data from Stock Data and from the local copies of the CRM, Fleet Command and Auction, including test cars and D2D deals typed in by hand (VIN starting TEST, or D2D stock number starting TD2D). It also puts back any settings the test data changed, and turns off (never deletes) test logins. A toast counts what was removed.",
    why: "Testing must leave the book exactly as it was. If test cars, dealers or settings were left behind, they would mix into real totals and lists.",
  },
  "role-login-landing": {
    feature: "Signing in, and the first tab each role lands on.",
    does: "After signing in, each person is taken to the first tab their group may open: Dashboard for Full admin, Vehicles for a Wholesale rep, Titles for Title admin, Transport for Transportation, and Dealer to Dealer for D2D admin. A wrong password shows \"Invalid email or password\" and does not let them in.",
    why: "People need to land somewhere they are allowed to be. If it broke, people could be stuck on a refused page, or a wrong password could get someone in.",
  },
  "role-tech-support": {
    feature: "What the Tech Support group sees in the left sidebar.",
    does: "Tech Support sees every tab, including Settings and Testing, and always has the \"Pay run\" section on Payroll. Its access is fixed and can't be reduced.",
    why: "Tech Support has to be able to fix any problem and manage everyone else's access. If any tab were missing, nobody could repair access or settings.",
  },
  "role-full-admin": {
    feature: "What the Full admin group can open.",
    does: "A Full admin sees every working tab from Dashboard to Rules & Data Check, but not Settings or Testing. Typing the address of Settings or Testing directly is refused with \"Not permitted\", and nothing there can be changed.",
    why: "Admins run the business day to day but should not change how the system is set up or create test data. If those pages opened for them, settings and access could be changed by the wrong people.",
  },
  "role-rep-vehicles": {
    feature: "What a Wholesale rep sees on Vehicles and on a car's page.",
    does: "A rep sees only the Vehicles, Buyers & Sellers and Payroll tabs. On Vehicles, \"My cars\" lists only cars they bought or sold, with no pack (an extra fixed amount the company adds to a car's cost), no edit or upload buttons, and only their own commission line on a car. \"Look up any car\" finds any single car by VIN, stock number or last six digits and shows what we are in it (no pack) and whose it is, but they cannot open another rep's car.",
    why: "Reps need to check cars without seeing the company's internal margins or other reps' pay. If this leaked, a rep could see pack, another rep's commission, or change cars they should only read.",
  },
  "role-rep-reps-payroll": {
    feature: "What a Wholesale rep sees on Buyers & Sellers and on Payroll.",
    does: "On Buyers & Sellers a rep goes straight to their own page, with figures at cost (no pack) and no board of other reps; even typing another rep's address shows their own figures. On Payroll they see only their own row (earned, due and waiting) and no \"Pay run\" section.",
    why: "Pay is private. If this failed, a rep could see other reps' commission or the company's pack, or touch a pay run.",
  },
  "role-title-admin": {
    feature: "What the Title admin group can open.",
    does: "A Title admin sees only the Titles tab. There they see sale prices and money at stake on title cases and can save title notes, but the driveway table hides gross profit. Other pages such as Vehicles and Dashboard are refused with \"Not permitted\" if the address is typed.",
    why: "The titles team needs enough to chase titles and no more. If the limits failed, they could see company-wide profit and other figures they don't need.",
  },
  "role-transportation": {
    feature: "What the Transportation group can open.",
    does: "A Transportation user sees only the Transport tab, read only: every transport leg, hauler, lane and load, including costs from Fleet Command, with nothing that edits a transport cost by hand. Other pages such as Recon and Vehicles are refused with \"Not permitted\".",
    why: "The transport team needs to see loads and costs, not the rest of the book. If the limits failed, they could see car profits or change cost figures.",
  },
  "role-d2d-admin": {
    feature: "What the D2D admin group can open.",
    does: "A D2D admin sees only the Dealer to Dealer tab and can use all of it, including adding and editing deals with \"Add Deal\". Other pages such as Dealers and Payroll are refused with \"Not permitted\".",
    why: "The D2D desk runs dealer-to-dealer deals and should not see what dealers owe us or what reps are paid. If the limits failed, they would see money they shouldn't, or be unable to do their own work.",
  },
  "role-permission-change": {
    feature: "A change to a group's tick boxes on Settings > Access taking effect for the people in that group.",
    does: "When Tech Support gives a group a permission (for example \"Open Transport\" for Title admin), the people in that group get that tab the next time they sign in; taking it away removes it again. Giving access says who gains it; taking it away first shows a red warning naming who loses it.",
    why: "Access must follow the grid exactly. If a change didn't take effect, people could keep access that was removed, or not get access they were just given.",
  },
  "settings-book-setup": {
    feature: "The \"Book setup\" tab in Settings.",
    does: "It holds how the book is organised: channels (the kind of sale, such as Wholesale or BC driveway), markets (PHOENIX, DALLAS), pack (a fixed amount added to each car's cost, per channel and market), the rules that give an uploaded car its channel, fleet accounts, and the channel the apps add cars on. A change that touches cars already in the book first shows a red warning with how many cars and how much is owed on them, and needs the name typed and a reason. Every change is in the Change log and can be restored; a channel with cars can only be switched off, not deleted.",
    why: "These settings feed every profit, pack and channel figure in the book. A careless change could silently alter thousands of cars, so the warning, the log and Restore must all work.",
  },
  "dealers-from-auction": {
    feature: "Dealers copied from the Auction, the \"On the Auction\" card on a dealer's page, \"Match dealer names\" and \"Dealer reports\" on the Dealers tab.",
    does: "Each pull copies the Auction's list of dealers, so a dealer's page shows its Auction city, phone, billing email and purchases. Names in the spreadsheet that exactly match an Auction dealer are linked on their own; close spellings are only linked by a person on \"Match dealer names\" (Link, Skip, \"Keep as local dealer\", Unlink with a warning and a reason, Restore), and two Auction dealers sharing one name are flagged for a check, never guessed. \"Dealer reports\" list possible duplicate dealers and dealers with no billing email; statements are only shown as text to copy and use only the billing email.",
    why: "What a dealer owes must be added up under the right dealer. If names were linked wrongly, money owed would show against the wrong dealer, or a statement could go to the wrong address.",
  },
  "role-add-remove-group": {
    feature: "Adding and removing a group (a role) on Settings > Access.",
    does: "\"Add a group\" makes a new group, empty or copying another's ticks. A group someone added can be removed with \"remove\" under its name, once nobody is in it; the built-in groups cannot be removed. Both ask why and are in the change log.",
    why: "Roles change as the company does. A group must not disappear while people are in it, or they would be left with no access defined.",
  },
  "people-directory": {
    feature: "The People page: one record for each person who buys, sells, books or is paid a commission.",
    does: "Every name used in the book (buyer and seller on cars, commission lines, pay runs, bonuses, D2D reps, lead source bookers, the rep name on a login) becomes a person with a permanent id. A full name close to no one becomes a person by itself; a name close to someone (a typo, a first name only, an initial, a number in brackets) waits under \"Names to check\" with a suggestion. Each person shows their names and where each is used.",
    why: "Today a rep is just a typed name, so one person spelled two ways counts as two and their commissions and pay split. One record per person is the base for counting the board, commissions and pay by person, not by spelling.",
  },
  "people-link-unlink": {
    feature: "Link and Unlink on the People page.",
    does: "Link makes a name one of a person's names (shown as linked by hand, with who and when). Unlink takes it off again with a reason, and the name goes back to Names to check. A name can only belong to one person. Nothing in the book changes either way, and each action is in Activity > Change log.",
    why: "Names are matched by people, never guessed, so the matching has to be easy to do and easy to undo. A wrong link would put someone's cars or pay under another person.",
  },
  "people-skip-rename-left": {
    feature: "Skip, Rename and Archive on the People page.",
    does: "Skip moves a name that is no one out of Names to check (it can be brought back). Rename changes the name shown and keeps the old one as one of the person's names, so the sheets still find them. Archive (someone no longer with the company) keeps the person and all their history, and Restore undoes it; nobody is ever deleted.",
    why: "A spelling correction must not split someone's history, and someone no longer with the company must keep every car, commission and payment they had.",
  },
  "people-crm-logins": {
    feature: "The CRM login column and \"Logins to check\" on the People page.",
    does: "Each CRM pull brings every CRM login (id, name, email, deleted or not). A login whose name is exactly one person's name is matched to them by itself; logins that worked a purchased car but match nobody wait under Logins to check (who is it, a new person, or not a real person); any person can be given a login by hand with \"Add a CRM login…\". The match is kept by the CRM's own id, so it holds if the name changes in the CRM. A deleted login is marked, and the person keeps all their history.",
    why: "Once the spreadsheet is no longer used, the CRM is where Stock Data learns who bought each car. Knowing which login is which person, by id, keeps their cars and pay together even when names are typed differently or changed.",
  },
  "people-count-as-one": {
    feature: "Payroll, Buyers & Sellers, Buy Center and a rep's own cars counting by person: every spelling linked on People is that person. Settings > Book Rules (Reps and people) \"Who a typed name is, in every total\".",
    does: "A spelling linked to a person (by hand, by the number in brackets, or a login's name in the CRM, Auction or Fleet Command) adds its cars and pay to that person's row instead of a row of its own. A rename keeps the old name as a spelling, so history stays with them. Totals never change, only which row they sit in. Off: each spelling counts on its own, as before.",
    why: "One person typed two ways was two people: split commission, a pay sheet each, and a rep who lost their own cars when a spelling was corrected.",
  },
  "settings-decisions-grouped": {
    feature: "Settings > Book Rules: every choice about how the book counts, in six groups (Payroll, Dealer to Dealer, Cars and costs, Reps and people, Titles, Dealers).",
    does: "Each choice is a set of plain answers; the one in use is ticked and the starting one is marked. A change applies within seconds, goes in the Change log and is undone by picking the starting answer. New: what \"BC fleet\" means (fleet accounts, or our standard car inventory) sets the channel of cars the CRM adds.",
    why: "The choices were spread over a Payroll tab, a card on Connections and a box on the D2D page; one grouped page means the answers can be set the day they come back, with no release.",
  },
  "people-add-by-hand": {
    feature: "\"Add a person\" on People, and \"Add a bonus for someone not on this run\" on the pay run.",
    does: "Adds someone who is in no sheet and has no login (refusing a one-word name, a name already someone's, and asking first when it is close to someone). Anyone current on People can then be given a bonus on a run they have no car on; their pay sheet appears with it.",
    why: "Being paid or tracked must not depend on a login or on already having a car in the book: a new hire or an outside booker owed only a bonus could not be paid before.",
  },
  "people-access": {
    feature: "Who can open People and who can change it (Settings > Access).",
    does: "\"Open People\" lets someone read the directory (Tech Support and Full admin at first); \"Manage People\" lets them link, skip, unlink, rename, archive and restore (Tech Support only at first).",
    why: "Linking names decides whose cars and pay belong to whom, so changing it is kept to the people trusted with it.",
  },
  "activity-on-now": {
    feature: "The \"On now\" and \"People\" tabs of the Activity page (last item in the sidebar).",
    does: "\"On now\" lists everyone who used Stock Data in the last 5 minutes and has not signed out: their group, when they were last seen, the page they were on, their browser, IP address and rough place. \"People\" lists everyone who can sign in with when they were last on, their last sign-in, how many visits, sign-ins, failed sign-ins and changes; clicking a person shows each visit.",
    why: "The owners want to see who is in the system and when, as they can in the CRM and the Auction. If it were wrong, someone could be using Stock Data unseen, or a person could look active when they are not.",
  },
  "activity-sign-ins": {
    feature: "The \"Sign-ins\" tab of the Activity page.",
    does: "Every sign-in, failed sign-in, sign-out and password change is kept with the time, the person (or the email typed), why a sign-in failed (wrong password, no one has this email, account turned off), the browser, IP address and rough place. A password is never kept. It can be narrowed to one kind, one person, a search or dates.",
    why: "Failed sign-ins are how someone guessing passwords would show up, and sign-ins show who had access when. If they were not kept, nobody could tell after the fact who got in or who tried to.",
  },
  "activity-change-log-car": {
    feature: "The \"Change log\" tab of the Activity page, for a car edited by hand on the Vehicles tab.",
    does: "Every save is listed with when, who, the tab, what they did and the car. Clicking it shows each field that changed with its value before and after. It can be searched by VIN, stock number, person, field or value, and narrowed by tab, person and dates. The log is never cleared, even when the car is removed.",
    why: "The book holds the money, so every change to it must be traceable to a person, with what it was before. Without it, a wrong price could not be traced or put back.",
  },
  "activity-change-log-title-setting": {
    feature: "The Activity change log for a title edit on the Titles tab and a switch in Settings.",
    does: "A title edit is listed with each title field before and after; a setting is listed by its name on the Settings page, with its value before and after.",
    why: "Title details and settings change how cars are tracked and counted. Each change must show who made it and what it was before, so a mistake can be found and undone.",
  },
  "activity-change-log-feeds-uploads": {
    feature: "The Activity change log for Pull now and uploads, and the \"What the feeds wrote\" tick box.",
    does: "A Pull now or an upload is listed with who did it and what it did (rows read, cars updated, the file name and size). With \"What the feeds wrote\" ticked, the values the Auction, CRM and Fleet Command feeds and the STOCK_DATA upload wrote onto each car are listed too, field by field, marked as a feed.",
    why: "Much of the book now arrives from the other apps without anyone typing it. Seeing exactly what each feed changed, and when, is how a wrong number from another app is traced back to where it came from.",
  },
  "activity-access": {
    feature: "Who can open the Activity page: the \"Open Activity\" permission in Settings > Access.",
    does: "Only Tech Support has it at first. Anyone else sees no Activity item in the sidebar, and going to the page's address shows \"Not permitted\" instead of anyone's activity. Tech Support can give it to a group or one person in Settings > Access.",
    why: "Activity shows people's sign-ins, IP addresses and where they sign in from, which is private. It must only be shown to the people it was given to.",
  },
  // payroll package (2026-12-04)
  "payroll-retail-run": {
    feature: "The Retail pay run: commission on cars with a RETAIL GROSS, paid once the car is funded, and the two Settings > Book Rules (Payroll) switches that shape it.",
    does: "A retail car's buyer and seller commission goes on the Retail run once it has a Funded date (typed on the car) or, while Settings > Book Rules (Payroll) counts \"its sale paid date if none is typed\" is on, a sale paid date. Until then it waits on \"not funded yet\". Turning off \"Cars with a retail gross pay in the Retail lane\" sends those cars back to the Wholesale run, as before.",
    why: "The spreadsheets pay retail commission only when the money is in. Paying it on the wholesale rule would pay people before the bank has funded the deal.",
  },
  "payroll-negative-buyer": {
    feature: "Settings > Book Rules (Payroll): \"A car that lost money: the buyer's negative commission\".",
    does: "On (the starting choice, as in the spreadsheet): a car that lost money takes the buyer's negative commission off their pay. Off: the line shows at $0, is listed apart under \"not taken off pay\", and stays unpaid, so turning the switch back on puts it on the next run.",
    why: "It is not decided yet whether a loss should come off a buyer's pay. The switch lets it be decided without a release, and nothing is lost either way.",
  },
  "payroll-weekend-holiday-settings": {
    feature: "Settings > Book Rules (Payroll): which day a weekend payday is paid, and whether US bank holidays move it too.",
    does: "A payday on a Saturday or Sunday is paid the Monday after (the starting choice) or the Friday before. With \"Moves off the holiday\" picked, a payday on a bank holiday moves the same way. The Pay run and the list of next paydays follow the setting straight away.",
    why: "It is not decided yet how weekend and holiday paydays should fall. Getting the pay date wrong moves which cars are on which run.",
  },
  "payroll-packet-uploads": {
    feature: "The payroll packet on the Payroll page: uploading and exporting PAYROLL, BC_PAID and CHG_COLLECTED.",
    does: "PAYROLL shows every cheque as it went out, by run, with the cars behind it. BC_PAID fills the cheque number and paid date on a Buy Center commission line that has none, and lists differences instead of overwriting. CHG_COLLECTED records the buyback chargebacks already taken off people. Each can be exported in the same shape.",
    why: "These are what was actually paid. Matching them against the book shows a payment that was missed, paid twice or keyed differently.",
  },
  // dashboard-d2d package (2026-12-04)
  "dashboard-retail-back-end": {
    feature: "The \"GPU + back-end\" and \"GPU with both\" tiles and the \"Retail: the second leg\" card on the Dashboard.",
    does: "A car that goes on to retail earns twice: its wholesale gross, then a retail gross, doc fee and recon fee on top (the back-end, from the STOCK_DATA sheet's retail columns). \"GPU + back-end\" spreads the back-end over every car sold in the year; \"GPU with both\" also adds the pack back. \"Retail: the second leg\" walks the retail cars through both legs to their TOTAL GROSS. With no retail figures in the book the tiles and the card say so instead of showing $0.",
    why: "The headline GPU is the wholesale gross only, so on its own it makes the business look lighter than it is. If the back-end were missed or the retail recon counted twice, the owners would misjudge what retail adds.",
  },
  "rules-standing-adjustments": {
    feature: "The \"Standing adjustments\" card on Rules & Data Check (the ADJ_RULES sheet) and the \"Adjustments\" card on a car's page.",
    does: "Lists each standing arrangement with a dealer (what it is, the amount, whether it comes out of the fee or the gross, the buy fee it applies to, the days it runs) with the cars it hits. On a car it hits, the car page shows each adjustment and \"After the adjustments\": the adjusted gross, where the commission split starts, what the buyer's half should be by the rule, and the fee the company kept. The sheet can be imported and exported.",
    why: "Goodwill and assistance given back to a dealer out of the fee lower what the company keeps without touching anyone's commission, while outside commission comes off the gross before the split. If a rule ran on the wrong cars or dates, the fee kept and the buyer's half would be wrong.",
  },
  "d2d-goodwill-list": {
    feature: "The \"Goodwill and assistance list\" card on Dealer to Dealer (the GOODWILL_TP_ASSISTANCE sheet), the goodwill line on a D2D deal, and the Adjustments card on a car.",
    does: "Each row on the list is matched to a D2D deal (by VIN, then stock #) or else to a car in the book. On a deal it is added to the deal's own goodwill and comes off its gross and net; on a car it shows in the car's Adjustments and comes out of the fee kept. A row that matches nothing is shown in red and counted nowhere. The sheet can be imported and exported.",
    why: "Goodwill given to settle a complaint is money the deal did not keep. If it were missed the D2D gross would look higher than it was; if a row landed on the wrong deal, the wrong dealer would look like a loss.",
  },
  "d2d-auction-costs": {
    feature: "The \"Transport and PDI on D2D deals\" card on Dealer to Dealer (the AUCTION_IN_TRANS, AUCTION_OUT_TRANS, AUCTION_KICK_TRANS and AUCTION_PDI sheets), the deal page, and the setting \"Count the D2D deals' own transport and PDI\" in Settings > Book Rules (Dealer to Dealer).",
    does: "Each line is matched to its D2D deal by VIN or stock #. With the setting on, an inbound or outbound line stands in for the deal's IN TRANS or OUT TRANS only where the AUCTION sheet left it blank, and PDI and kicked-transport lines come off the deal's gross. A line beside a typed IN / OUT TRANS that disagrees is listed in the data check, and the deal's own figure is used. With the setting off the lines are only listed. Each sheet can be imported and exported.",
    why: "These are bills the company paid for a D2D car. Counted twice, the deal looks worse than it was; missed, it looks better. It is not settled yet how these sheets are used, so the choice is one switch that can be put back.",
  },
  "d2d-blanks-and-unwinds": {
    feature: "D2D values worked out when the sheet leaves them blank, and two settings in Settings > Book Rules (Dealer to Dealer): \"A D2D deal with its transport margin or one commission left blank\" and \"A D2D deal that was unwound\".",
    does: "A blank transport margin is worked out as charged less in less out, and one side's blank commission as 10% of its fee when that side has a rep; a typed value is never replaced and every worked-out value is labelled on the deal and in the deal list. The unwind setting decides whether only the BB return row is left out of the D2D figures (the default) or the deal it reverses too.",
    why: "A blank on the sheet is not always $0: leaving the margin or a commission at $0 makes a deal look better or worse than it was. Marking what was worked out lets the team check it. Whether an unwound deal should count at all is still undecided, so it is one switch.",
  },
  // titles-dealers-reps package (2026-12-04)
  "titles-notes-upload-history": {
    feature: "The \"Import TITLE_NOTES\" button on Titles, the \"Title updates from the TITLE_NOTES sheet\" card on a car's title page, and \"Export TITLE_NOTES\".",
    does: "Each row of the title notes sheet (the auctions' dated updates on a title) is kept as its own entry on the car, newest first. Uploading the same sheet again adds nothing twice, and nothing already kept is changed. A note for a car not in the book yet is kept for when the car arrives. The notes never change the title status or the title notes typed on the car.",
    why: "The spreadsheet used to overwrite the notes each time, so the history of who said what about a title was lost. Title staff need the whole story to chase a title, and a re-upload must never wipe or double it.",
  },
  "rules-delivered-upload": {
    feature: "The \"Import DELIVERED\" and \"Export DELIVERED\" buttons and the \"Every input, and when it was pulled\" card on Rules & Data Check, the data check line \"Delivered on somebody's word, not the book\", and the Payroll waiting list.",
    does: "A row with a date fills a car's delivered date only where the book has none (a date from Fleet Command or a person is never replaced). A row with no date marks the car \"delivered, no date\": it counts as delivered for open cars and money owed, but its commission waits on the pay run until a date is keyed, unless Settings > Book Rules allows paying without a date. The card shows when each sheet was last uploaded and by whom.",
    why: "Cars sometimes leave with nobody writing down the day. Making up a date would put wrong dates in the book and pay commission early; ignoring the message would leave paid cars looking undelivered. Knowing when each sheet was last uploaded shows which numbers may be out of date.",
  },
  "rules-open-cars-decision": {
    feature: "\"How many cars are open\" in the Data check on Rules & Data Check, and \"Which cars count as open\" in Settings > Book Rules.",
    does: "There are three ways to count open cars. The count uses the one chosen in Settings > Book Rules (the spreadsheet's own: not sold-and-delivered and the dealer hasn't paid), and the line still shows the other two answers. Each rep's open cars follow the same choice.",
    why: "The three answers differ by dozens of cars. One has to be used everywhere so the open-car numbers agree, and it must be possible to change the choice without a new release.",
  },
  "recon-retail-pdi-no-date": {
    feature: "Recon: RETAIL PDI lines with no paid date, and Settings > Book Rules \"RETAIL PDI lines with no paid date\".",
    does: "The RETAIL PDI sheet has no payment column, so its lines with no paid date show \"paid date not on the sheet\" and are not counted as unpaid (the starting choice). The other choice counts them as unpaid, as before.",
    why: "Counting them as unpaid made it look as if most retail recon was still owed to vendors, when the sheet simply never says.",
  },
  "recon-transport-unmatched-lines": {
    feature: "\"Lines that match no car\" on Recon and Transport.",
    does: "Each upload keeps the lines whose stock number or VIN is not a car in the book (or fits more than one), with why, and lists them. They are not in any total until the car is in the book and the sheet is uploaded again.",
    why: "Before, those lines were only a count in the upload message, so a bill for a car not yet in the book could be missed.",
  },
  "titles-money-hidden-for-title-staff": {
    feature: "Money on Titles and the Driveway register for title staff, and Settings > Book Rules (Titles).",
    does: "Someone who can open Titles but not see a car's money gets the cars, stages, dates and counts with no money figures (blanked on the server). The setting shows them the money again.",
    why: "Title work needs the cars and dates, not sale prices and amounts owed.",
  },
  "vehicles-auction-fee-paid": {
    feature: "The auction fee paid on a car, and Settings > Book Rules (Cars and costs) \"The auction fee paid when we bought a car\".",
    does: "Someone with \"Edit the auction fee paid\" types the fee on the car; it is counted in total cost and gross while the setting is on (the starting choice). The check against the sheet's TOTAL COST leaves it out.",
    why: "A car bought at a third-party auction costs the fee too; without it its gross looks higher than it is.",
  },
  "crm-check-channel": {
    feature: "The channel of cars the CRM adds, and the \"Check the channel\" list on the CRM page.",
    does: "A car the CRM adds comes in as BC driveway when the DRIVEWAY register has its VIN, otherwise the apps' channel, with the reason. Each is listed until a person confirms or corrects it (or changes the channel on the car).",
    why: "The CRM does not say whether a buy was fleet or driveway, and the channel decides the pack and how the car is counted.",
  },
  "dealers-spellings-merge": {
    feature: "Dealer names that differ only by spaces, punctuation or capitals, Settings > Book Rules (Dealers), and \"Spellings kept apart\".",
    does: "Such spellings count as one dealer under the most used spelling, and a spelling with no link of its own takes the link of the linked one. A person can keep a spelling apart with a reason, and undo it. No stored name is changed.",
    why: "The same dealer typed two ways split its cars and its money owed across two rows.",
  },
};
