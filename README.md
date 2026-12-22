# Prowider - Lead Generation & Automatic Distribution System

A working mini version of Prowider: customers submit service enquiries, the system allocates every
enquiry to exactly three eligible providers under the rules in the assignment brief, providers see
their leads on a live dashboard, and subscriptions are activated only by a correctly signed payment
webhook.

Built for the Book My Packers full stack internship evaluation task.

## Live demo

Live URL: https://prowider-lead-distribution-kohl.vercel.app

| What | URL |
| --- | --- |
| Customer enquiry form | `/request-service` |
| Provider dashboard (all 8 providers) | `/dashboard` |
| Test tools (token protected) | `/test-tools` |

The test-tools token is shared with the evaluator separately so the panel cannot be used by ordinary
visitors.

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Frontend | Next.js 15 (App Router) + React 19, plain CSS | Required stack, no UI kit so nothing is hidden behind a component library |
| Backend | Next.js Route Handlers (Node runtime) | One deployable unit, same language end to end |
| Database | PostgreSQL (Neon serverless Postgres) via `pg` | Required: real database, no SQLite/JSON/in-memory |
| Live updates | Polling every 3 s from the dashboard | Explicitly allowed by the brief ("WebSockets, Socket.io, SSE or polling"); polling survives serverless cold starts and needs no sticky connections |
| Deployment | Vercel | Live demo URL, environment variables, serverless functions |

No ORM: the SQL is written by hand so the transactions, row locks and constraints that the brief is
really testing are visible instead of generated.

## What is implemented

| Brief | Where |
| --- | --- |
| 3 services, 8 providers, quota 10/month | `lib/schema.ts` seed data, applied automatically |
| Feature 1 - customer enquiry form, DB-level duplicate rule | `app/request-service`, `app/api/leads`, `leads_unique_mobile_service` constraint |
| Feature 2 - automatic distribution, rotation, quotas, pending allocations | `lib/distribution.ts` |
| Feature 3 - provider dashboard with search, service filter, pagination | `app/dashboard`, `app/api/providers` |
| Feature 4 - dashboard updates without refresh | 3 s polling with change highlighting |
| Feature 5 - subscription + signed payment webhook | `app/api/subscribe`, `app/api/webhook/payment-success` |
| Feature 6 - simultaneous requests, no partial or inconsistent state | one transaction per lead, `SELECT ... FOR UPDATE`, unique constraints |
| Feature 7 - notification failure recorded and retried | `lib/notifications.ts`, `/api/test-tools/retry` |
| Feature 8 - testing panel | `app/test-tools` |

Details of the database design, the distribution algorithm, the concurrency strategy and the webhook
security model are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The API reference is in
[docs/API.md](docs/API.md).

## Running locally

```bash
git clone <repo>
cd prowider-lead-distribution
npm install
cp .env.example .env.local     # then fill in DATABASE_URL and the two secrets
npm run dev                    # http://localhost:3000
```

The schema and the seed data are applied automatically on the first request (an advisory lock keeps
concurrent cold starts from racing), so there is no separate migration step. If you prefer to do it
by hand:

```bash
npm run db:migrate     # applies db/schema.sql
npm run db:seed        # inserts the 3 services and 8 providers
npm run db:verify      # checks db/schema.sql still matches lib/schema.ts
```

Any PostgreSQL 13+ works. Locally, `docker run --rm -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16`
gives you one, and `DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres`.

## Environment variables

| Name | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `WEBHOOK_SECRET` | yes | Shared secret used to HMAC-SHA256 sign payment webhooks |
| `TEST_TOOLS_TOKEN` | yes | Token that unlocks `/test-tools` and its API routes |
| `ADMIN_TOKEN` | no | Separate token for `POST /api/admin/bootstrap`; falls back to `TEST_TOOLS_TOKEN` |
| `NOTIFY_SIMULATE_FAILURE` | no | `true` forces every provider notification to fail, for demos |

## Deployment

1. Create a Postgres database (Neon free tier is enough) and copy its connection string.
2. Import this repository into Vercel as a Next.js project.
3. Add `DATABASE_URL`, `WEBHOOK_SECRET` and `TEST_TOOLS_TOKEN` in Project Settings -> Environment
   Variables, then deploy.
4. Open the deployed URL once. The first request creates the schema and seeds the 3 services and 8
   providers; `POST /api/admin/bootstrap` does the same thing explicitly if you want to watch it.

## Project layout

```
app/                 routes and pages
  api/               route handlers (leads, providers, subscribe, webhook, test-tools, admin)
  dashboard/         provider dashboard (client, polls /api/providers)
  request-service/   public enquiry form
  test-tools/        protected testing panel
lib/
  distribution.ts    allocation rules, rotation, quota accounting, transactions
  notifications.ts   provider notification send + retry
  db.ts              pooled connection, schema bootstrap, seed
  schema.ts          DDL + reference data + allocation rules
  auth.ts            test-tools / admin token checks
  validation.ts      server-side enquiry validation
db/schema.sql        the same DDL, for psql
docs/                architecture and API documentation
scripts/             migrate / seed / schema-sync helpers
```

## Known limits

- Email delivery is simulated. The assignment has no SMTP credentials, so a "send" writes the
  notification record and the failure path is driven by the per-provider flag and
  `NOTIFY_SIMULATE_FAILURE`. The retry logic is real; only the transport is stubbed.
- Quota periods are calendar months in UTC. A subscription resets the current period's counter.
- The dashboard polls. Swapping the same endpoint for SSE is a small change but polling was the
  sturdier choice on serverless.
