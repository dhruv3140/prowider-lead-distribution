import { NextResponse } from 'next/server';
import { currentPeriod, ensureSchema, getPool } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/providers
 * Everything the dashboard needs, straight from the database:
 * provider details, services offered, quota, usage, totals and a page of leads.
 *
 * Query params: search, service (SERVICE_1|SERVICE_2|SERVICE_3), page, pageSize
 */
export async function GET(request: Request) {
  try {
    await ensureSchema();
    const url = new URL(request.url);
    const search = (url.searchParams.get('search') ?? '').trim();
    const service = (url.searchParams.get('service') ?? '').trim();
    const page = Math.max(Number(url.searchParams.get('page') ?? 1) || 1, 1);
    const pageSize = Math.min(Math.max(Number(url.searchParams.get('pageSize') ?? 5) || 5, 1), 50);
    const period = currentPeriod();
    const pool = getPool();

    const { rows: providerRows } = await pool.query<{
      id: number;
      code: string;
      name: string;
      active: boolean;
      monthly_quota: number;
      leads_used: number;
      subscription_status: string;
      activated_at: string | null;
      services: string[];
      total_received: string;
    }>(
      `SELECT p.id, p.code, p.name, p.active, p.monthly_quota,
              coalesce(u.leads_used, 0) AS leads_used,
              coalesce(sub.status, 'inactive') AS subscription_status,
              sub.activated_at,
              coalesce(array_agg(DISTINCT sv.name) FILTER (WHERE sv.name IS NOT NULL), '{}') AS services,
              (SELECT count(*) FROM lead_assignments la WHERE la.provider_id = p.id) AS total_received
         FROM providers p
         LEFT JOIN provider_usage u ON u.provider_id = p.id AND u.period = $1
         LEFT JOIN subscriptions sub ON sub.provider_id = p.id
         LEFT JOIN provider_services ps ON ps.provider_id = p.id
         LEFT JOIN services sv ON sv.id = ps.service_id
        GROUP BY p.id, u.leads_used, sub.status, sub.activated_at
        ORDER BY p.id`,
      [period]
    );

    const like = search ? `%${search}%` : null;
    const { rows: leadRows } = await pool.query<{
      provider_id: number;
      id: string;
      customer_name: string;
      mobile: string;
      city: string;
      description: string;
      created_at: string;
      service_name: string;
      service_code: string;
      total: string;
    }>(
      `WITH filtered AS (
         SELECT la.provider_id, l.id, l.customer_name, l.mobile, l.city, l.description,
                l.created_at, sv.name AS service_name, sv.code AS service_code,
                row_number() OVER (PARTITION BY la.provider_id ORDER BY l.created_at DESC, l.id) AS rn,
                count(*) OVER (PARTITION BY la.provider_id) AS total
           FROM lead_assignments la
           JOIN leads l ON l.id = la.lead_id
           JOIN services sv ON sv.id = l.service_id
          WHERE ($1::text IS NULL
                 OR l.customer_name ILIKE $1
                 OR l.mobile ILIKE $1
                 OR l.city ILIKE $1
                 OR l.description ILIKE $1)
            AND ($2::text IS NULL OR $2::text = '' OR sv.code = $2::text)
       )
       SELECT * FROM filtered
        WHERE rn > $3 AND rn <= $4
        ORDER BY provider_id, rn`,
      [like, service, (page - 1) * pageSize, page * pageSize]
    );

    const { rows: pendingRows } = await pool.query<{ count: string }>(
      `SELECT count(*) FROM leads WHERE status = 'pending_allocation'`
    );

    const providers = providerRows.map((provider) => {
      const leads = leadRows
        .filter((row) => row.provider_id === provider.id)
        .map((row) => ({
          id: row.id,
          customerName: row.customer_name,
          mobile: row.mobile,
          city: row.city,
          description: row.description,
          service: row.service_name,
          serviceCode: row.service_code,
          receivedAt: row.created_at,
        }));
      const filteredTotal = Number(leadRows.find((row) => row.provider_id === provider.id)?.total ?? 0);
      return {
        id: provider.id,
        code: provider.code,
        name: provider.name,
        active: provider.active,
        services: provider.services,
        monthlyQuota: provider.monthly_quota,
        leadsUsedThisMonth: provider.leads_used,
        remainingQuota: Math.max(provider.monthly_quota - provider.leads_used, 0),
        totalLeadsReceived: Number(provider.total_received),
        subscription: {
          status: provider.subscription_status,
          activatedAt: provider.activated_at,
        },
        leads,
        filteredLeadsTotal: filteredTotal,
        page,
        pageSize,
        totalPages: Math.max(Math.ceil(filteredTotal / pageSize), 1),
      };
    });

    return NextResponse.json({
      period,
      generatedAt: new Date().toISOString(),
      filters: { search, service, page, pageSize },
      pendingAllocations: Number(pendingRows[0]?.count ?? 0),
      providers,
    });
  } catch (error) {
    console.error('[GET /api/providers]', error);
    return NextResponse.json({ error: 'Could not load the dashboard.' }, { status: 500 });
  }
}
