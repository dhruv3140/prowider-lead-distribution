import { NextResponse } from 'next/server';
import { isTestToolsAuthorised } from '@/lib/auth';
import { createLead } from '@/lib/distribution';
import { ensureSchema, getPool } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const SERVICES = ['SERVICE_1', 'SERVICE_2', 'SERVICE_3'];
const CITIES = ['Bhopal', 'Indore', 'Pune', 'Mumbai', 'Delhi', 'Jaipur', 'Nagpur', 'Lucknow'];

function randomMobile(): string {
  return `9${Math.floor(100000000 + Math.random() * 899999999)}`;
}

/**
 * POST /api/test-tools/leads
 * Body: { action: 'generate' | 'duplicate-race', count?: 1|10|20, service?: SERVICE_n }
 *
 * 'generate' fires `count` enquiries at the same time (Promise.all) so the
 * evaluator can watch concurrency behaviour: quota caps, pending allocations.
 * 'duplicate-race' fires the same mobile + service twice simultaneously to show
 * the database-level duplicate rule.
 */
export async function POST(request: Request) {
  if (!isTestToolsAuthorised(request)) {
    return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  }

  let body: { action?: string; count?: number; service?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body must be JSON.' }, { status: 400 });
  }

  try {
    await ensureSchema();

    if (body.action === 'duplicate-race') {
      const mobile = randomMobile();
      const service = SERVICES.includes(String(body.service)) ? String(body.service) : 'SERVICE_1';
      const payload = {
        customerName: 'Duplicate Test',
        mobile,
        city: 'Bhopal',
        serviceCode: service,
        description: 'Simultaneous duplicate enquiry to test the unique constraint.',
      };
      const [first, second] = await Promise.all([createLead(payload), createLead(payload)]);
      const statuses = [first.status, second.status];
      return NextResponse.json({
        action: 'duplicate-race',
        mobile,
        service,
        results: statuses,
        duplicatePrevented: statuses.filter((status) => status === 'duplicate').length === 1,
        message:
          statuses.filter((status) => status === 'duplicate').length === 1
            ? 'Exactly one enquiry was saved; the simultaneous duplicate was rejected by the database constraint.'
            : 'Unexpected outcome - inspect the results.',
      });
    }

    const count = [1, 10, 20].includes(Number(body.count)) ? Number(body.count) : 10;
    const service = SERVICES.includes(String(body.service)) ? String(body.service) : undefined;
    const pool = getPool();

    const inputs = Array.from({ length: count }, (_, index) => ({
      customerName: `Test Customer ${index + 1}`,
      mobile: randomMobile(),
      city: CITIES[index % CITIES.length],
      serviceCode: service ?? SERVICES[index % SERVICES.length],
      description: `Generated test lead #${index + 1} for concurrency and distribution testing.`,
    }));

    const startedAt = Date.now();
    const settled = await Promise.allSettled(inputs.map((input) => createLead(input)));
    const durationMs = Date.now() - startedAt;

    const summary = { allocated: 0, pending_allocation: 0, duplicate: 0, error: 0 };
    const details = settled.map((outcome, index) => {
      if (outcome.status === 'rejected') {
        summary.error += 1;
        return { index, status: 'error', message: String(outcome.reason?.message ?? outcome.reason) };
      }
      const value = outcome.value;
      if (value.status === 'duplicate') summary.duplicate += 1;
      else summary[value.status] += 1;
      return {
        index,
        mobile: inputs[index].mobile,
        service: inputs[index].serviceCode,
        status: value.status,
        leadId: 'leadId' in value ? value.leadId : undefined,
        providers: 'assignedProviders' in value ? value.assignedProviders.map((p) => p.name) : undefined,
        reason: 'reason' in value ? value.reason : undefined,
      };
    });

    const { rows: usage } = await pool.query(
      `SELECT p.name, u.leads_used, p.monthly_quota
         FROM provider_usage u JOIN providers p ON p.id = u.provider_id
        WHERE u.period = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM')
        ORDER BY p.id`
    );

    return NextResponse.json({
      action: 'generate',
      requested: count,
      durationMs,
      summary,
      details,
      quotaSnapshot: usage,
    });
  } catch (error) {
    console.error('[POST /api/test-tools/leads]', error);
    return NextResponse.json({ error: 'Test run failed.' }, { status: 500 });
  }
}
