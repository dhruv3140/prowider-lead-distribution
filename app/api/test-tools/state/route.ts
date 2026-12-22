import { NextResponse } from 'next/server';
import { isTestToolsAuthorised } from '@/lib/auth';
import { currentPeriod, ensureSchema, getPool } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/test-tools/state
 * Quotas, pending allocations, failed notifications, rotation cursors and the
 * latest payment events, all read from the database.
 */
export async function GET(request: Request) {
  if (!isTestToolsAuthorised(request)) {
    return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const pool = getPool();
    const period = currentPeriod();

    const { rows: quotas } = await pool.query(
      `SELECT p.id, p.name, p.active, p.monthly_quota,
              coalesce(u.leads_used, 0) AS leads_used,
              GREATEST(p.monthly_quota - coalesce(u.leads_used, 0), 0) AS remaining,
              coalesce(s.status, 'inactive') AS subscription_status,
              p.notify_failing,
              (SELECT count(*) FROM notification_events n
                WHERE n.provider_id = p.id AND n.status = 'failed') AS failed_notifications
         FROM providers p
         LEFT JOIN provider_usage u ON u.provider_id = p.id AND u.period = $1
         LEFT JOIN subscriptions s ON s.provider_id = p.id
        ORDER BY p.id`,
      [period]
    );

    const { rows: pending } = await pool.query(
      `SELECT l.id, l.customer_name, l.mobile, l.city, s.name AS service,
              l.pending_reason, l.created_at
         FROM leads l JOIN services s ON s.id = l.service_id
        WHERE l.status = 'pending_allocation'
        ORDER BY l.created_at DESC
        LIMIT 50`
    );

    const { rows: notifications } = await pool.query(
      `SELECT n.id, n.lead_id, p.name AS provider, n.status, n.attempts, n.last_error,
              n.updated_at, l.customer_name
         FROM notification_events n
         JOIN providers p ON p.id = n.provider_id
         JOIN leads l ON l.id = n.lead_id
        WHERE n.status = 'failed'
        ORDER BY n.updated_at DESC
        LIMIT 50`
    );

    const { rows: rotation } = await pool.query(
      `SELECT s.code AS service, r.cursor
         FROM allocation_rotation r JOIN services s ON s.id = r.service_id
        ORDER BY s.id`
    );

    const { rows: paymentEvents } = await pool.query(
      `SELECT event_id, provider_id, event_status, signature_valid, processed, outcome, received_at
         FROM payment_events
        ORDER BY id DESC
        LIMIT 15`
    );

    const { rows: totals } = await pool.query(
      `SELECT (SELECT count(*) FROM leads) AS leads,
              (SELECT count(*) FROM leads WHERE status = 'allocated') AS allocated,
              (SELECT count(*) FROM leads WHERE status = 'pending_allocation') AS pending,
              (SELECT count(*) FROM lead_assignments) AS assignments,
              (SELECT count(*) FROM notification_events WHERE status = 'failed') AS failed_notifications`
    );

    return NextResponse.json({
      period,
      totals: totals[0],
      quotas,
      pendingAllocations: pending,
      failedNotifications: notifications,
      rotation,
      paymentEvents,
    });
  } catch (error) {
    console.error('[GET /api/test-tools/state]', error);
    return NextResponse.json({ error: 'Could not load state.' }, { status: 500 });
  }
}
