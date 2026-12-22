import { NextResponse } from 'next/server';
import { isTestToolsAuthorised } from '@/lib/auth';
import { ensureSchema, getPool } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * PATCH /api/test-tools/providers
 * Body: { providerId: number, active?: boolean, notifyFailing?: boolean }
 * Lets the evaluator switch a provider inactive (allocation must skip it) or
 * force its notifications to fail (to exercise the retry path).
 */
export async function PATCH(request: Request) {
  if (!isTestToolsAuthorised(request)) {
    return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  }

  let body: { providerId?: number; active?: boolean; notifyFailing?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body must be JSON.' }, { status: 400 });
  }

  const providerId = Number(body.providerId);
  if (!Number.isInteger(providerId) || providerId <= 0) {
    return NextResponse.json({ error: 'providerId is required.' }, { status: 422 });
  }

  try {
    await ensureSchema();
    const pool = getPool();
    const updates: string[] = [];
    const params: unknown[] = [providerId];
    if (typeof body.active === 'boolean') {
      params.push(body.active);
      updates.push(`active = $${params.length}`);
    }
    if (typeof body.notifyFailing === 'boolean') {
      params.push(body.notifyFailing);
      updates.push(`notify_failing = $${params.length}`);
    }
    if (updates.length === 0) {
      return NextResponse.json({ error: 'Nothing to update.' }, { status: 422 });
    }
    const { rows } = await pool.query(
      `UPDATE providers SET ${updates.join(', ')} WHERE id = $1
       RETURNING id, name, active, notify_failing`,
      params
    );
    if (rows.length === 0) {
      return NextResponse.json({ error: 'Provider not found.' }, { status: 404 });
    }
    return NextResponse.json({ provider: rows[0] });
  } catch (error) {
    console.error('[PATCH /api/test-tools/providers]', error);
    return NextResponse.json({ error: 'Could not update the provider.' }, { status: 500 });
  }
}
