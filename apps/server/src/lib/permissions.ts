// The permission catalogue (Settings > Access). Modelled on the CRM's: every permission is defined here in code
// and synced into the `permission` table on start (lib/access.ts); groups tick permissions on or off; a person can
// be given an extra permission or have one taken away (an override). Each check in the server and the client is one
// of these keys. The six built-in groups start with exactly the access the old fixed roles had (seed below).
//
// Two kinds:
//   allow  - lets someone do or see something.
//   limit  - narrows what they see (a wholesale rep sees only their own cars and their own payroll row). Tech
//            Support never has a limit; they always have every allow permission (fixed in code, cannot be edited).

export type PermissionKind = "allow" | "limit";

export interface PermissionDef {
  key: string;
  heading: string; // the tab it belongs to (the grid's group heading)
  label: string; // plain words
  description: string;
  kind: PermissionKind;
}

const p = (key: string, heading: string, label: string, description: string, kind: PermissionKind = "allow"): PermissionDef => ({ key, heading, label, description, kind });

export const PERMISSIONS: PermissionDef[] = [
  p("dashboard.view", "Dashboard", "Open the Dashboard", "The company's numbers: gross, GPU, cars sold, by month, market and channel."),

  p("vehicles.view", "Vehicles", "Open the Vehicles tab", "The list of cars and each car's page."),
  p("vehicles.own_only", "Vehicles", "Only their own cars", "Limits Vehicles and Buyers & Sellers to the cars this person bought or sold, and their own rep page. They never see pack or other reps. (The wholesale rep group has this.)", "limit"),
  p("vehicles.lookup_any", "Vehicles", "Look up any car", "Find any one car by full VIN, stock number or last six of the VIN, and see what we are in it (no pack) and whose it is. Needs Open the Vehicles tab."),
  p("vehicles.add", "Vehicles", "Add a vehicle", "Add a car by hand, including the cars Fleet Command has that are waiting for purchase details."),
  p("vehicles.edit", "Vehicles", "Edit vehicles", "Change a car's details in the book. A field changed by hand is never overwritten by a feed."),
  p("vehicles.upload_stock_data", "Vehicles", "Upload STOCK_DATA", "Upload the main STOCK_DATA sheet (adds and updates cars)."),
  p("vehicles.export_stock_data", "Vehicles", "Export STOCK_DATA", "The Download button on Vehicles > Sheet view, and every car as the STOCK_DATA sheet (purchase, sale, channel, payroll dates, buyer and seller commission), the same columns the upload reads.", "allow"),
  p("vehicles.money", "Vehicles", "See a car's money", "The money breakdown on a car's page: gross, the seller's flat, the split, Buy Center commission and what the company keeps (shows everyone's commission and the pack)."),
  p("vehicles.story", "Vehicles", "See Across the apps", "On a car's page, what the CRM, Fleet Command and the Auction each say about the car, which source set each field, and its change history."),

  p("reps.view", "Buyers & Sellers", "Open Buyers & Sellers", "The reps board and each rep's page (with Only their own cars: just their own page)."),
  p("reps.upload_comm", "Buyers & Sellers", "Upload the wholesale commission sheet", "Upload the buyer / seller commission lines from STOCK_DATA."),

  p("buy_center.view", "Buy Center", "Open Buy Center", "The Buy Center board and each buyer's page."),
  p("buy_center.upload", "Buy Center", "Upload the Buy Center commission sheet", "Replaces the previous Buy Center commission upload."),
  p("buy_center.export", "Buy Center", "Export the Buy Center commission sheet", "Download the Buy Center commission lines as the BUY_CENTER_COMM sheet."),
  p("buy_center.hand_entry", "Buy Center", "Type in Buy Center commission", "Add a Buy Center commission line by hand (also on a car's page), and remove one typed in by hand that is not paid yet."),

  p("payroll.view", "Payroll", "See payroll totals", "Open the Payroll tab: what each person has earned, been paid, is due and is waiting on."),
  p("payroll.own_row_only", "Payroll", "Only their own payroll row", "Limits the Payroll tab to this person's own row. (The wholesale rep group has this.)", "limit"),
  p("payroll.payments", "Payroll", "Type in commission payments", "On Payroll > Sheet view, type the check number and paid date on a commission line, or on several at once. Who is owed and how much can't be changed, nor a line paid in a closed pay run. An upload does not wipe what is typed."),
  p("payroll.run", "Payroll", "Open and close pay runs", "Build a pay run, add bonuses and chargebacks, apply or waive buyback chargebacks, enter payment details, close the run, and see runs already paid. Replaces the old Payroll access switch."),

  p("recon.view", "Recon", "Open Recon", "Recon spend: PDI and retail PDI lines, by market, vendor and month."),
  p("recon.upload", "Recon", "Upload the recon sheets", "Upload the PDI and retail PDI cost sheets."),
  p("recon.payments", "Recon", "Type in recon payments", "On Recon > Sheet view, type the check number and paid date on a recon line, or on several at once. An upload does not wipe what is typed."),
  p("recon.export", "Recon", "Export the recon sheets", "Download the PDI and retail PDI cost lines (Fleet Command's included, marked) as their sheets."),

  p("transport.view", "Transport", "Open Transport", "Inbound, outbound and kicked transport spend."),
  p("transport.upload", "Transport", "Upload the transport sheets", "Upload the inbound, outbound and kicked transport cost sheets."),
  p("transport.payments", "Transport", "Type in transport payments", "On Transport > Sheet view, type the check number and paid date on a load, or on several at once. An upload does not wipe what is typed."),
  p("transport.export", "Transport", "Export the transport sheets", "Download the inbound, outbound and kicked transport lines (Fleet Command's included, marked) as their sheets."),

  p("dealers.view", "Dealers", "Open Dealers", "Money owed by dealers, cars fully exposed, each dealer's page, and the dealer names list."),
  p("dealers.payments", "Dealers", "Set the day a dealer paid us", "On Dealers > Sheet view, set the day the dealer paid us on a car, or on several at once. Wholesale commission goes on a pay run only once it is set (and the car is delivered). Nothing else on the car can be changed there."),
  p("dealers.upload_check_status", "Dealers", "Upload the check status sheet", "Upload Michelle's CHECK_STATUS sheet (the check status note per car)."),
  p("dealers.export_check_status", "Dealers", "Export the check status sheet", "Download the check status notes as the CHECK_STATUS sheet."),
  p("dealers.match_names", "Dealers", "Match dealer names", "Link a name in the book to a dealer, keep it as a local dealer, skip it, unlink it or put a link back."),

  p("d2d.view", "Dealer to Dealer", "Open Dealer to Dealer", "The D2D deal book."),
  p("d2d.upload", "Dealer to Dealer", "Upload the D2D sheet", "Upload the D2D deals sheet."),
  p("d2d.export", "Dealer to Dealer", "Export the D2D sheet", "Download every D2D deal (the Auction's included, marked) as the AUCTION sheet."),
  p("d2d.edit", "Dealer to Dealer", "Add and edit D2D deals", "Create a D2D deal and change one (a field changed by hand stops the Auction updating it)."),

  p("titles.view", "Titles", "Open Titles", "Titles and the Driveway register, and a car's title details."),
  p("titles.edit", "Titles", "Edit titles", "Change a car's title status, dates, title number, state and title notes (nothing else on the car)."),
  p("titles.upload", "Titles", "Upload the title sheets", "Upload the titles shipped, titles present, titles in-house and title notes sheets."),
  p("titles.upload_driveway", "Titles", "Upload the Driveway sheet", "Upload the DRIVEWAY register."),
  p("titles.export", "Titles", "Export the title sheets", "Download the titles shipped, titles present and titles in-house sheets."),
  p("titles.export_driveway", "Titles", "Export the Driveway sheet", "Download the DRIVEWAY register."),
  p("titles.driveway_gross", "Titles", "See gross on the Driveway register", "Gross per seller on the Driveway register."),

  p("accounts.view", "Accounts", "Open Accounts", "Bank and CFAS balances, daily balances and CFAS interest."),
  p("accounts.upload", "Accounts", "Upload the account sheets", "Upload the bank accounts, CFAS balances, CFAS funded, CFAS settled and CFAS capital sheets."),
  p("accounts.export", "Accounts", "Export the account sheets", "Download the bank accounts, CFAS balances, CFAS funded, CFAS settled and CFAS capital sheets."),

  p("rules.view", "Rules & Data Check", "Open Rules & Data Check", "The money rules, the data checks, commission checks, fleet credit and lead sources."),
  p("rules.upload_lead_sources", "Rules & Data Check", "Upload the lead source sheet", "Upload the lead source sheet."),
  p("rules.export_lead_sources", "Rules & Data Check", "Export the lead source sheet", "Download the lead sources as the LEAD_SOURCE sheet."),

  p("fleet_command.view", "App feeds", "Open the Fleet Command page", "What Fleet Command says about each car beside the book, and the cars waiting for purchase details."),
  p("fleet_command.buybacks", "App feeds", "Create buyback records", "On the Fleet Command page, create the buyback (BB) record for a car that came back."),
  p("crm_feed.view", "App feeds", "Open the CRM page", "The cars the CRM bought beside the book, and what the CRM feed wrote."),
  p("crm_feed.auto_add", "App feeds", "Switch CRM auto-add", "Turn adding the CRM's new purchases to the book on or off, on the CRM page."),
  p("auction_feed.view", "App feeds", "Open the Auction page", "The Auction's sales beside the book, and what the Auction feed wrote."),
  p("feeds.pull", "App feeds", "Pull a feed now", "The Pull now button on the CRM, Fleet Command and Auction pages."),
  p("quickbooks.view", "App feeds", "Open the QuickBooks page", "The payments read from QuickBooks, the car each names and what it means for the date we paid for the car and the date the dealer paid us; Use it, Ignore and (with Pull a feed now) Pull now."),
  p("feeds.pause", "App feeds", "Pause and resume a feed", "The Pause sync / Resume sync button on the CRM, Fleet Command and Auction pages."),

  p("settings.view", "Settings", "Open Settings", "Connections, Book setup, Help and the Change log, and every switch on them."),
  p("settings.access", "Settings", "Manage access", "The Access tab: which group has which permission, each person's group, and extra or removed permissions; and the Users tab: add people, reset passwords, turn people off. Tech Support only, always."),

  p("testing.view", "Testing", "Open Testing", "The test plan, results, screenshots and test data."),

  p("people.view", "People", "Open People", "The directory of everyone who buys, sells, books or is paid a commission: each person's names in the book and where each is used."),
  p("people.manage", "People", "Manage People", "Link a name to a person, make a new person, skip a name, unlink a name, rename a person, mark someone as left."),

  p("proposals.review", "Activity", "Review proposed changes", "See the changes asked for from outside Stock Data (the Vehicle Buyers MCP) and approve them, edit them first, or reject them. Nothing changes until one is approved."),
  p("activity.view", "Activity", "Open Activity", "Who is using Stock Data now, each person's sign-ins (with IP address, browser and rough location) and the change log of everything people and the feeds changed."),

  p("help.tips_always", "Help", "Always see label explanations", "The dotted-underline explanations on labels, even when Settings > Help has them off for everyone."),

  // payroll package (2026-12-04): uploading the three payroll sheets, and their exports
  p("payroll.upload", "Payroll", "Upload the payroll sheets", "The Import buttons on the Pay run's payroll packet: PAYROLL (cheques as they went out), BC_PAID (cheque number and date per Buy Center commission line) and CHG_COLLECTED (chargebacks already taken off people). Each upload replaces that sheet's last one."),
  p("payroll.export_payroll", "Payroll", "Export the payroll packet sheet", "Download the cheques as they went out as the PAYROLL sheet."),
  p("payroll.export_bc_paid", "Payroll", "Export the Buy Center cheques sheet", "Download the cheque number and pay date per Buy Center commission line as the BC_PAID sheet."),
  p("payroll.export_chg_collected", "Payroll", "Export the chargebacks collected sheet", "Download the chargebacks already taken off people as the CHG_COLLECTED sheet."),
  // dashboard-d2d package (2026-12-04)
  p("rules.upload_adj_rules", "Rules & Data Check", "Upload the standing adjustments sheet", "Upload the ADJ_RULES sheet (standing goodwill / assistance / outside commission arrangements with a dealer). Each upload replaces the list."),
  p("rules.export_adj_rules", "Rules & Data Check", "Export the standing adjustments sheet", "Download the standing adjustments as the ADJ_RULES sheet."),
  p("d2d.upload_goodwill", "Dealer to Dealer", "Upload the goodwill and assistance sheet", "Upload the GOODWILL_TP_ASSISTANCE sheet (goodwill and assistance given on one car or deal). Each upload replaces the list."),
  p("d2d.export_goodwill", "Dealer to Dealer", "Export the goodwill and assistance sheet", "Download the goodwill and assistance list as the GOODWILL_TP_ASSISTANCE sheet."),
  p("d2d.upload_costs", "Dealer to Dealer", "Upload the D2D transport and PDI sheets", "Upload the AUCTION_IN_TRANS, AUCTION_OUT_TRANS, AUCTION_KICK_TRANS and AUCTION_PDI sheets (the D2D deals' own transport and PDI). Each upload replaces that sheet's lines."),
  p("d2d.export_costs", "Dealer to Dealer", "Export the D2D transport and PDI sheets", "Download the AUCTION_IN_TRANS, AUCTION_OUT_TRANS, AUCTION_KICK_TRANS and AUCTION_PDI sheets."),
  // titles-dealers-reps package (2026-12-04)
  p("titles.export_notes", "Titles", "Export the title notes sheet", "Download every title note kept as the TITLE_NOTES sheet."),
  p("rules.upload_delivered", "Rules & Data Check", "Upload the delivered sheet", "Upload the DELIVERED sheet: cars delivered that the book has no delivered date for."),
  p("rules.export_delivered", "Rules & Data Check", "Export the delivered sheet", "Download the last DELIVERED upload as the DELIVERED sheet."),
  p("dealers.merge_names", "Dealers", "Keep dealer names apart", "Spellings that differ only by spaces, punctuation or capitals count as one dealer (Settings). Keep one apart (with a reason), and undo that. Stored names are never changed; to count two different names as one dealer, link both to it."),
  p("crm_feed.confirm_channel", "App feeds", "Confirm a car's channel", "On the CRM page, confirm (or correct) the channel of a car the CRM added."),
  p("crm_feed.no_longer_purchased", "App feeds", "Keep or remove cars no longer Purchased in the CRM", "On the CRM page, keep a car the CRM added but no longer has as Purchased, or remove it from the book (only while it has no sale, costs, commissions or pay lines)."),
  p("ap_report.view", "Accounts Payable Report", "Open the Accounts Payable Report", "What there is to pay, and what is new or changed since the person last looked. Nothing can be paid or changed there. Commission shows only to people who may also see payroll totals."),
  p("payment_review.review", "Payment Review", "Open Payment Review and answer jobs", "Recon jobs Fleet Command still shows as not paid that need a person to look: say which line on the car each one is, type its payment, add a missing one as a cost line (needs Add cost lines by hand), or say there is nothing to pay. Also the Costs to check tab: keep a flagged Fleet Command cost, or leave it out of the car's cost."),
  p("payment_review.fix", "Payment Review", "Confirm clear matches", "The Clear matches tab: confirm many jobs at once as already paid, when the sheet has a paid line for the same car and amount. Also the Send to Fleet Command tab: mark jobs paid in Fleet Command that are paid here. Needs Open Payment Review."),

  p("paid_for.view", "Seller Payments", "Open the Seller Payments tab", "Cars bought that have no date we paid for them yet, oldest first, and the ones paid in the last 30 days."),
  p("vehicles.paid_for", "Vehicles", "Set the date we paid for a car", "On a car's Edit page, type the day the seller was paid (or use the purchase date). Buy Center commission goes on a pay run only once it is set."),
  p("vehicles.ws_hand_entry", "Vehicles", "Type in wholesale commission", "On a car's page, type in the seller's or the buyer's wholesale commission (one line each, never changed by the rule from the apps; a commission sheet upload that has the car still replaces it), and remove one typed in that is not paid yet."),
  // 16 Dec review meeting (VB-906): "a true override", with a reason; no group starts with it (Tech Support gives it per person)
  p("vehicles.override", "Vehicles", "Override a value", "On a car's Edit page, save a change as an override, with a reason. Nothing writes over an override: not the Auction's PO, the CRM, Fleet Command, QuickBooks or the sheet. Only another edit on the car changes it. Each one is in the car's History with who, when and why. Needs Edit vehicles."),
  // Darren (16 Dec review meeting) / Michael 2026-12-22: a value that came in by itself (from the CRM, Fleet Command, the
  // Auction, QuickBooks or the sheet upload) is changed only by the people given this, and always with a reason
  p("vehicles.change_auto_values", "Vehicles", "Change a value from an app or the sheet", "Change a value on a car that came in by itself from the CRM, Fleet Command, the Auction, QuickBooks or the sheet upload. A reason is always asked for and kept in the car's History. Without this, those values can be read but not changed (an empty box can still be filled in). Needs Edit vehicles."),
  // accounting's view of the book in the shared sheet's own columns (2026-12-22)
  p("vehicles.sheet_view", "Vehicles", "Open the Sheet view", "On the Vehicles tab, every car in the STOCK DATA sheet's own columns and order (purchase, costs, sale, commissions, gross, net, retail, titles, notes), worked out by Stock Data, with sorting, filters, totals and a download. Shows pack and everyone's commission."),
  p("vehicles.cost_lines", "Vehicles", "Add cost lines by hand", "On a car's page, add a recon (PDI), retail PDI, inbound, outbound or kicked transport line (what the sheet's PDI and TRANS tabs hold), and change or remove one added by hand. The car's total cost and gross change at once. Lines from Fleet Command and the uploads can't be changed here. Needs Edit vehicles."),
  p("vehicles.auction_fee", "Vehicles", "Edit the auction fee paid", "Type the fee paid to an auction when we bought a car (counted in total cost while Settings says so)."),
];

