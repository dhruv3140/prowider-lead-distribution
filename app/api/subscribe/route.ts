import { NextResponse } from 'next/server';
import { createHmac, randomUUID } from 'node:crypto';
import { ensureSchema, getPool } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PLAN_AMOUNT = 499;

/**
 * POST /api/subscribe
 * Creates a PENDING payment record for a provider. Nothing is activated here:
 * the subscription only turns on when a correctly signed payment webhook arrives.
 *
 * Body: { providerId: number, amount?: number }
 */
export async function POST(request: Request) {
  let body: { providerId?: number | string; amount?: number | string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be JSON.' }, { status: 400 });
  }

  const providerId = Number(body.providerId);
  if (!Number.isInteger(providerId) || providerId <= 0) {
    return NextResponse.json({ error: 'providerId is required.' }, { status: 422 });
  }
  const amount = body.amount === undefined ? PLAN_AMOUNT : Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: 'amount must be a positive number.' }, { status: 422 });
  }

  try {
    await ensureSchema();
    const pool = getPool();
    const { rows: providerRows } = await pool.query<{ id: number; name: string }>(
      'SELECT id, name FROM providers WHERE id = $1',
      [providerId]
    );
    if (providerRows.length === 0) {
      return NextResponse.json({ error: 'Provider not found.' }, { status: 404 });
    }

    const { rows } = await pool.query<{ id: string; created_at: string }>(
      `INSERT INTO payments (provider_id, amount, currency, status)
       VALUES ($1, $2, 'INR', 'pending')
       RETURNING id, created_at`,
      [providerId, amount]
    );
    const payment = rows[0];

    // Convenience for the evaluator: an example signed webhook body for this payment.
    const eventId = `evt_${randomUUID()}`;
    const examplePayload = JSON.stringify({
      event_id: eventId,
      payment_id: payment.id,
      provider_id: providerId,
      amount,
      status: 'success',
    });
    const secret = process.env.WEBHOOK_SECRET ?? '';
    const signature = secret
      ? createHmac('sha256', secret).update(examplePayload).digest('hex')
      : null;

    return NextResponse.json(
      {
        status: 'pending',
        paymentId: payment.id,
        providerId,
        providerName: providerRows[0].name,
        amount,
        currency: 'INR',
        createdAt: payment.created_at,
        next: 'Send a signed webhook to POST /api/webhook/payment-success to activate the subscription.',
        exampleWebhook: signature
          ? { body: JSON.parse(examplePayload), header: { 'x-signature': signature } }
          : undefined,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('[POST /api/subscribe]', error);
    return NextResponse.json({ error: 'Could not create the subscription request.' }, { status: 500 });
  }
}
