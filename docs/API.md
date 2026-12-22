# API reference

Base URL: the deployment root. All endpoints are `POST` unless stated otherwise and accept/return
JSON.

## Public

### `POST /api/leads`

Creates a customer enquiry and distributes it.

```json
{
  "customerName": "Riya Sharma",
  "mobile": "9876543210",
  "city": "Bhopal",
  "serviceCode": "SERVICE_1",
  "description": "Need help with the thing."
}
```

| Status | Body |
| --- | --- |
| `201` | `{ status: "allocated", leadId, serviceName, assignedProviders: [{id, name}], createdAt }` |
| `201` | `{ status: "pending_allocation", leadId, serviceName, reason, createdAt }` - saved, but the rules could not be honoured |
| `409` | `{ status: "duplicate", message }` - this mobile already enquired about this service |
| `422` | `{ error, fields: { field: message } }` |
| `500` | `{ error }` |

### `GET /api/leads?limit=20`

Recent leads with their allocated providers. Useful for debugging.

### `GET /api/providers?search=&service=SERVICE_1&page=1&pageSize=5`

Everything the dashboard renders: provider details, services offered, monthly quota, usage,
remaining quota, total leads received, subscription status, and a page of that provider's leads
(filtered by `search` across name/mobile/city/description and by `service`).

### `POST /api/subscribe`

```json
{ "providerId": 1, "amount": 499 }
```

Creates a **pending** payment. Nothing is activated. The response includes `paymentId` and an example
signed webhook payload so the flow can be exercised with curl.

### `POST /api/webhook/payment-success`

Header: `x-signature: <hex HMAC-SHA256 of the raw body with WEBHOOK_SECRET>`

```json
{
  "event_id": "evt_123",
  "payment_id": "<uuid from /api/subscribe>",
  "provider_id": 1,
  "amount": 499,
  "status": "success"
}
```

| Status | Meaning |
| --- | --- |
| `200 { status: "processed", subscription: "active", quotaReset: true }` | Payment accepted, subscription active, quota reset once |
| `200 { status: "duplicate_ignored" }` | This `event_id` was already processed; nothing changed |
| `200 { status: "processed", payment: "failed" }` | Failure recorded, subscription untouched |
| `401 { status: "rejected", reason: "invalid_signature" }` | Signature did not match; nothing was changed |

## Restricted (test tools)

All of these require the test-tools token, either as the `prowider_test_token` cookie set by
`POST /api/test-tools/auth` or as an `x-test-token` header.

| Endpoint | Body | What it does |
| --- | --- | --- |
| `POST /api/test-tools/auth` | `{ token }` | Sets the cookie |
| `DELETE /api/test-tools/auth` | - | Clears the cookie |
| `POST /api/test-tools/leads` | `{ action: "generate", count: 1\|10\|20, service? }` | Fires that many enquiries concurrently |
| `POST /api/test-tools/leads` | `{ action: "duplicate-race" }` | Same mobile + service twice at once |
| `POST /api/test-tools/payments` | `{ action: "success"\|"failed"\|"duplicate"\|"invalid-signature", providerId }` | Signs and posts a real webhook |
| `GET /api/test-tools/state` | - | Quotas, pending allocations, failed notifications, rotation cursors, webhook history |
| `POST /api/test-tools/retry` | `{ action: "notifications"\|"pending-allocations"\|"all" }` | Retries without creating new assignments |
| `PATCH /api/test-tools/providers` | `{ providerId, active?, notifyFailing? }` | Switches a provider inactive or forces notification failures |
| `POST /api/admin/bootstrap` | - | Applies the schema and seed data (admin token) |

## Error format

Failures return `{ "error": "human readable message" }` with an appropriate status code, plus
`fields` on validation failures.
