import { Pool, type PoolClient } from 'pg';
import { SCHEMA_SQL, SERVICES, PROVIDERS, MONTHLY_QUOTA } from './schema';

/**
 * One connection pool per server process. Next.js hot-reloads modules in dev,
 * so the pool is cached on globalThis to avoid leaking connections.
 */
const globalForDb = globalThis as unknown as {
  __prowiderPool?: Pool;
  __prowiderSchemaReady?: Promise<void>;
};

function connectionString(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set. Add it to .env.local (see .env.example) or to the deployment environment variables.'
    );
  }
  return url;
}

export function getPool(): Pool {
  if (!globalForDb.__prowiderPool) {
    const url = connectionString();
    const needsSsl = !/localhost|127\.0\.0\.1/.test(url);
    globalForDb.__prowiderPool = new Pool({
      connectionString: url,
      max: Number(process.env.PGPOOL_MAX ?? 1),
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 15_000,
      statement_timeout: 20_000,
      query_timeout: 20_000,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    });
  }
  return globalForDb.__prowiderPool;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* connection already broken */
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Applies the schema and the initial data set once per process.
 * A Postgres advisory lock keeps concurrent cold starts from racing.
 */
export async function ensureSchema(): Promise<void> {
  if (!globalForDb.__prowiderSchemaReady) {
    globalForDb.__prowiderSchemaReady = (async () => {
      // Fast path: on a warm database the tables already exist, so every request
      // only pays for one cheap catalog lookup instead of taking a lock.
      const pool = getPool();
      const { rows: existing } = await pool.query<{ present: string | null }>(
        "SELECT to_regclass('public.providers')::text AS present"
      );
      if (existing[0]?.present) return;

      const client = await pool.connect();
      try {
        await client.query('SELECT pg_advisory_lock($1)', [872_341_001]);
        const { rows: again } = await client.query<{ present: string | null }>(
          "SELECT to_regclass('public.providers')::text AS present"
        );
        if (again[0]?.present) return;
        try {
          await client.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
        } catch {
          /* pgcrypto already available or not permitted; gen_random_uuid is built in on PG13+ */
        }
        await client.query(SCHEMA_SQL);
        await seedReferenceData(client);
      } finally {
        try {
          await client.query('SELECT pg_advisory_unlock($1)', [872_341_001]);
        } catch {
          /* ignore */
        }
        client.release();
      }
    })().catch((error) => {
      // Let the next request retry instead of caching a failed bootstrap forever.
      globalForDb.__prowiderSchemaReady = undefined;
      throw error;
    });
  }
  return globalForDb.__prowiderSchemaReady;
}

/** Idempotent seed of the 3 services and 8 providers from the assignment brief. */
export async function seedReferenceData(client: PoolClient): Promise<void> {
  for (const service of SERVICES) {
    await client.query(
      `INSERT INTO services (code, name) VALUES ($1, $2)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name`,
      [service.code, service.name]
    );
  }

  for (const provider of PROVIDERS) {
    await client.query(
      `INSERT INTO providers (code, name, email, active, monthly_quota)
       VALUES ($1, $2, $3, TRUE, $4)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name`,
      [provider.code, provider.name, `${provider.code.toLowerCase()}@prowider.test`, MONTHLY_QUOTA]
    );
    const { rows } = await client.query<{ id: number }>(
      'SELECT id FROM providers WHERE code = $1',
      [provider.code]
    );
    const providerId = rows[0].id;
    for (const serviceCode of provider.services) {
      await client.query(
        `INSERT INTO provider_services (provider_id, service_id)
         SELECT $1, id FROM services WHERE code = $2
         ON CONFLICT DO NOTHING`,
        [providerId, serviceCode]
      );
    }
  }

  for (const service of SERVICES) {
    await client.query(
      `INSERT INTO allocation_rotation (service_id)
       SELECT id FROM services WHERE code = $1
       ON CONFLICT (service_id) DO NOTHING`,
      [service.code]
    );
  }
}

/** Current quota period, e.g. "2026-12". Quotas reset per calendar month (UTC). */
export function currentPeriod(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export type ProviderRow = {
  id: number;
  code: string;
  name: string;
  email: string | null;
  active: boolean;
  monthly_quota: number;
  notify_failing: boolean;
};
