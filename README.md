# Stock Data — Monorepo

Owns purchase, sale, and commission math for every vehicle — the money side of the
three-system integration described in the developer handoff doc (CRM creates the
vehicle → Stock Data owns purchase/sale/commissions → Fleet Command owns recon/transport
spend and pushes cost lines back to Stock Data).

This repo follows the same structure and deploy pattern already used by the sibling
`auction` and `fleet-command` repos, with two deliberate differences noted below.

## Repo layout

- `apps/client` — React + Vite frontend.
- `apps/server` — Node/Express + TypeScript + Knex backend, Postgres only.
- `db/init.sql` — starting schema, using the same self-healing
  `ensureXTable()`/`ensureXColumns()` pattern as `auction`/`fleet-command` (no migration
  framework — see that repo's `feedback_schema_ensuretable_pattern` convention).

## What's already modeled

Straight from the handoff doc's target model:

- `vehicle` — the parent record. **VIN is the real join key**, not stock # — the
  handoff doc found 83 broken-format stock numbers and 58 reused as shared buckets
  across the CRM exports, so stock # is display-only here.
- `vehicle_cost_line` — one shape for every cost type (recon, transport in/out, buy
  center commission, etc.) via a `cost_type` enum, instead of the nine separate cost
  exports the source data currently comes from.
- `vehicle_commission` — one table for all four commission kinds (booker, BC buyer,
  wholesale buyer/seller, D2D rep).
- `payment` — the check/ACH/wire batch that cost lines and commissions hang off (a
  single check can cover many lines — the handoff doc found one covering 141).
- `customer` — the one genuinely regulated table here (BC Regular/Driveway capture a
  real person's name/email/cell). Not yet encrypted/access-controlled at the schema
  level — that's real infrastructure work for whoever deploys this, tracked
  separately, not assumed done just because the column exists.
- An `idempotency_keys` table + a unique key on `(source_system, event_type,
  idempotency_key)` on the event-driven tables, per the handoff doc's own integration
  rule: a retried event must not double-apply.

## Deploy (written 2026-12-10, nothing created in AWS yet)

Stock Data has its own stack, like Fleet Command (not part of the CRM / Auction / Fleet
Command templates): `template.yml` + `samconfig.toml` here, and the deploy
`.github/workflows/production.yml` (run by hand from main). `sam validate --lint` and
actionlint pass. Read the top of each file for what differs from Fleet Command and why.

Order for the first release:
1. Choose the website and API names (in an existing hosted zone), request the two ACM
   certificates (us-east-1 for CloudFront, us-east-2 for the load balancer), create the EC2
   key pair `prod-stockdata-key-pair` and the SSM SecureString `/prod/stockdata/db/password`
   (us-east-2), and put the names / zone / certificate ARNs in `samconfig.toml`.
2. `sam deploy --config-env prod` (asks before it changes anything).
3. Add the GitHub secrets listed at the top of `production.yml` (most come from the stack's
   outputs), then run the workflow on main.
4. Make the first sign-in on the server (a new database has nobody):
   `sudo docker compose -f docker-compose.prod.yml exec server node dist/src/cli/createFirstUser.js you@example.com "Your Name"`
   (prints a temporary password, refuses once a Tech Support sign-in exists). Everyone else
   is added in Settings > Users.
5. Load Darren's sheets through the app's own Import buttons, then turn the feeds on (their
   addresses and keys are GitHub secrets; each feed stays off while its address is empty).
   The CRM side needs `STOCK_DATA_PING_URL` / `STOCK_DATA_PING_KEY` in its prod `.env`;
   Fleet Command and the Auction their `STOCK_DATA_API_KEY` and ping settings.

A new, empty database works: the server makes every table at start
(`apps/server/src/lib/ensureAllSchema.ts`) after `db/init.sql`, which the deploy applies. On
the deployed server the database connection is encrypted and checked against Amazon's
certificates (`DB_SSL`, `src/lib/db.ts`; the bundle is added in the Dockerfile).

The original plan this follows:
- CI-validated secrets → rsync+SSH → `docker compose up -d --build` on EC2 for the
  backend (matching `auction`).
- CI-built Vite frontend → S3 sync + CloudFront invalidation for the client.
- **Difference from `auction`/`fleet-command`:** both of those ship a dev-only
  Dockerfile and build TypeScript inside the container at every deploy. This repo's
  `apps/server/Dockerfile` is multi-stage from the start (a `builder` stage that
  compiles, a slim final stage that only has the compiled output + prod
  dependencies) — a real production build, not a gap to fix later.
- **Difference from `auction`:** infrastructure should be defined as code
  (SAM/CloudFormation, matching `fleet-command`'s `template.yml`) from day one,
  rather than hand-provisioned.

## Local development

```bash
cp .env.example .env   # fill in real values
docker compose up --build
```
