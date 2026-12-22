import { NextResponse } from 'next/server';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { currentPeriod, ensureSchema, withTransaction } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type WebhookPayload = {
  event_id?: string;
  payment_id?: string;
  provider_id?: number | string;
  amount?: number | string;
  status?: string;
};

function verifySignature(rawBody: string, signature: string | null): boolean {
  const secret = process.env.WEBHOOK_SECRET ?? '';
  if (!secret || !signature) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const provided = signature.trim().toLowerCase();
  if (provided.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * POST /api/webhook/payment-success
 *
 * Payment gateway callback. Security and idempotency:
 *  1. The raw body is verified against an HMAC-SHA256 signature (x-signature header)
 *     built with the shared WEBHOOK_SECRET. Unsigned or tampered calls are rejected
 *     before anything is written to the subscription tables.
 *  2. Every accepted event is stored with its event_id, which is UNIQUE. A repeat
 *     delivery hits that constraint and is answered as a duplicate without touching
 *     the quota again.
 *  3. The quota reset, subscription activation and payment update happen in one
 *     transaction, so a partially processed event cannot leave inconsistent state.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get('x-signature') ?? request.headers.get('x-prowider-signature');
  const signatureValid = verifySignature(rawBody, signature);

  let payload: WebhookPayload = {};
  try {
    payload = rawBody ? (JSON.parse(rawBody) as WebhookPayload) : {};
  } catch {
    return NextResponse.json({ error: 'Body must be valid JSON.' }, { status: 400 });
  }

  const eventId = typeof payload.event_id === 'string' ? payload.event_id.trim() : '';
  if (!eventId) {
    return NextResponse.json({ error: 'event_id is required.' }, { status: 422 });
  }

  try {
    await ensureSchema();

    if (!signatureValid) {
      // Record the rejected attempt for auditability, but never under the real
      // event_id: a later, correctly signed delivery of that event must still work.
      await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO payment_events (event_id, payment_id, provider_id, event_status,
                                       signature_valid, processed, outcome, payload)
           VALUES ($1, $2, $3, $4, FALSE, FALSE, 'rejected_invalid_signature', $5)
           ON CONFLICT (event_id) DO NOTHING`,
          [
            `invalid:${eventId}:${Date.now()}`,
            typeof payload.payment_id === 'string' ? payload.payment_id : null,
            payload.provider_id ? Number(payload.provider_id) : null,
            typeof payload.status === 'string' ? payload.status : null,
            payload,
          ]
        );
      });
      return NextResponse.json(
        { status: 'rejected', reason: 'invalid_signature', message: 'Signature verification failed. Event ignored.' },
        { status: 401 }
      );
    }

    const providerId = Number(payload.provider_id);
    if (!Number.isInteger(providerId) || providerId <= 0) {
      return NextResponse.json({ error: 'provider_id is required.' }, { status: 422 });
    }
    const eventStatus = (payload.status ?? 'success').toLowerCase();
    const period = currentPeriod();

    const result = await withTransaction(async (client) => {
      const { rows: inserted } = await client.query<{ id: number }>(
        `INSERT INTO payment_events (event_id, payment_id, provider_id, event_status,
                                     signature_valid, processed, payload)
         VALUES ($1, $2, $3, $4, TRUE, FALSE, $5)
         ON CONFLICT (event_id) DO NOTHING
         RETURNING id`,
        [
          eventId,
          typeof payload.payment_id === 'string' ? payload.payment_id : null,
          providerId,
          eventStatus,
          payload,
        ]
      );

      if (inserted.length === 0) {
        return {
          duplicate: true,
          status: 'duplicate_ignored',
          message: 'This event_id was already processed. The quota was not reset again.',
        };
      }

      const eventRowId = inserted[0].id;
      const paymentId = typeof payload.payment_id === 'string' ? payload.payment_id : null;

      if (eventStatus === 'failed') {
        if (paymentId) {
          await client.query(
            `UPDATE payments SET status = 'failed', updated_at = now() WHERE id = $1`,
            [paymentId]
          );
        }
        await client.query(
          `UPDATE payment_events SET processed = TRUE, outcome = 'payment_failed' WHERE id = $1`,
          [eventRowId]
        );
        return {
          duplicate: false,
          status: 'processed',
          payment: 'failed',
          message: 'Payment failure recorded. The subscription was not activated.',
        };
      }

      if (eventStatus !== 'success') {
        await client.query(
          `UPDATE payment_events SET processed = TRUE, outcome = 'ignored_unknown_status' WHERE id = $1`,
          [eventRowId]
        );
        return {
          duplicate: false,
          status: 'ignored',
          message: `Unknown event status "${eventStatus}". Nothing was changed.`,
        };
      }

      // Successful payment: activate the subscription and reset this month's quota.
      if (paymentId) {
        await client.query(
          `UPDATE payments SET status = 'success', updated_at = now() WHERE id = $1`,
          [paymentId]
        );
      }
      await client.query(
        `INSERT INTO subscriptions (provider_id, status, activated_at, last_payment_id, updated_at)
         VALUES ($1, 'active', now(), $2, now())
         ON CONFLICT (provider_id) DO UPDATE
           SET status = 'active',
               activated_at = now(),
               last_payment_id = EXCLUDED.last_payment_id,
               updated_at = now()`,
        [providerId, paymentId]
      );
      await client.query(
        `INSERT INTO provider_usage (provider_id, period, leads_used)
         VALUES ($1, $2, 0)
         ON CONFLICT (provider_id, period) DO UPDATE SET leads_used = 0`,
        [providerId, period]
      );
      await client.query(
        `UPDATE payment_events SET processed = TRUE, outcome = 'subscription_activated' WHERE id = $1`,
        [eventRowId]
      );

      return {
        duplicate: false,
        status: 'processed',
        subscription: 'active',
        quotaReset: true,
        period,
        message: 'Subscription activated and monthly quota reset to the full allowance.',
      };
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    console.error('[POST /api/webhook/payment-success]', error);
    return NextResponse.json({ error: 'Could not process the webhook.' }, { status: 500 });
  }
}
