# Stock Data — System Reference & Integration Plan

*Written 25 September 2026. A live doc — update this alongside the code as
features land or the integration plan changes. Also published as an
[Artifact](https://claude.ai/artifact/Cv3BbzRCySPi4qtdkkGjPf) with the same
content in a more visual form; that link may drift out of date faster than
this file, since this file is the one that gets edited in normal PR review.*

Full per-feature build notes (what was verified, what was deliberately
deferred, and why) live in Jira under
[VB-811](https://vehiclebuyers.atlassian.net/browse/VB-811) — this doc is
the durable summary, not a replacement for those tickets.

---

## Part 1 — Every feature, what it does, what it's built on

All twelve report tabs plus auth and data import. Every one is verified
against Darren's real 17 Sept data export — 3,858 vehicles, not sample rows.

| Feature | Status | What it does | Built on |
|---|---|---|---|
| **Vehicles** | Live | List (search/filter/paginate), detail view with every cost line and commission attached to a VIN, create/edit form with a live pack-rule warning. | `vehicle`, `vehicle_cost_line`, `vehicle_commission` |
| **Dashboard** | Live | Year-over-year KPI tiles (units, revenue, gross, GPU), channel mix, month-by-month GPU chart, unsold inventory at cost. GROSS/GPU include real recon + transport spend, not just purchase price. | Computed from `vehicle` + `vehicle_cost_line` |
| **Buyers & Sellers** | Live | Leaderboard of every wholesale rep by units and commission, per-rep drill-down. | `vehicle_commission` (wholesale_buyer / wholesale_seller) |
| **Buy Center** | Live | BC commission lines grouped by person, per-person drill-down. Entry is still manual — no hand-entry form yet. | `vehicle_commission` (bc_buyer) |
| **Payroll** | Partial | Real earned/paid/due/waiting per person against the actual commission gates (wholesale: delivered + dealer paid; BC: we paid for the car). | Gap: no pay-calendar rollforward, no payroll-run write path |
| **Recon** | Live | Total PDI/retail-PDI spend, top vendors, 20 heaviest cars — lands within a few percent of the handoff doc's own quoted figure. | `vehicle_cost_line` (pdi / retail_pdi) |
| **Transport** | Live | Inbound/outbound/kicked spend, each broken down by Phoenix vs. Dallas vs. other. | `vehicle_cost_line` (transport_in / transport_out) |
| **Dealers** | Live | Every dealer owed money on a sold car, with a "fully exposed" flag (car delivered AND title gone). | `vehicle.sold_to`, `dealer_paid_at`, `delivered_at` |
| **Dealer to Dealer** | Partial | The D2D deal book — a genuinely separate set of vehicles. Fees/goodwill shown; the 10%-per-side commission split not computed yet. | `d2d_deal` (new table) |
| **Titles** | Live | Title state across the book (shipped/in-house/owed) plus the driveway chase list, reconciled under "the book outranks the register." | `vehicle` (title_*), `driveway_register` (new) |
| **Accounts** | Partial | Bank account reference list + latest CFAS balance per account. 13%-annual interest calc not computed yet. | `bank_account`, `cfas_balance` (new) |
| **Rules & Data Check** | Live | Re-verifies money rules against an independent reading of the source data — caught a real fleet-classification bug live. | Compares computed values vs. `source_total_cost`/`gross`/`net` |
| **Auth** | Partial | Real login, JWT sessions, five-role model matching Darren's spec. **Every route is now role-gated** (VB-829, VB-830) per the handoff doc's Enforcement table: wholesale_rep is row-scoped (own vehicles/leaderboard/payroll row, universal VIN/stock# lookup carve-out, no writes at all); admin_title → titles+driveway only; transportation → transport only; d2d_admin → d2d only; dashboard/buy-center/recon/dealers/accounts/rules are full_admin-only (no other role is named against them in the doc). **Gap:** no actual edit UI/endpoints exist yet for title/transport/D2D-deal fields, for any role including full_admin — the doc's language for those three roles is fundamentally about editing, and only read-side gating is built so far. Also unmodeled: the doc's separate "payroll requires its own permission on top of full admin" switch. | `app_user` (`staff_id` now read, not just stored). |

---

## Part 2 — How data moves through the app today

Everything upstream of the `vehicle` table is currently a person running a
script against a downloaded CSV. That's the gap Part 3 exists to close.

```mermaid
flowchart LR
    csv["Darren's CSV export<br/>(24 feeds, emailed)"]
    scripts["apps/server/scripts/*.js<br/>one-off import scripts"]
    upload["POST /api/vehicles/import<br/>(the one real endpoint)"]
    db[("Postgres<br/>vehicle · cost_line · commission")]
    reports["11 report tabs<br/>Dashboard → Rules & Data Check"]

    csv --> scripts --> db
    csv -.->|manual upload| upload --> db
    db --> reports
    reports -->|Rules tab compares| db
```

---

## Part 3 — Making Stock Data the parent system

The target architecture was decided before this build started — it's in
this repo's own `README.md` and in Darren's 17 September handoff doc. Stock
Data owns the vehicle and all the money. The CRM creates it. Fleet Command
handles the physical side and reports spend back. The Auction platform is
where wholesale cars actually sell. None of the three talk to Stock Data
automatically yet — that's the whole gap this plan closes.

```mermaid
flowchart TB
    CRM["CRM<br/>(vcg-crm)"]
    SD["Stock Data<br/>owns the vehicle + all the money"]
    FC["Fleet Command<br/>recon · transport · recon-complete"]
    AUC["Auction platform<br/>wholesale sales · arbitration"]

    CRM -->|"vehicle.purchased<br/>(closer marks it bought)"| SD
    SD -->|"vehicle created<br/>(no customer PII)"| FC
    FC -->|"recon.line, transport.line,<br/>recon.complete"| SD
    AUC -->|"vehicle.sold<br/>arbitration.note"| SD
    SD -.->|"notes"| AUC
```

> **Not starting from zero.** The schema already has three of the four
> pieces this needs: an `idempotency_key` table with a unique constraint on
> `(source_system, event_type, idempotency_key)`, a `source_event_id` column
> on `vehicle_cost_line` for exactly this purpose, and two reserved-but-empty
> API key slots in `.env` — `CRM_TO_STOCKDATA_API_KEY` and
> `STOCKDATA_TO_FLEETCOMMAND_API_KEY`. Whoever scaffolded this repo on 17
> September already planned for this.

### The event contract

| Direction | Event | Carries | Auth key |
|---|---|---|---|
| CRM → Stock Data | `vehicle.purchased` | VIN, purchase price/date, location, buyer, customer | `CRM_TO_STOCKDATA_API_KEY` (reserved) |
| Stock Data → Fleet Command | `vehicle.created` | VIN, stock #, purchase price, location — **no customer PII** | `STOCKDATA_TO_FLEETCOMMAND_API_KEY` (reserved) |
| Fleet Command → Stock Data | `recon.line.added` | VIN, amount, vendor, invoice #, date | `FLEETCOMMAND_TO_STOCKDATA_API_KEY` (not yet reserved) |
| Fleet Command → Stock Data | `transport.line.added` | VIN, direction, amount, vendor, date | same key as above |
| Fleet Command → Stock Data | `recon.complete` | VIN, completed-at date | same key as above |
| Auction → Stock Data | `vehicle.sold` | VIN, sale price, sold_to (dealer), sale date, buy fee | `AUCTION_TO_STOCKDATA_API_KEY` (not yet reserved) |
| Auction ↔ Stock Data | `arbitration.note.added` | VIN, note text, author, timestamp | same key, both directions |

---

## Part 4 — Build order

Sequenced the same way the report tabs were — one real slice at a time,
each independently verifiable before moving to the next.

### A — CRM → Stock Data: real vehicle creation
- Build `POST /api/events/crm`, gated by the already-reserved `CRM_TO_STOCKDATA_API_KEY` header.
- On receipt, check `idempotency_key` first; if new, upsert `vehicle` by VIN and `customer` if contact info is present.
- Replaces the manual "Add Vehicle" form and CSV import as the live path — those stay for backfill and dev seeding.
- Verify the same way every phase this session was verified: curl the endpoint with a real payload, confirm the row lands, confirm a duplicate event is a no-op.

### B — Stock Data → Fleet Command: push on creation
- Build an outbound call fired whenever a vehicle is created (by Phase A, or the existing manual paths), using `STOCKDATA_TO_FLEETCOMMAND_API_KEY`.
- Payload is intentionally thin — VIN, stock #, purchase price, location. **Never** the `customer` table's contents; that's an explicit non-negotiable from the handoff doc, not a style preference.
- Needs a matching inbound endpoint on Fleet Command's side — a two-repo change, not a Stock Data–only one.

### C — Fleet Command → Stock Data: cost lines, read-only
- Build `POST /api/events/fleet-command`, a new inbound key (`FLEETCOMMAND_TO_STOCKDATA_API_KEY`) that doesn't exist in `.env` yet.
- Writes into `vehicle_cost_line` with `source_event_id` set to Fleet Command's own event id — the column exists for exactly this.
- `recon.complete` needs a new `vehicle.recon_complete_at` column — the 17 Sept handoff calls this "the single highest-value integration item," since Stock Data currently has to guess recon status from dollars spent instead of a real flag.
- Also worth pulling in: the five fields the handoff doc says Fleet Command has and Stock Data doesn't (ETA date, carrier company, transport mode, driveway street address) as read-only-inbound columns, same pattern as the rest.

### D — Auction → Stock Data: sale events
- Build `POST /api/events/auction`, a new key (`AUCTION_TO_STOCKDATA_API_KEY`).
- **Schema gap**: `idempotency_key.source_system`'s CHECK constraint currently only allows `crm` and `fleet_command` — needs `auction` added before this phase can start.
- Writes `sale_price`, `sold_to`, `sale_date` on the matching `vehicle` row, replacing what's currently backfilled from CSV.

### E — Notes, both directions — lowest priority
- The handoff doc's "notes flow to both" is the least specified part of the contract — no shared notes model exists in either repo yet.
- Worth scoping as its own small project once A–D are live and there's a real sense of how often arbitration actually touches Stock Data's numbers.

---

## Part 5 — Migration log: original logic vs. what got built

Every time the React/Postgres implementation's business logic diverged from
Darren's original prototype or handoff docs, it's logged here — not just in
Jira — so the full list is in one place instead of scattered across ticket
comments.

| Area | Original said | What's actually built | Status |
|---|---|---|---|
| Pack rule | VB-799: "$250 Phoenix wholesale, $350 Phoenix/Dallas otherwise, $0 elsewhere" | $250 Phoenix wholesale, $350 everywhere else, $0 on D2D — confirmed by both the 8 Sept and 17 Sept handoff packages | **Corrected** ([VB-813](https://vehiclebuyers.atlassian.net/browse/VB-813)). VB-799 itself still states the old rule in Jira. |
| Fleet/channel classification | Prototype's import logic checked "FROM contains BUY CENTER" before checking the fleet-account list | Fleet-account check now runs first, matching the documented rule order | **Corrected** ([VB-822](https://vehiclebuyers.atlassian.net/browse/VB-822)) — caught by the Rules & Data Check tab the same session it was built. BC fleet count went from 2 → 305 vehicles once fixed. |
| Shared stock-number matching | Prototype's `byStock` lookup was first-write-wins on a non-unique key | Match on full VIN; on a repeat VIN, take the most current row by ENTER DATE | **Already correctly implemented** — confirmed via [VB-814](https://vehiclebuyers.atlassian.net/browse/VB-814): `scripts/import-stock-data.js` and `src/lib/ingestStockData.ts` have done exactly this since Phase 1. VB-814's own ticket description was wrong to flag it as unimplemented. |
| BC commission rate card | VB-800: an 8-value rate card, 4 values with no documented trigger | No equivalent exists in the 17 Sept handoff's real build at all — BC commission is pure manual entry (person + amount), no rate-card validation anywhere in `part2_engine.js` or `part5_checks.js` | **VB-800 superseded, not confirmed** ([VB-814](https://vehiclebuyers.atlassian.net/browse/VB-814)). The rate-card check was the earlier prototype-only review inventing structure the real system doesn't have. Not worth pursuing further. |
| BC leaderboard — James Onken | Not addressed by any prior review | Darren's own source comment: *"leave him out — an override, not a buyer. Sits on 98% of BC cars."* `BC_EXCLUDE` in the 17 Sept source excludes him from the board while still counting his dollars in data checks | **Ported** ([VB-814](https://vehiclebuyers.atlassian.net/browse/VB-814)) — `apps/server/src/lib/nameFold.ts`, applied in `buy-center.route.ts` only (not Payroll — see the file's own comment on why). Buy Center leaderboard previously showed him as the dominant earner (905 lines, $46,875) purely from the override role, not real commission. Browser verification caught a second raw variant, `"JAMES  ONKEN"` (double space), that slipped past the first exact-match fix — `foldName()` now collapses internal whitespace too, not just leading/trailing. |
| Name-string variants | Not addressed by any prior review | The 17 Sept source's `NAME_FOLD` table (8 known variants: NICOLE→NICOLE LOMBARDO, STACEY→STACEY KUSHNIRUK, etc.) | **Ported** ([VB-814](https://vehiclebuyers.atlassian.net/browse/VB-814)) — same `nameFold.ts`, applied in `reps.route.ts`, `buy-center.route.ts`, and `payroll.route.ts`. |
| Pay calendar | Prototype's `semiOnOrAfter()` doesn't roll forward past weekends/holidays | Not built at all yet — Payroll shows gate status, not payable dates | **Open.** Real rule is documented (wholesale semi-monthly 1st/15th; BC/retail biweekly Wed–Tue paid Friday) but not implemented. |

---

## Part 6 — Deploying to AWS: the pattern auction and fleet-command already use

Reviewed both sibling repos' actual production setup on 29 September 2026.
They use the **same architecture**, not just similar conventions — this is
what Stock Data should replicate, not redesign.

```mermaid
flowchart TB
    subgraph CI["GitHub Actions — production.yml, on push to main"]
        build["Build Vite frontend"]
        rsync["rsync repo to EC2"]
        compose["docker compose -f docker-compose.prod.yml up -d --build"]
        migrate["Run schema script (idempotent, IF NOT EXISTS)"]
        s3sync["aws s3 sync dist/ → S3"]
        invalidate["CloudFront invalidation"]
    end

    S3["S3 bucket<br/>(private, CloudFront OAI only)"]
    CF["CloudFront<br/>custom domain via Route53"]
    ALB["ALB<br/>HTTPS, ACM cert"]
    EC2["EC2 instance<br/>(t4g.medium, Docker Compose)"]
    RDS[("Aurora PostgreSQL<br/>Serverless v2, 0.5–8 ACU")]

    build --> s3sync --> S3
    s3sync --> invalidate
    rsync --> compose --> EC2
    compose --> migrate
    CF -->|"/*"| S3
    CF -->|"/api/*, /ws"| ALB --> EC2
    EC2 --> RDS
```

**Per repo:**
- **Frontend**: Vite build uploaded straight to a private S3 bucket, served through CloudFront (an Origin Access Identity, not a public bucket). CloudFront routes `/api/*` and `/ws` to the backend's ALB as a second origin, everything else to S3. `404`/`403` both map back to `index.html` (SPA routing).
- **Backend**: a single EC2 instance (`t4g.medium`, ARM/Graviton) running `docker compose -f docker-compose.prod.yml up -d --build` — **not** ECS/Fargate, just plain EC2 with Docker Compose, deployed by GitHub Actions SSHing in and rsyncing the repo over. An ALB sits in front with the real TLS cert, health-checking `/health`.
- **Database**: Aurora PostgreSQL Serverless v2 (0.5–8 ACU scaling), `PubliclyAccessible: true`, deletion protection on, 14-day backups, master password pulled from SSM Parameter Store at deploy time — never hardcoded in the template.
- **Infra as code**: AWS SAM (`template.yml` + `samconfig.toml`), with a dev/staging/prod split via a SAM `Environment` parameter and per-environment VPC/subnet mappings. This is applied by hand (`sam deploy`) when infrastructure changes — it is a **separate step** from the app-deploy CI pipeline, not run on every push.
- **CI/CD**: one GitHub Actions workflow per environment, triggered on push to `main`. It validates required secrets exist, writes a `.env` file on the EC2 box from GitHub repo secrets, redeploys the Docker Compose stack, **runs a schema script** (fleet-command's `createTables.js` — every statement `IF NOT EXISTS`, safe to re-run, same self-healing philosophy as this repo's `ensureXTable()`/`ensureXColumns()` pattern, just invoked once as an explicit step instead of lazily per-route), then builds and ships the frontend to S3 with a CloudFront invalidation.
- **Secrets**: GitHub repository secrets, not AWS Secrets Manager — DB credentials, S3 bucket names, the CloudFront distribution ID, the EC2 SSH key, and AWS access keys scoped to S3/CloudFront operations for the CI runner.

### What Stock Data needs to stand this up

Stock Data's own app doesn't currently handle file uploads (no vehicle photo/document storage like auction and fleet-command have), so its template can skip the image/files S3 buckets both siblings carry — start leaner and add them only if a real feature needs them.

- [ ] `template.yml` + `samconfig.toml` — website S3 bucket + CloudFront, ALB + EC2 + security groups, Aurora PostgreSQL Serverless v2, Route53 records. Copy fleet-command's shape; drop `ImageBucket`/`FilesBucket` and their OAIs/policies unless a file-upload feature lands first.
- [x] `docker-compose.prod.yml` — already exists at the repo root, and it's better than both siblings' version: it uses the genuinely multi-stage `Dockerfile`'s `production` target and runs the compiled `dist/server.js` directly, instead of `npm ci && npm run build && npm run start` inside the running container the way auction and fleet-command do it. Nothing to change here.
- [ ] `.github/workflows/production.yml` — same shape as fleet-command's: validate secrets → SSH → rsync → write `.env` from secrets → `docker compose up -d --build` → run a schema-apply script → build frontend → `aws s3 sync` → CloudFront invalidation.
- [ ] **A schema-apply script**, Stock Data's equivalent of `createTables.js` — right now every `ensureXTable()`/`ensureXColumns()` in `apps/server/src/lib/schema.ts` only runs lazily, the first time its route is hit. Production needs these applied explicitly at deploy time, not on whichever request happens to land first.
- [ ] A real Postgres instance — Aurora Serverless v2, same as both siblings — replacing the local Docker Compose `db` service.
- [ ] Domain + Route53 hosted zone for Stock Data specifically (both siblings each have their own apex domain; Stock Data needs its own, not a subdomain grafted onto the wrong app).
- [ ] The GitHub repository secrets both workflows validate for: DB credentials, `VITE_API_BASE_URL`, S3 bucket name, CloudFront distribution ID, EC2 SSH host + private key, AWS access key/secret for the CI runner, plus Stock Data's own `JWT_SECRET` and the inter-service API keys from Part 3's event contract.

This still needs your AWS account access and a decision on the domain before any of it can actually be provisioned — see [VB-825](https://vehiclebuyers.atlassian.net/browse/VB-825), On Hold for exactly that reason. What's above is the concrete shape to build toward once that's unblocked, not a proposal to design from scratch.

---

## Also true — what has to happen before any of this is real

- **Auth read-side scoping is done for all five roles (VB-829, VB-830); write-side is not.** No edit endpoints exist yet for title fields, transport fields, or D2D deal fields — building those (plus their client-side forms) is real remaining work, not just a gating pass, and belongs before or alongside Phase C.
- **This repo has no deployed environment.** Every endpoint above is easy to build locally and means nothing until Stock Data, Fleet Command, the CRM, and Auction can all reach each other over a real network. Part 6 has the concrete shape (same S3/CloudFront/EC2/Aurora pattern auction and fleet-command already run) — it's blocked on AWS account access, not on a missing design (see [VB-825](https://vehiclebuyers.atlassian.net/browse/VB-825), currently On Hold).
- **No repo owns the "auction" side of this contract yet.** Phases B and D both need a matching change in a different codebase — this plan only covers Stock Data's half.

## Open questions

- **Sequencing.** Does Phase A (CRM) or Phase C (Fleet Command recon-complete) matter more first? The handoff doc calls recon-complete the single highest-value item, but CRM is the one that stops Stock Data needing a manual "Add Vehicle" click at all.
- **Who owns the cross-repo work?** Phases B and D need changes in Fleet Command and Auction respectively — worth deciding whether that's the same engineering effort or two separate ones on two different timelines.
- **Title/transport/D2D edit capability priority.** Build the actual edit endpoints + forms for admin_title/transportation/d2d_admin now, before any external system can write to Stock Data, or treat it as a parallel track once real users in those roles actually need to edit something?
