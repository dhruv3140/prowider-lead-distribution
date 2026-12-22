import { NextResponse } from 'next/server';
import { ensureSchema, getPool, currentPeriod } from '@/lib/db';
import { isAdminAuthorised } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/bootstrap
 * Applies the schema and seeds the 3 services + 8 providers. Idempotent.
 * Protected by ADMIN_TOKEN (falls back to TEST_TOOLS_TOKEN when ADMIN_TOKEN is unset).
 */
export async function POST(request: Request) {
  if (!isAdminAuthorised(request)) {
    return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  }
  try {
    await ensureSchema();
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT (SELECT count(*) FROM services) AS services,
              (SELECT count(*) FROM providers) AS providers,
              (SELECT count(*) FROM provider_services) AS provider_services`
    );
    return NextResponse.json({ status: 'ready', period: currentPeriod(), counts: rows[0] });
  } catch (error) {
    console.error('[POST /api/admin/bootstrap]', error);
    return NextResponse.json({ error: 'Bootstrap failed.' }, { status: 500 });
  }
}
