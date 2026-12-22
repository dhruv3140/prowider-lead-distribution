import { getPool, ensureSchema } from './db';

/**
 * Provider notifications.
 *
 * In this assignment the "email" channel is simulated: a delivery writes a row
 * to notification_events and is considered sent. Delivery fails when
 *   - NOTIFY_SIMULATE_FAILURE=true (global switch for demos), or
 *   - the provider row has notify_failing = true (per-provider switch used by /test-tools).
 * A failure is recorded on the notification row and can be retried later without
 * touching the lead or its assignments.
 */
export async function sendLeadNotification(leadId: string, providerId: number): Promise<{
  status: 'sent' | 'failed';
  error?: string;
}> {
  await ensureSchema();
  const pool = getPool();

  const { rows } = await pool.query<{
    id: number;
    attempts: number;
    notify_failing: boolean;
    email: string | null;
    provider_name: string;
    customer_name: string;
    mobile: string;
    city: string;
    description: string;
    service_name: string;
  }>(
    `SELECT n.id, n.attempts, p.notify_failing, p.email, p.name AS provider_name,
            l.customer_name, l.mobile, l.city, l.description, s.name AS service_name
       FROM notification_events n
       JOIN providers p ON p.id = n.provider_id
       JOIN leads l ON l.id = n.lead_id
       JOIN services s ON s.id = l.service_id
      WHERE n.lead_id = $1 AND n.provider_id = $2 AND n.channel = 'email'`,
    [leadId, providerId]
  );

  const row = rows[0];
  if (!row) return { status: 'failed', error: 'notification row missing' };

  const forced = process.env.NOTIFY_SIMULATE_FAILURE === 'true' || row.notify_failing;
  const noAddress = !row.email;

  if (forced || noAddress) {
    const error = forced
      ? 'SMTP relay rejected the message (simulated delivery failure)'
      : 'Provider has no email address on file';
    await pool.query(
      `UPDATE notification_events
          SET status = 'failed', attempts = attempts + 1, last_error = $2, updated_at = now()
        WHERE id = $1`,
      [row.id, error]
    );
    return { status: 'failed', error };
  }

  // Simulated successful delivery.
  await pool.query(
    `UPDATE notification_events
        SET status = 'sent', attempts = attempts + 1, last_error = NULL, updated_at = now()
      WHERE id = $1`,
    [row.id]
  );
  return { status: 'sent' };
}

/** Retries failed (or still-pending) notifications. Never creates new assignments. */
export async function retryFailedNotifications(options?: {
  leadId?: string;
  providerId?: number;
  limit?: number;
}): Promise<{ attempted: number; sent: number; failed: number; results: unknown[] }> {
  await ensureSchema();
  const pool = getPool();
  const limit = Math.min(options?.limit ?? 50, 200);

  const filters: string[] = ["status IN ('failed', 'pending')"];
  const params: unknown[] = [];
  if (options?.leadId) {
    params.push(options.leadId);
    filters.push(`lead_id = $${params.length}`);
  }
  if (options?.providerId) {
    params.push(options.providerId);
    filters.push(`provider_id = $${params.length}`);
  }
  params.push(limit);

  const { rows } = await pool.query<{ lead_id: string; provider_id: number }>(
    `SELECT lead_id, provider_id FROM notification_events
      WHERE ${filters.join(' AND ')}
      ORDER BY id
      LIMIT $${params.length}`,
    params
  );

  let sent = 0;
  let failed = 0;
  const results: unknown[] = [];
  for (const row of rows) {
    const outcome = await sendLeadNotification(row.lead_id, row.provider_id);
    if (outcome.status === 'sent') sent += 1;
    else failed += 1;
    results.push({ leadId: row.lead_id, providerId: row.provider_id, ...outcome });
  }

  return { attempted: rows.length, sent, failed, results };
}
