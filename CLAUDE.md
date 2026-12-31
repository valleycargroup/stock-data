# Stock Data — Handoff Notes

This file exists so a Claude Code session opened in this directory has full
context without re-deriving it. Written 2026-09-17 by a session working out of
`D:\websites\auction` that built this project from scratch this session.

## Keep the tab guide current (Michael, 2026-11-10)

`docs/stock-data-tab-guide.html` is the tab-by-tab guide for Darren and the admins: each tab's summary,
quick guide, and every feature Darren's version had marked Kept / Changed / Not built yet / Removed on
purpose, plus a dated **Change log** at the bottom. **Whenever a change affects what a tab does, update
the guide in the same piece of work:** fix the tab's section and its status rows, add a change-log row
(date, tab, change), and update "Last updated". Then republish it to the same shared page
(https://claude.ai/artifact/Qk2zHuq5QkfvJHcMhhdLLh, Artifact publish with that `url`). Write it for
non-technical readers.

**And the test plan** (Michael, 2026-11-10): every change a tester could see also gets its steps in
`apps/client/src/testing/testPlan.ts` (Testing tab, Tech Support only): where on screen, exactly what to click or
type, real example values one per line ("\n• "), labelled by column, no placeholders. Steps that need test data use
the scenarios in `apps/server/src/lib/testScenarios.ts`.

## What this project is

A new monorepo for "Stock Data" — the money side of a three-system
integration: CRM creates the vehicle → **Stock Data owns purchase/sale/
commissions** → Fleet Command owns recon/transport spend and pushes cost
lines back to Stock Data. See `README.md` in this repo for the full data
model rationale (VIN as join key, `vehicle_cost_line`/`vehicle_commission`
tables, idempotency keys for inter-service events).

Built explicitly modeled on the conventions of two sibling repos, also on
this machine: `D:\websites\auction` and `D:\websites\fleet-command` (a third
sibling, the CRM, is `vcg-crm`). Same monorepo shape (`apps/client` React+Vite,
`apps/server` Node/Express/TS/Knex/Postgres), same no-migrations
`ensureXTable()`/`ensureXColumns()` self-healing schema pattern, same
Docker Compose local-dev setup.

**Two deliberate improvements over the sibling repos** (see README for
detail): `apps/server/Dockerfile` is genuinely multi-stage (production build,
not a gap to fix later), and infra is meant to be defined as code from day
one rather than hand-provisioned.

## Who's who

- **Darren** — non-technical stakeholder, building the original app prototype
  himself using Claude. Not a developer — don't assume he knows Postgres,
  Docker, env vars, etc. Any note aimed at "his Claude" needs to be written
  as a directive for an AI, not as user-facing instructions.
- **Michael** (this machine's user) — does the actual infra/deployment work,
  reviews and integrates Darren's output into the company's real AWS setup.

## Current state (as of 2026-09-17)

- Full scaffold built AND verified end-to-end: `docker compose up --build`
  actually boots db+server+client, health check confirmed, all 6 tables
  present via `\dt`. Two real bugs were caught and fixed during this
  verification (documented in README/commit history): missing
  `package-lock.json` for `npm ci`, and `db/init.sql` needing to be flat
  (not nested under `db/schema/`) because `docker-entrypoint-initdb.d`
  doesn't scan subdirectories.
- Ports chosen to avoid collision with auction/fleet-command so all three
  (plus this one) can run simultaneously: server 3002, client 8083, db
  host-side 5436 (db internal is always 5432 — see `docker-compose.yml`
  comments for why `DB_PORT` and `DB_HOST_PORT` are split).
- `prototype/stockdataface0904.html` is Darren's real, actual prototype file
  (a 3,930-line single-file HTML/JS prototype he emailed) — copied in as
  reference/source-of-truth for business logic, not yet converted to the
  real app. **Superseded as the primary spec** by the two newer handoff
  packages found 2026-09-25 — see that section below — though this copy
  stays in the repo as-is.

### Update 2026-09-25 — React conversion: 11 of 12 tracked phases built and verified

The React/component conversion (matching auction/CRM/fleet-command's pattern —
**not** a single-file HTML app like Darren's prototype/handoff faces) went
from a placeholder scaffold to a working multi-tab app against real data in
one session. Full roadmap and per-phase build/verify notes live in Jira under
**[VB-811](https://vehiclebuyers.atlassian.net/browse/VB-811)** (parent) —
read the comments on each sub-task (VB-812 through VB-825) before touching
that area of the app; they document exactly what was built, what was
deliberately deferred, and why, in more detail than is worth duplicating here.

**Real data loaded**: the 17 Sept handoff package's `export-09-17/` CSVs are
imported into the dev Postgres db via one-off scripts in `apps/server/scripts/`
(pattern: read a CSV, match to `vehicle` by VIN or stock #, upsert) — 3,858
vehicles, ~20k cost lines (recon/transport), ~7,500 commission lines, plus
titles, driveway register, D2D deals, and bank/CFAS balances. One real
production endpoint also exists: `POST /api/vehicles/import` (multipart CSV
upload, used from the Vehicles page toolbar) for the main STOCK_DATA feed
specifically — the other ~23 feeds still rely on the one-off scripts, not a
real ingestion path (see VB-824).

**Built and verified** (all via `docker compose up --build` + curl + real
browser checks, not just typecheck): Vehicles CRUD, Dashboard (real GPU/gross
numbers, CVD-validated chart colors), Buyers & Sellers + Buy Center, Payroll
(real commission gates), Recon + Transport, Dealers + D2D, Titles + Driveway
+ Bank/CFAS accounts, Rules & Data Check (a verification tab that **caught
and fixed a real classifyChannel() bug** the same session it was built — see
VB-822), and real auth (login/JWT/bcrypt, gates every API route, `app_user`
table with the 8 Sept handoff's 5-role model as a CHECK constraint).

**Explicitly not done**: title/transport/D2D-deal edit endpoints (read-side
role gating is done as of VB-830 below, but nobody — not even full_admin —
has a write path for those fields yet), the pay calendar rollforward (open
business-rule question, not a code gap — see the correction under "Still
open" below), a real `payroll_run` write path, chargebacks/buybacks, and —
categorically different from everything else — production deployment
(VB-825, **On Hold**, needs Michael's own AWS account access; a
`.github/workflows/ci.yml` was added as safe local-file prep but nothing was
actually provisioned or deployed).

### Update 2026-09-29 — Row-level and role-based auth scoping (VB-829, VB-830)

Auth was authentication-only through VB-823 (any logged-in user saw
everything a full_admin would). Two sessions closed that gap for all five
roles:

- **VB-829** — wholesale_rep, the best-specified role: sees only vehicles
  they're attached to as buyer/seller (matched via `foldName()`, not a raw
  string compare — real name variants exist), own leaderboard/payroll row
  only, dashboard/buy-center blocked entirely, plus the doc's explicit
  universal single-vehicle VIN/stock# lookup carve-out
  (`GET /api/vehicles/lookup/:query`) returning restricted fields only.
- **VB-830** — re-read the 8 Sept handoff's Enforcement table and found the
  other three roles (admin_title, transportation, d2d_admin) are also fully
  specified, not blocked on "a real user to test against" as VB-829 assumed.
  Every route in `app.ts` is now gated to an explicit per-role allow-list.
  This also closed two real holes that predate both tickets: wholesale_rep
  could previously `POST`/`PUT` vehicles and hit bulk CSV import despite the
  doc's "**they cannot edit anything, at all**" — both are now full_admin-only.

Both verified via curl against real seeded accounts (`scripts/seed-users.js`
now seeds one dev user per role) — full matrix of every role × every route
group, not spot checks. **Gap surfaced, not fixed**: admin_title/
transportation/d2d_admin have no edit endpoints to actually use yet (see
"Explicitly not done" above) — this pair of tickets only gates *read* access
to the right feature area per role.

### Update 2026-09-29 (cont'd) — Title editing + D2D deal CRUD (VB-831)

Closed two of the three gaps VB-830 surfaced: admin_title can now actually
edit title fields (status, shipped/in-house dates, title number/state, plus
a new `title_notes` column — deliberately its own field, not the source
spreadsheet's shared/overwritten NOTES column the handoff doc flags as a
trap), and d2d_admin has full create/edit on `d2d_deal`. Both are schema-
enforced to their own field set server-side (zod strips anything else), not
just role-gated. Client nav and the post-login landing route are now
role-filtered too (`apps/client/src/lib/nav.ts`) — a real bug VB-830 created
by making every route role-gated while the nav still showed all 12 tabs to
everyone and always redirected to `/dashboard`, which 403s for four of the
five roles.

**Deliberately not built: transport field editing.** The handoff doc's own
integration section says Fleet Command owns recon and inbound/outbound
transport, pushed back as read-only-inbound once that integration (Phase C)
lands — building manual transport-edit UI now would be superseded work.

**Verification gap, unlike every other phase in this project**: this one was
checked via `tsc`/`tsc -b` (both clean) and curl against real seeded
accounts (role gate + schema field-stripping both confirmed working) but
**not** clicked through in an actual browser — no browser automation tool
was available in that session. Treat the UI as typecheck-verified, not
UI-verified, until someone (Claude with a browser tool, or Michael by hand)
actually exercises `/titles/:id` and `/d2d/new`+`/d2d/:id`.

### Update 2026-10-12 — Darren's 30 Sept file, first part; now on `hotfix/0.1.1`

Darren emailed a newer face on 2026-09-30 (`stock-data-face-09-30.html`, one
HTML file with the whole export embedded in its `PAYLOAD` variable; path and a
line-by-line comparison with the 17 Sept face are in
`D:\websites\claude-hub\handoffs\stock-data-integration-workflow.md`). **It is
now the newest statement of the business rules**, ahead of the 17 Sept pack.

- Built from it and committed on `hotfix/0.1.1` (branched from `main`, not
  pushed): buyback title matching (`apps/server/src/lib/vin.ts`), deposits
  shown apart from cash on hand on Accounts, and cost-line and Buy Center
  commission uploads that replace the previous upload instead of adding to it.
- Local data is the 30 Sept export (4,004 vehicles), loaded through the real
  upload endpoints.
- A local-only "sign in as" picker exists on the login page and sidebar
  (`routes/dev-login.route.ts` holds the rules; `DEV_LOGIN_ENABLED` must never
  be set outside local).
- Browser-checked on 2026-10-12 with no errors: Accounts, Recon, Transport,
  Titles, `/titles/:id`, `/d2d/new`, `/d2d/:id`. That closes the VB-831
  verification gap above for rendering; saving a D2D deal in a browser is
  still untested.
- **Gotcha:** the server container does not reload on a file change here
  (Windows bind mount); run `docker compose restart server` after editing
  server code, or the old code answers.
- **CFAS interest is built** (2026-10-12): `lib/cfasInterest.ts` is a
  rule-for-rule port of the face's `M.cfasInt`, with the `CFAS_FUNDED`,
  `CFAS_SETTLED` and `CFAS_CAPITAL` registers (`lib/ingestCfasFeeds.ts`) and
  the "cash moved and the cars do not explain it" check, shown on Accounts
  (`components/accounts/CfasInterestPanel.tsx`). On the 30 Sept export it
  equals the face to the cent ($6,114.23 for September; every daily row and
  all 14 cash movements). To re-check after a change, read the face's own
  ledger by opening the HTML in a headless browser and injecting a script tag
  that reads `M.cfasInt` (the page's variables are not visible to an isolated
  evaluate). The 30 Sept export has no `CFAS_CAPITAL` rows, so that register's
  upload and its effect on the check have only been typechecked.
- Not looked at from the 30 Sept file: the four `AUCTION_*` cost files in
  its manifest (item 7 in the hub handoff).

### Update 2026-10-12 (later) — first live feed: Fleet Command, on `feature/vb-811-fleet-command-feed`

Branched from `hotfix/0.1.1`. Its other half is `feature/vb-811-stock-data-feed`
in `D:\websites\fleet-command` (branched from that repo's `hotfix/1.0.30`).
Neither is pushed or deployed. Read the header of `lib/fleetCommandFeed.ts`
first: it holds the rules and Darren's own words.

- Fleet Command: `GET /api/integrations/stock-data/vehicles`, key in
  `x-stock-data-api-key` (`STOCK_DATA_API_KEY` there must equal
  `STOCKDATA_TO_FLEETCOMMAND_API_KEY` here; both local `.env` files have a
  matching generated key).
- Stock Data: pulls into `fleet_command_vehicle` (a copy, replaced each
  pull), logs each pull in `feed_run`, and shows it on the new Fleet Command
  page (full admin only). **A pull never changes the book.**
- Buybacks: detected from the feed plus the book's SALE PAID DATE, created
  by a button, or automatically only if `FLEET_COMMAND_AUTO_BUYBACK=true`.
  The whole rule is a working assumption Darren has not confirmed: see
  "Open questions" in the system reference doc.
- To run both locally: Stock Data as usual, and in fleet-command
  `docker compose up -d server` (port 5002). Stock Data's container reaches
  it at `http://host.docker.internal:5002`. After changing `.env` use
  `docker compose up -d --force-recreate server`; a plain restart does not
  re-read it.
- Verified on local data only (Fleet Command's local copy is old test data):
  744 vehicles pulled, and a rehearsed buyback and kick went through every
  state. Never run against real Fleet Command data.

### Update 2026-10-29 — third live feed: the Auction's sales, on `feature/vb-811-auction-feed`

Branched from `feature/vb-811-crm-feed`. Its other half is `feature/vb-811-stock-data-feed`
in `D:\websites\auction` (from `main`). Neither is pushed. Read the header of
`lib/auctionFeed.ts` first. **This is the first feed that writes the book** (Michael:
"stock data is the source of truth").

- Auction: `GET /api/integrations/stock-data/sales`, key in `x-stock-data-api-key`
  (`STOCK_DATA_API_KEY` there = `STOCKDATA_TO_AUCTION_API_KEY` here). Its own key and
  route; nothing shared with the MCP or CRM integrations. One row per vehicle (its
  Latest PO), with whether the sale still stands and whether it is our own car.
- Stock Data: copy in `auction_sale`; writes sale price (final + buy fee + transport
  when we move it), sale date, buy fee, and sold to (only when blank; the Auction's
  full name always goes in `vehicle.auction_buyer`). New `vehicle.buy_fee`, also read
  from the sheet's BUY FEE now.
- Who wins (`lib/vehicleChanges.ts`, tables `vehicle_field_source` and
  `vehicle_change`): a blank is filled, a value the feed set is kept up to date, a
  value from the sheet or a hand edit is never overwritten and is listed on the
  Auction page. Hand edits on `PUT /api/vehicles/:id` are recorded as the person's.
  The sheet upload keeps the same rule for the four sale fields (a blank cell never
  wipes a value; a hand edit stays).
- Checked locally with production's POs for 22-29 Sept (read through the MCP)
  against the 30 Sept book: 95 of 100 prices, 90 dates, 97 fees agree; the
  rehearsal (blank filled, Auction correction followed, hand edit kept, sheet
  upload) passed; the local database was restored afterwards. D2D sales are
  counted, not written. Kicks undone in the Auction are listed, not cleared.

### Update 2026-11-04 — the CRM and Fleet Command feeds write the book too, on `feature/vb-811-feeds-write-book`

Branched from `feature/vb-811-auction-feed`. Its other half is Fleet Command
`feature/vb-811-stock-data-feed` (one more commit: `outboundDeliveredDate` in the feed).
Neither is pushed. All three feeds now follow one rule, `feedMayWrite` in
`lib/vehicleChanges.ts`: a blank is filled, a value the same feed set is kept up to date,
a value from the sheet or a hand edit is never overwritten and is listed on the feed's page
with who owns it. Each page now shows what its feed wrote (latest 50).

- CRM (`lib/crmFeed.ts`), onto the car's original (non-BB) row: purchase price and stock
  number by the rule; purchase date **blank-fill only** (the CRM's date is the last time the
  car was set to Purchased). Never adds a car the book lacks (the 1,534 wait on Darren). A VIN
  purchased twice in the CRM is listed, not written.
- Fleet Command (`lib/fleetCommandFeed.ts`): `delivered_at` only, from the outbound
  delivered date, onto the current row; not when kicked since that delivery, on its way back,
  no sale in the book, delivered over 3 days before the sale, or two Fleet Command records for
  the VIN. `delivered_at` is a payroll gate. An older Fleet Command that does not send the date
  writes nothing.
- The sheet upload keeps the feeds' rule for all eight app fields now (sale price/date, sold to,
  buy fee, purchase price/date, stock #, delivered).
- Rehearsed against the local database with a mock CRM / Fleet Command (27 checks: fill, own
  correction, blank-only date, hand edit kept, sheet takes over, purchased twice, kicked, early
  delivery, sheet date listed, older Fleet Command); the database was restored afterwards
  (drop `vehicle_change` / `vehicle_field_source` before `pg_restore --clean`, or the restore
  half-fails on their foreign keys). Typechecked; the pages were not opened in a browser.

### Update 2026-11-04 (later) — pings ("something changed, pull me") and the pause switch

Same branch, `feature/vb-811-feeds-write-book`. Michael: "maybe both" (timer + instant), "focus locally first".

- **Pings** (`lib/feedPings.ts`, `routes/feed-ping.route.ts`): `POST /api/feeds/:source/changed`
  (crm | fleet_command | auction), no session, header `x-stock-data-api-key` = that app's own key
  into Stock Data: `CRM_TO_STOCKDATA_API_KEY`, `FLEETCOMMAND_TO_STOCKDATA_API_KEY`,
  `AUCTION_TO_STOCKDATA_API_KEY` (unset: 503). A ping carries no data; pings are gathered for
  `FEED_PING_DELAY_SECONDS` (default 30) into one pull. The timers stay on as the safety net.
  The senders are on each app's `feature/vb-811-stock-data-feed` (`STOCK_DATA_PING_URL`,
  `STOCK_DATA_PING_KEY`, off unless both set).
- **Pause switch** (`lib/feedPause.ts`, table `feed_setting`): Pause sync / Resume sync on each
  feed page (full admin). While paused no pull runs from the button, timer or a ping, and Fleet
  Command buyback records cannot be created. Instant, no restart.
- **Each app's own switch**: `STOCK_DATA_SYNC_ENABLED=false` in its `.env` closes its feed (503)
  and stops its pings, whatever keys are set; needs a restart.
- Checked: 11-check rehearsal (keys, 3 pings → 1 pull, pause blocks pings and Pull now, resume)
  on the local DB with a mock CRM; DB restored (drop `feed_setting` too before restoring).
  Each app's sender has unit tests. Not run with all four apps together, not in a browser.

### Update 2026-11-18 — the apps win over the spreadsheet (Michael: "should come from this app or Fleet Command")

Same branch. The feed rule above ("a value from the sheet is never overwritten") is REVERSED. Order, highest first
(header of `lib/vehicleChanges.ts`): a person's edit in Stock Data → the app that owns the field (Auction: sale
price / date / buy fee / sold to; CRM: purchase price; Fleet Command: delivered date, recon and transport
costs) → the spreadsheet upload (fills what the apps lack). Exception: the CRM's purchase date stays blank-only and
the sheet's date beats it. Recon / transport: where Fleet Command sends a car's lines of a kind, the sheet's lines
of that kind move to `vehicle_cost_line_set_aside` (not counted, never deleted, put back if Fleet Command stops
sending them; `lib/fleetCommandCosts.ts`, `lib/ingestCostLines.ts`). Switch: Settings > Connections "The apps win over
the spreadsheet" (`appsBeatSheet`, on by default; off = the old rule, set-aside lines put back on the next pull).
Rehearsed in a rolled-back transaction (22 checks). Test data: TAOWN002's $19,000 is now a hand edit.

**VIN first, stock number as the backup** (Michael, same day): every match is by VIN. The three sheets with no VIN
column (recon / transport `ingestCostLines.ts`, Buy Center commission `ingestBuyCenterComm.ts`) use `carMatcher()` in
`lib/vin.ts`: a VIN column if the file has one, else the stock number (cleaned, Dallas "D" dropped), else the VIN's
last 8; ambiguous = unmatched, never guessed. The CRM's stock number is blank-fill only (`BLANK_ONLY` in crmFeed.ts).
Production read-only 2026-11-18: CRM 27 of 33,159 stock numbers not the VIN's last 8; Auction 558 of 3,001 end in "D".
Michael is asking Darren to add a VIN column to those sheets. Rehearsal: 13 checks, rolled back.

## The prototype review and fixes

A full review of `prototype/stockdataface0904.html` against Darren's original
handoff doc's business rules found several gaps. Two narrow, conservative
fixes have been made directly to that file so far, each logged as a Jira
task with full diff/rationale/what-was-NOT-changed, per a standing rule from
Michael: **any edit to Darren's prototype file must be logged as a Jira task
for his review — never just silently changed.**

1. **Pack rule check** — [VB-799](https://vehiclebuyers.atlassian.net/browse/VB-799).
   Added a verification check that flags when a vehicle's `PACK` value
   doesn't match the location-based rule. Deliberately did NOT overwrite
   `v.pack` itself — it's load-bearing in the already-verified TOTAL COST
   reconciliation.
   **Correction (2026-09-25): the rule as stated in this ticket was wrong.**
   The real rule, confirmed by both the 8 Sept and 17 Sept handoff packages
   (see "Newer handoff packages found" below), is **$250 Phoenix wholesale,
   $350 everywhere else, never (= $0) on D2D** — not "Phoenix/Dallas
   otherwise, $0 elsewhere" as VB-799 says. The Phase 1 React port's
   `apps/client/src/utils/packRule.ts` has been fixed to the correct rule;
   VB-799 itself has not been corrected in Jira yet.
2. **Buy Center commission rate-card check** — [VB-800](https://vehiclebuyers.atlassian.net/browse/VB-800).
   BC commission is currently entirely manual (typed in by hand, no
   computation). Added two narrow checks: flag any BC commission amount not
   in the known 8-value rate card, and verify the one fully-specified
   2-person/$300-pool pattern splits 200/100. Deliberately did NOT attempt
   to compute actual commission or invent a booker/buyer role field — no
   such field exists in the source data, and 4 of the 8 rate-card values
   ($75/$125/$225/$500) have no documented trigger. Two open questions for
   Darren are in the ticket.

Both edits were syntax-verified via extracting the embedded `<script>` block
and running `node --check` on it (no headless browser available in that
session to do a full runtime check).

**Still open / not yet addressed from that review:**
- Pay-calendar doesn't roll forward past weekends/holidays (`semiOnOrAfter()`
  in the prototype). **Correction (2026-09-29): checked the 17 Sept handoff's
  actual source (`part4c_payroll.js`), not just its README — its
  `semiOnOrAfter()`/`bwOnOrAfter()` functions are byte-identical to the
  prototype's.** Neither handoff package documents what "rolls forward"
  should mean (nearest weekday before or after, which bank-holiday calendar)
  — this is a genuine open business-rule question for Darren, not something
  to implement from either package as-is.
- Shared stock-number first-write-wins cost-line misattribution bug
  (`byStock` in the prototype). **Resolved as a spec question** by the 17
  Sept handoff: match on full VIN, never stock number, and where a VIN
  repeats (buyback / repurchase) take the most current row — latest ENTER
  DATE, tie-broken on row index. `STOCK #` is documented there as literally
  "the last 8 characters of the VIN" — not an independent key. Still needs
  implementing in our schema/ingestion once that's built.
- The real, non-empty version of Darren's `StockDataHandoff.zip` — **found**,
  see "Newer handoff packages found" below. Two packages, both fuller and
  more authoritative than `prototype/stockdataface0904.html`.

## Newer handoff packages found (2026-09-25) — read these before touching business logic

The original `prototype/stockdataface0904.html` in this repo is a single-file
HTML reporting mockup Darren built himself — it was always meant as a
**specification by example**, never as something to run in production or
adopt as-is. **The React/Express/Postgres conversion is still the only target
architecture — these packages do not change that.** What they change is how
much of the spec we actually had. Two much fuller packages than the copy in
this repo were found in local Spark Desktop mail cache (not committed to this
repo — read them from their original locations, do not copy the multi-MB
HTML faces into the repo):

1. **8 September pack** —
   `C:\Users\Michael\AppData\Local\Spark Desktop\core-data\cache\messagesData\3\227953\StockDataHandoff\Stock-Data-Handoff\`
   (`HANDOFF-FOR-MIKE.md`, `START-HERE.txt`, `stock-data-face-09-04.html`).
   Defines the **roles/permissions model** in detail (5 roles: full admin,
   wholesale buyer/seller, admin title, transportation, D2D admin — scoped
   server-side, not client-filtered), the money rules, and a long list of
   data traps (buyback VIN mutation, `CFAS PMT` is a date not an amount,
   `NOTES` is overwritten not appended and shared by four departments, etc.).
2. **17 September pack (newer, supersedes the 8th where they differ)** —
   `C:\Users\Michael\AppData\Local\Spark Desktop\core-data\cache\messagesData\3\229499\stock-data-handoff-2026-09-17-EMAILSAFE\`
   (`README.md`, `UNPACK-ME-FIRST.md`, `faces/`, `export-09-17/`, `source/`).
   Files were renamed `.txt`-suffixed for Gmail delivery — see
   `UNPACK-ME-FIRST.md` for the one-line rename command before opening
   anything under `faces/` or `source/`. This is a **real build system**
   (`source/build_all.py`), not just a mockup: it has a genuine data model
   (24 feeds, not 9 CSVs — see its README section 5, "feed authority", for
   the rule that a side feed fills blanks but never overwrites a keyed
   value), a 15-tab face (vs. the 11 tabs in our older prototype copy), and
   two independent-verification scripts (`reconcile.js`,
   `verify_tabs.js`) worth reading as a model for how *our* build should
   verify itself. Corrects VB-799's pack rule (see above). Full of exact
   quotes from Darren that resolve ambiguities the original prototype left
   open — e.g. the buyback-vs-kick chargeback distinction, CFAS interest
   base rules, and the "book closes a row, a register only raises one" feed
   precedence rule.

**Not yet done, flagged for a future session:** neither package's business
rules beyond the pack-rule fix have been reconciled against Phase 1's
Vehicles vertical slice or against the older prototype review (VB-799/
VB-800). The BC commission rate-card check (VB-800) in particular should be
re-checked against the 17 Sept package before anyone trusts it further.

## Conventions carried over from the sibling repos (apply here too)

- No migrations — self-healing `ensureXTable()`/`ensureXColumns()` pattern.
- Hotfix/feature work: commit to the current branch; never merge or push
  without being explicitly asked — the user does that themselves.
- Jira: cloudId `vehiclebuyers.atlassian.net`, project key `VB` ("Vehicle
  Buyers"). Any task sourced from something Darren reported gets the label
  `darren` — "so it carries more weight."
- Prod (on the sibling repos) is read-only — SELECT only, never write/alter.
  Applies here too once this has a real deployed environment.
- Don't propose anonymizing/scrubbing a user's identity from historical
  records as a "delete" workaround — users with real transaction history
  stay archived permanently. (Carried over from a auction-repo incident;
  relevant if Stock Data ever needs its own user-deletion handling.)

## Where the rest of the context lives

The session that built this had much deeper history (email searches, prior
security fixes on `auction`'s `hotfix/1.2.32` branch, Postman collection
work, etc.) that isn't reproduced here because it isn't relevant to Stock
Data specifically. If something referenced above needs more detail than
this file has, the Jira tickets (VB-799, VB-800, and the review that
preceded them) are the durable record — ask Michael rather than guessing.
