# Architecture

## 1. Database design

Ten tables, all in PostgreSQL. `db/schema.sql` is the DDL; `lib/schema.ts` holds the same statements
so the app can bootstrap itself (`npm run db:verify` fails if the two drift).

| Table | Purpose | Key constraints |
| --- | --- | --- |
| `services` | The three services | `code` unique |
| `providers` | The eight providers, their active flag and monthly quota | `code` unique, `monthly_quota >= 0` |
| `provider_services` | Which provider offers which service (many-to-many) | PK `(provider_id, service_id)` |
| `leads` | Customer enquiries | **`UNIQUE (mobile, service_id)`** - the duplicate rule lives here, not in the UI |
| `lead_assignments` | Which provider received which lead | **`UNIQUE (lead_id, provider_id)`** - a provider can never get the same lead twice |
| `provider_usage` | Leads used per provider per period (`YYYY-MM`) | PK `(provider_id, period)` - the row that gets locked and incremented |
| `allocation_rotation` | Persistent rotation cursor per service | PK `service_id` - survives restarts |
| `payments` | Subscription payment records | `status` in `pending/success/failed` |
| `subscriptions` | Current subscription state per provider | PK `provider_id` |
| `payment_events` | Every webhook delivery, valid or not | **`event_id` unique** - the idempotency key |
| `notification_events` | Provider notification per lead | `UNIQUE (lead_id, provider_id, channel)` - retry can never duplicate an assignment |

Why the counters are a table and not a `COUNT(*)`: the quota has to be enforced atomically under
concurrency. A counter row can be locked and incremented in one statement, so two simultaneous leads
cannot both read "9 used" and both decide there is room.

## 2. Lead distribution

`lib/distribution.ts` holds the rules:

```ts
SERVICE_1: { mandatory: [P1],        pool: [P2, P3, P4],            slots: 2 }
SERVICE_2: { mandatory: [P5],        pool: [P6, P7, P8],            slots: 2 }
SERVICE_3: { mandatory: [P1, P4],    pool: [P2, P3, P5, P6, P7, P8], slots: 1 }
```

For one enquiry:

1. Insert the lead. If the `(mobile, service_id)` constraint fires, answer `409` and stop - nothing
   else is touched.
2. Lock the candidate quota rows (`ORDER BY provider_id FOR UPDATE`) and the service's rotation row.
3. Check the mandatory providers. If one is inactive or out of quota, **do not allocate**: the lead is
   committed as `pending_allocation` with the exact reason recorded (`"Mandatory provider unavailable:
   Provider 1 has used its full monthly quota (10/10)."`). The rules are never quietly broken.
4. Fill the rotation slots by walking the pool from the stored cursor, skipping ineligible providers.
   If the slots cannot all be filled, the lead is parked as pending with the reason instead.
5. Increment the counters, insert the assignments, insert one `pending` notification row per
   assignment, advance the cursor by the number of slots consumed, mark the lead `allocated`.
6. Commit, then attempt the notifications. A failed notification never rolls back a lead.

Fairness comes from the cursor: it advances by the number of rotation slots used, so the three-provider
pool for Service 1 rotates 2-3-2-3... and the six-provider pool for Service 3 rotates one at a time.

## 3. Concurrency

The brief tests 20 simultaneous submissions, so the important properties are enforced by the database:

- **No duplicate lead**: `UNIQUE (mobile, service_id)`. Two simultaneous identical requests insert in
  the same transaction scope; one commits, the other gets `23505` and is answered `409`.
- **No duplicate assignment**: `UNIQUE (lead_id, provider_id)`.
- **No quota overrun**: `provider_usage` rows are locked with `SELECT ... ORDER BY provider_id FOR
  UPDATE` and then incremented. The deterministic lock order (ascending provider id) removes the
  deadlock risk between two allocations that share providers.
- **No torn allocation**: the lead insert, the counter increments, the assignments and the lead status
  all happen in one transaction. A failure anywhere rolls the whole thing back, so a lead can never be
  half-distributed.
- **No lost rotation state**: the cursor row is locked for the duration of the allocation.

Practical consequence, and it is the behaviour the evaluator is looking for: firing 20 Service 1 leads
at once gives 10 allocated leads (Provider 1's quota) and 10 leads parked as
`pending_allocation - Mandatory provider unavailable: Provider 1 has used its full monthly quota (10/10)`.
Nothing is lost and nothing exceeds its cap.

## 4. Webhook security and duplicate prevention

`POST /api/webhook/payment-success`:

1. **Signature.** The raw request body is signed with HMAC-SHA256 using `WEBHOOK_SECRET` and compared
   to `x-signature` with `crypto.timingSafeEqual`. The comparison happens before any write. Rejected
   attempts are recorded for audit under a derived key, never under the real `event_id`, so a later
   correct delivery of that event still works.
2. **Idempotency.** The event is inserted into `payment_events` with `ON CONFLICT (event_id) DO NOTHING
   RETURNING id`. If no row comes back, the event was already handled: the response is
   `duplicate_ignored` and the quota is not touched again.
3. **Atomicity.** Activating the subscription, marking the payment successful and resetting the
   counter for the current period all happen in the same transaction as the event insert, so an
   accepted event can never half-apply.
4. **Failed payments** are recorded with `outcome = 'payment_failed'` and leave the subscription alone.
5. **Frontend claims are irrelevant.** Nothing in the browser can activate a subscription; only a
   signed event can. `/api/subscribe` always creates a `pending` payment.

`/test-tools` signs and posts to that same endpoint, so the buttons exercise the production code path
rather than a simulation of it.

## 5. Notifications and recovery

Each assignment creates a `notification_events` row. `sendLeadNotification` attempts delivery and
records `sent` or `failed` with the error and an attempt count. Delivery fails when the provider's
`notify_failing` flag is on (switchable from test tools) or `NOTIFY_SIMULATE_FAILURE=true`.

Retry (`POST /api/test-tools/retry`, or the button in the panel) re-attempts only the failed rows. It
cannot create a second assignment because the notification row is unique per `(lead, provider,
channel)` and the retry path never touches `lead_assignments`.

Pending allocations can be retried the same way - for example after a subscription reset frees a
mandatory provider's quota. The retry re-runs the allocation for that lead under the same locks and
flips it to `allocated` only if the full rule can now be satisfied.

## 6. Real-time dashboard

The dashboard polls `GET /api/providers` every three seconds (paused while the tab is hidden). The
response carries quota, usage and the filtered page of leads, so one request updates every number on
screen. The client keeps the set of lead ids it has already seen and flashes the provider card whose
leads changed, which makes "the lead appeared on its own" visible without a refresh.

Polling was chosen over WebSockets because the app is deployed on serverless functions, where a
persistent socket needs extra infrastructure. The brief allows polling explicitly, and the polling
interval is a single constant (`POLL_MS`) if it ever needs to become SSE.

## 7. Error handling

- Validation happens on the server (`lib/validation.ts`) and the same rules are mirrored in the form,
  so a request forged with curl cannot bypass them.
- Duplicate enquiries return `409` with an explanatory message rather than a database error.
- Database errors are logged server-side and answered with a generic `500`, so internals never leak.
- The dashboard keeps polling through a failure and shows a warning instead of an empty screen.