export const PERMISSION_KEYS = new Set(PERMISSIONS.map((x) => x.key));
export const ALLOW_KEYS = PERMISSIONS.filter((x) => x.kind === "allow").map((x) => x.key);
// Exports (Michael, 2026-12-02): a permission per sheet, given to groups or people in Settings > Access. No group
// starts with them; Tech Support always has every one.
export const EXPORT_KEYS = PERMISSIONS.filter((x) => /\.export/.test(x.key)).map((x) => x.key);
export const permissionDef = (key: string) => PERMISSIONS.find((x) => x.key === key);

export const TECH_SUPPORT = "tech_support";
export const ACCESS_PERMISSION = "settings.access";

// What Full admin starts with
const FULL_ADMIN_PERMISSIONS = ALLOW_KEYS.filter((k) => !EXPORT_KEYS.includes(k) && !["settings.view", "settings.access", "testing.view", "help.tips_always", "payroll.run", "activity.view", "proposals.review", "people.manage", "quickbooks.view", "vehicles.override", "vehicles.change_auto_values", "ap_report.view", "payment_review.review", "payment_review.fix", "payroll.payments", "dealers.payments"].includes(k));

// The groups the old fixed roles became (plus Accounts Payable, 2026-12-11), with exactly the access each role had (app.ts mount allow-lists,
// the in-route role checks, the client's role checks). Applied only when a group or a permission is first created;
// a later change in the Access tab is never overwritten.
export const BUILT_IN_GROUPS: { key: string; label: string; description: string; permissions: string[] }[] = [
  {
    key: TECH_SUPPORT,
    label: "Tech Support",
    description: "Every permission, always. Fixed: it cannot be edited or emptied.",
    permissions: ALLOW_KEYS,
  },
  {
    key: "full_admin",
    label: "Full admin",
    description: "Every tab except Settings and Testing. Pay runs only for people given Open and close pay runs.",
    permissions: FULL_ADMIN_PERMISSIONS,
  },
  {
    key: "wholesale_rep",
    label: "Wholesale rep",
    description: "Their own cars, their own rep page and their own payroll row; can look up any one car. Cannot edit anything.",
    permissions: ["vehicles.view", "vehicles.own_only", "vehicles.lookup_any", "reps.view", "payroll.view", "payroll.own_row_only"],
  },
  {
    key: "admin_title",
    label: "Title admin",
    description: "Titles and the Driveway register: see, edit titles, upload the title and driveway sheets.",
    permissions: ["titles.view", "titles.edit", "titles.upload", "titles.upload_driveway"],
  },
  {
    key: "transportation",
    label: "Transportation",
    description: "Transport: see it and upload the transport sheets.",
    permissions: ["transport.view", "transport.upload"],
  },
  {
    key: "d2d_admin",
    label: "D2D admin",
    description: "Dealer to Dealer: see the deal book, upload it, add and edit deals.",
    // dashboard-d2d package (2026-12-04): d2d.upload_goodwill, d2d.upload_costs
    permissions: ["d2d.view", "d2d.upload", "d2d.edit", "d2d.upload_goodwill", "d2d.upload_costs"],
  },
  {
    key: "accounts_payable",
    label: "Accounts Payable",
    description: "Seller Payments: the cars we have not paid for yet, and setting the date the seller was paid. Payment Review: old recon jobs that need a look. Can open the Vehicles list and a car's page; cannot edit anything else.",
    permissions: ["paid_for.view", "vehicles.paid_for", "vehicles.view", "ap_report.view", "payment_review.review"],
  },
  {
    // 2026-12-31: the people who keep the book (a person is in one group, so the two jobs are one group)
    key: "admin_accounts_payable",
    label: "Admin + Accounts Payable",
    description: "Everything Full admin and Accounts Payable have, and may change a value that came from an app or the sheet, always with a reason. Types in commission payments and the day a dealer paid us. Does not open or close pay runs.",
    permissions: [...FULL_ADMIN_PERMISSIONS, "vehicles.change_auto_values", "ap_report.view", "payment_review.review", "payroll.payments", "dealers.payments"],
  },
];

export type Source = "tech_support" | "group" | "grant";
export interface Override {
  permission: string;
  effect: "grant" | "remove";
}

// What a person can do: their group's permissions + grants − removals. Tech Support: every allow permission,
// no limits, overrides ignored.
// locks (lib/accessLocks.ts): what only Tech Support may have, and what is off for everyone on this server.
export function effectivePermissions(groupKey: string, groupPerms: Iterable<string>, overrides: Override[], locks: { techOnly: Set<string>; off: Set<string> }): Map<string, Source> {
  const out = new Map<string, Source>();
  if (groupKey === TECH_SUPPORT) {
    for (const k of ALLOW_KEYS) if (!locks.off.has(k)) out.set(k, "tech_support");
    return out;
  }
  for (const k of groupPerms) if (PERMISSION_KEYS.has(k)) out.set(k, "group");
  for (const o of overrides) {
    if (!PERMISSION_KEYS.has(o.permission)) continue;
    if (o.effect === "grant" && !out.has(o.permission)) out.set(o.permission, "grant");
    if (o.effect === "remove") out.delete(o.permission);
  }
  for (const k of [...locks.techOnly, ...locks.off]) out.delete(k);
  return out;
}
