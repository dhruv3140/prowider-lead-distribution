import { NextResponse } from 'next/server';
import { isTestToolsAuthorised } from '@/lib/auth';
import { ensureSchema, getPool } from '@/lib/db';
import { retryFailedNotifications } from '@/lib/notifications';
import { retryPendingAllocation } from '@/lib/distribution';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST /api/test-tools/retry
 * Body: { action: 'notifications' | 'pending-allocations' | 'all', leadId?: string }
 *
 * Retrying never creates a second assignment for a provider that already has the lead.
 */
export async function POST(request: Request) {
  if (!isTestToolsAuthorised(request)) {
    return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  }

  let body: { action?: string; leadId?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body must be JSON.' }, { status: 400 });
  }
  const action = body.action ?? 'all';

  try {
    await ensureSchema();
    const response: Record<string, unknown> = { action };

    if (action === 'notifications' || action === 'all') {
      response.notifications = await retryFailedNotifications({ leadId: body.leadId });
    }

    if (action === 'pending-allocations' || action === 'all') {
      const pool = getPool();
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM leads WHERE status = 'pending_allocation' ORDER BY created_at LIMIT 50`
      );
      const results = [];
      for (const row of rows) {
        results.push({ leadId: row.id, ...(await retryPendingAllocation(row.id)) });
      }
      response.pendingAllocations = {
        attempted: rows.length,
        allocated: results.filter((result) => result.status === 'allocated').length,
        stillPending: results.filter((result) => result.status === 'pending_allocation').length,
        results,
      };
    }

    return NextResponse.json(response);
  } catch (error) {
    console.error('[POST /api/test-tools/retry]', error);
    return NextResponse.json({ error: 'Retry failed.' }, { status: 500 });
  }
}
