import { NextResponse } from 'next/server';
import { createLead } from '@/lib/distribution';
import { validateLeadInput } from '@/lib/validation';
import { ensureSchema, getPool, currentPeriod } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/leads - public customer enquiry. Saves the lead and distributes it. */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be JSON.' }, { status: 400 });
  }

  const validated = validateLeadInput(body);
  if (!validated.ok) {
    return NextResponse.json(
      { error: 'Validation failed.', fields: validated.errors },
      { status: 422 }
    );
  }

  try {
    const result = await createLead(validated.value);
    if (result.status === 'duplicate') {
      return NextResponse.json(
        { status: 'duplicate', message: result.message },
        { status: 409 }
      );
    }
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    console.error('[POST /api/leads]', error);
    return NextResponse.json(
      { error: 'Could not save the enquiry. Please try again.' },
      { status: 500 }
    );
  }
}

/** GET /api/leads - recent leads with their allocations (handy for debugging). */
export async function GET(request: Request) {
  try {
    await ensureSchema();
    const url = new URL(request.url);
    const limit = Math.min(Number(url.searchParams.get('limit') ?? 20), 100);
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT l.id, l.customer_name, l.mobile, l.city, s.name AS service,
              l.description, l.status, l.pending_reason, l.created_at,
              coalesce(
                array_agg(p.name ORDER BY p.id) FILTER (WHERE p.name IS NOT NULL),
                '{}'
              ) AS providers
         FROM leads l
         JOIN services s ON s.id = l.service_id
         LEFT JOIN lead_assignments la ON la.lead_id = l.id
         LEFT JOIN providers p ON p.id = la.provider_id
        GROUP BY l.id, s.name
        ORDER BY l.created_at DESC
        LIMIT $1`,
      [limit]
    );
    return NextResponse.json({ period: currentPeriod(), count: rows.length, leads: rows });
  } catch (error) {
    console.error('[GET /api/leads]', error);
    return NextResponse.json({ error: 'Could not load leads.' }, { status: 500 });
  }
}
