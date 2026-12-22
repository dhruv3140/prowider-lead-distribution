import type { PoolClient } from 'pg';
import { ALLOCATION_RULES, TOTAL_SLOTS } from './schema';
import { currentPeriod, ensureSchema, withTransaction } from './db';
import type { LeadInput } from './validation';
import { sendLeadNotification } from './notifications';

type ProviderInfo = {
  id: number;
  code: string;
  name: string;
  active: boolean;
  monthly_quota: number;
};

export type CreateLeadResult =
  | {
      status: 'allocated';
      leadId: string;
      serviceName: string;
      assignedProviders: { id: number; name: string }[];
      createdAt: string;
    }
  | {
      status: 'pending_allocation';
      leadId: string;
      serviceName: string;
      reason: string;
      createdAt: string;
    }
  | { status: 'duplicate'; message: string };

export class UnknownServiceError extends Error {}

type AllocationAttempt =
  | { allocated: true; providers: ProviderInfo[] }
  | { allocated: false; reason: string };

/**
 * Core allocation for one lead. Must run inside a transaction.
 *
 * Concurrency notes:
 *  - provider_usage rows are created if missing, then locked with
 *    SELECT ... ORDER BY provider_id FOR UPDATE. A deterministic lock order
 *    means concurrent allocations cannot deadlock on each other.
 *  - The rotation cursor row is locked the same way, so two leads for the same
 *    service cannot both read the same cursor and hand out the same rotation slot.
 *  - Quota is enforced from the locked counter, never from a client-side count.
 */
async function attemptAllocation(
  client: PoolClient,
  serviceId: number,
  serviceCode: string
): Promise<AllocationAttempt> {
  const rule = ALLOCATION_RULES[serviceCode];
  if (!rule) throw new UnknownServiceError(`No allocation rule for service ${serviceCode}`);

  const allCodes = [...rule.mandatory, ...rule.pool];
  const { rows: providerRows } = await client.query<ProviderInfo>(
    `SELECT id, code, name, active, monthly_quota
       FROM providers
      WHERE code = ANY($1::text[])
      ORDER BY id`,
    [allCodes]
  );
  if (providerRows.length !== allCodes.length) {
    throw new Error(`Provider configuration is incomplete for ${serviceCode}`);
  }
  const byCode = new Map(providerRows.map((row) => [row.code, row]));
  const providerIds = providerRows.map((row) => row.id);
  const period = currentPeriod();

  // Make sure a counter row exists for every candidate, then lock them in id order.
  await client.query(
    `INSERT INTO provider_usage (provider_id, period, leads_used)
     SELECT unnest($1::int[]), $2, 0
     ON CONFLICT (provider_id, period) DO NOTHING`,
    [providerIds, period]
  );
  const { rows: usageRows } = await client.query<{ provider_id: number; leads_used: number }>(
    `SELECT provider_id, leads_used
       FROM provider_usage
      WHERE period = $1 AND provider_id = ANY($2::int[])
      ORDER BY provider_id
      FOR UPDATE`,
    [period, providerIds]
  );
  const usedByProvider = new Map(usageRows.map((row) => [row.provider_id, row.leads_used]));

  const isEligible = (provider: ProviderInfo) => {
    const used = usedByProvider.get(provider.id) ?? 0;
    return provider.active && used < provider.monthly_quota;
  };
  const describeBlock = (provider: ProviderInfo) => {
    const used = usedByProvider.get(provider.id) ?? 0;
    if (!provider.active) return `${provider.name} is inactive`;
    return `${provider.name} has used its full monthly quota (${used}/${provider.monthly_quota})`;
  };

  const selected: ProviderInfo[] = [];
  const blockers: string[] = [];

  // 1. Mandatory providers for the service.
  for (const code of rule.mandatory) {
    const provider = byCode.get(code)!;
    if (isEligible(provider)) {
      selected.push(provider);
    } else {
      blockers.push(describeBlock(provider));
    }
  }

  // A missing mandatory provider means the rules cannot be honoured. Do not
  // allocate anything; record the lead as pending with the reason.
  if (blockers.length > 0) {
    return { allocated: false, reason: `Mandatory provider unavailable: ${blockers.join('; ')}.` };
  }

  // 2. Rotation slot(s) from the remaining pool.
  const { rows: rotationRows } = await client.query<{ cursor: number }>(
    'SELECT cursor FROM allocation_rotation WHERE service_id = $1 FOR UPDATE',
    [serviceId]
  );
  const cursor = rotationRows[0]?.cursor ?? 0;
  const pool = rule.pool.map((code) => byCode.get(code)!);
  const poolSize = pool.length;

  const picks: ProviderInfo[] = [];
  const skipped: string[] = [];
  for (let offset = 0; offset < poolSize && picks.length < rule.slots; offset += 1) {
    const provider = pool[(cursor + offset) % poolSize];
    if (isEligible(provider)) {
      picks.push(provider);
    } else {
      skipped.push(describeBlock(provider));
    }
  }

  if (picks.length < rule.slots) {
    return {
      allocated: false,
      reason:
        `Only ${picks.length} of ${rule.slots} rotation slot(s) could be filled: ` +
        `${skipped.join('; ')}.`,
    };
  }

  // 3. Commit the allocation: counters, assignments, notification rows.
  for (const provider of [...selected, ...picks]) {
    await client.query(
      `UPDATE provider_usage
          SET leads_used = leads_used + 1
        WHERE provider_id = $1 AND period = $2`,
      [provider.id, period]
    );
  }

  const nextCursor = (cursor + picks.length) % poolSize;
  await client.query('UPDATE allocation_rotation SET cursor = $2 WHERE service_id = $1', [
    serviceId,
    nextCursor,
  ]);

  return { allocated: true, providers: [...selected, ...picks] };
}

