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

## Deploy (not set up yet)

Deliberately not scaffolded yet: no `.github/workflows/`, no provisioned AWS
resources. Per the infra handoff notes for this project, the target pattern once this
is ready to actually deploy is:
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
