#!/usr/bin/env node
/* Seeds the 3 services, 8 providers and rotation rows from the assignment brief. */
const { Client } = require('pg');

const SERVICES = [
  ['SERVICE_1', 'Service 1'],
  ['SERVICE_2', 'Service 2'],
  ['SERVICE_3', 'Service 3'],
];

const PROVIDERS = [
  ['PROVIDER_1', 'Provider 1', ['SERVICE_1', 'SERVICE_3']],
  ['PROVIDER_2', 'Provider 2', ['SERVICE_1', 'SERVICE_3']],
  ['PROVIDER_3', 'Provider 3', ['SERVICE_1', 'SERVICE_3']],
  ['PROVIDER_4', 'Provider 4', ['SERVICE_1', 'SERVICE_3']],
  ['PROVIDER_5', 'Provider 5', ['SERVICE_2', 'SERVICE_3']],
  ['PROVIDER_6', 'Provider 6', ['SERVICE_2', 'SERVICE_3']],
  ['PROVIDER_7', 'Provider 7', ['SERVICE_2', 'SERVICE_3']],
  ['PROVIDER_8', 'Provider 8', ['SERVICE_2', 'SERVICE_3']],
];

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('DATABASE_URL is not set.');
    process.exit(1);
  }
  const client = new Client({
    connectionString,
    ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    await client.query('BEGIN');
    for (const [code, name] of SERVICES) {
      await client.query(
        `INSERT INTO services (code, name) VALUES ($1, $2)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name`,
        [code, name]
      );
    }
    for (const [code, name, services] of PROVIDERS) {
      await client.query(
        `INSERT INTO providers (code, name, email, active, monthly_quota)
         VALUES ($1, $2, $3, TRUE, 10)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name`,
        [code, name, `${code.toLowerCase()}@prowider.test`]
      );
      for (const serviceCode of services) {
        await client.query(
          `INSERT INTO provider_services (provider_id, service_id)
           SELECT p.id, s.id FROM providers p, services s
            WHERE p.code = $1 AND s.code = $2
           ON CONFLICT DO NOTHING`,
          [code, serviceCode]
        );
      }
    }
    for (const [code] of SERVICES) {
      await client.query(
        `INSERT INTO allocation_rotation (service_id)
         SELECT id FROM services WHERE code = $1
         ON CONFLICT (service_id) DO NOTHING`,
        [code]
      );
    }
    await client.query('COMMIT');
    console.log('Seeded 3 services and 8 providers.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