/** Creates a lead, then allocates it. Duplicate mobile + service is rejected by the DB. */
export async function createLead(input: LeadInput): Promise<CreateLeadResult> {
  await ensureSchema();

  const result = await withTransaction<CreateLeadResult>(async (client) => {
    const { rows: serviceRows } = await client.query<{ id: number; name: string }>(
      'SELECT id, name FROM services WHERE code = $1',
      [input.serviceCode]
    );
    const service = serviceRows[0];
    if (!service) throw new UnknownServiceError(`Unknown service: ${input.serviceCode}`);

    const { rows: leadRows } = await client.query<{ id: string; created_at: string }>(
      `INSERT INTO leads (customer_name, mobile, city, service_id, description)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ON CONSTRAINT leads_unique_mobile_service DO NOTHING
       RETURNING id, created_at`,
      [input.customerName, input.mobile, input.city, service.id, input.description]
    );

    if (leadRows.length === 0) {
      return {
        status: 'duplicate',
        message:
          'This mobile number has already submitted an enquiry for this service. ' +
          'The same number can submit enquiries for the other services.',
      };
    }

    const lead = leadRows[0];
    const attempt = await attemptAllocation(client, service.id, input.serviceCode);

    if (!attempt.allocated) {
      await client.query(
        `UPDATE leads SET status = 'pending_allocation', pending_reason = $2 WHERE id = $1`,
        [lead.id, attempt.reason]
      );
      return {
        status: 'pending_allocation',
        leadId: lead.id,
        serviceName: service.name,
        reason: attempt.reason,
        createdAt: lead.created_at,
      };
    }

    for (const provider of attempt.providers) {
      await client.query(
        `INSERT INTO lead_assignments (lead_id, provider_id) VALUES ($1, $2)
         ON CONFLICT ON CONSTRAINT lead_assignments_unique DO NOTHING`,
        [lead.id, provider.id]
      );
      await client.query(
        `INSERT INTO notification_events (lead_id, provider_id, channel, status)
         VALUES ($1, $2, 'email', 'pending')
         ON CONFLICT ON CONSTRAINT notification_events_unique DO NOTHING`,
        [lead.id, provider.id]
      );
    }

    return {
      status: 'allocated',
      leadId: lead.id,
      serviceName: service.name,
      assignedProviders: attempt.providers.map((provider) => ({
        id: provider.id,
        name: provider.name,
      })),
      createdAt: lead.created_at,
    };
  });

  // Notifications run after the transaction: a failed email must never roll the lead back.
  if (result.status === 'allocated') {
    await Promise.allSettled(
      result.assignedProviders.map((provider) =>
        sendLeadNotification(result.leadId, provider.id)
      )
    );
  }

  return result;
}

/**
 * Re-runs allocation for a lead that was parked as pending_allocation
 * (for example after a provider subscription reset its quota).
 * It never creates a second assignment for a provider that already has the lead.
 */
export async function retryPendingAllocation(
  leadId: string
): Promise<{ retried: boolean; status: string; reason?: string; assigned?: string[] }> {
  await ensureSchema();

  const result = await withTransaction(async (client) => {
    const { rows } = await client.query<{
      id: string;
      status: string;
      service_id: number;
      service_code: string;
      service_name: string;
    }>(
      `SELECT l.id, l.status, l.service_id, s.code AS service_code, s.name AS service_name
         FROM leads l JOIN services s ON s.id = l.service_id
        WHERE l.id = $1
        FOR UPDATE OF l`,
      [leadId]
    );
    const lead = rows[0];
    if (!lead) return { retried: false, status: 'not_found' };
    if (lead.status !== 'pending_allocation') {
      return { retried: false, status: lead.status };
    }

    const attempt = await attemptAllocation(client, lead.service_id, lead.service_code);
    if (!attempt.allocated) {
      await client.query('UPDATE leads SET pending_reason = $2 WHERE id = $1', [
        lead.id,
        attempt.reason,
      ]);
      return { retried: true, status: 'pending_allocation', reason: attempt.reason };
    }

    for (const provider of attempt.providers) {
      await client.query(
        `INSERT INTO lead_assignments (lead_id, provider_id) VALUES ($1, $2)
         ON CONFLICT ON CONSTRAINT lead_assignments_unique DO NOTHING`,
        [lead.id, provider.id]
      );
      await client.query(
        `INSERT INTO notification_events (lead_id, provider_id, channel, status)
         VALUES ($1, $2, 'email', 'pending')
         ON CONFLICT ON CONSTRAINT notification_events_unique DO NOTHING`,
        [lead.id, provider.id]
      );
    }
    await client.query(
      `UPDATE leads SET status = 'allocated', pending_reason = NULL WHERE id = $1`,
      [lead.id]
    );
    return {
      retried: true,
      status: 'allocated',
      assigned: attempt.providers.map((provider) => provider.name),
    };
  });

  return result;
}

export { TOTAL_SLOTS };
