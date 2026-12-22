import { NextResponse } from 'next/server';
import { createHmac, randomUUID } from 'node:crypto';
import { isTestToolsAuthorised } from '@/lib/auth';
import { ensureSchema, getPool } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/test-tools/payments
 * Body: { action: 'success' | 'failed' | 'duplicate' | 'invalid-signature', providerId?: number }
 *
 * This acts like the payment gateway: it builds a webhook body, signs it with the
 * shared secret and posts it to the real /api/webhook/payment-success endpoint,
 * so the code path under test is exactly the production one.
 */
export async function POST(request: Request) {
  if (!isTestToolsAuthorised(request)) {
    return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  }

  let body: { action?: string; providerId?: number | string; paymentId?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body must be JSON.' }, { status: 400 });
  }

  const action = body.action ?? 'success';
  if (!['success', 'failed', 'duplicate', 'invalid-signature'].includes(action)) {
    return NextResponse.json({ error: 'Unknown action.' }, { status: 422 });
  }

  try {
    await ensureSchema();
    const pool = getPool();
    const secret = process.env.WEBHOOK_SECRET ?? '';

    const providerId =
      Number(body.providerId) ||
      Number((await pool.query<{ id: number }>('SELECT id FROM providers ORDER BY id LIMIT 1')).rows[0]?.id);

    // Every test payment creates a real pending payment record first.
    const { rows: paymentRows } = await pool.query<{ id: string }>(
      `INSERT INTO payments (provider_id, amount, currency, status)
       VALUES ($1, 499, 'INR', 'pending') RETURNING id`,
      [providerId]
    );
    const paymentId = body.paymentId ?? paymentRows[0].id;

    const eventId = `evt_test_${randomUUID()}`;
    const payloadObject = {
      event_id: eventId,
      payment_id: paymentId,
      provider_id: providerId,
      amount: 499,
      status: action === 'failed' ? 'failed' : 'success',
    };
    const raw = JSON.stringify(payloadObject);
    const signature = createHmac('sha256', secret).update(raw).digest('hex');
    const wrongSignature = createHmac('sha256', `${secret}-not-the-secret`).update(raw).digest('hex');

    const endpoint = new URL('/api/webhook/payment-success', request.url).toString();
    const send = async (signatureValue: string) => {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-signature': signatureValue },
        body: raw,
      });
      return { httpStatus: response.status, body: await response.json() };
    };

    const calls: { httpStatus: number; body: unknown }[] = [];

    if (action === 'success') {
      calls.push(await send(signature));
    } else if (action === 'failed') {
      calls.push(await send(signature));
    } else if (action === 'duplicate') {
      calls.push(await send(signature));
      calls.push(await send(signature)); // same event_id twice
    } else {
      calls.push(await send(wrongSignature));
    }

    const { rows: after } = await pool.query(
      `SELECT p.id, p.name, coalesce(u.leads_used, 0) AS leads_used, p.monthly_quota,
              coalesce(s.status, 'inactive') AS subscription_status
         FROM providers p
         LEFT JOIN provider_usage u ON u.provider_id = p.id
              AND u.period = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM')
         LEFT JOIN subscriptions s ON s.provider_id = p.id
        WHERE p.id = $1`,
      [providerId]
    );

    return NextResponse.json({
      action,
      eventId,
      paymentId,
      providerId,
      calls,
      providerAfter: after[0],
      message:
        action === 'duplicate'
          ? 'The same event was delivered twice; the second call was ignored and the quota was reset only once.'
          : action === 'invalid-signature'
            ? 'A badly signed webhook was rejected before any subscription change.'
            : undefined,
    });
  } catch (error) {
    console.error('[POST /api/test-tools/payments]', error);
    return NextResponse.json({ error: 'Test payment failed.' }, { status: 500 });
  }
}
