/**
 * Database schema (PostgreSQL 13+).
 *
 * The DDL is idempotent and is applied automatically on first use
 * (see lib/db.ts -> ensureSchema). The same statements live in db/schema.sql
 * so they can be applied by hand with psql.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS services (
  id          SERIAL PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS providers (
  id             SERIAL PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL UNIQUE,
  email          TEXT,
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  monthly_quota  INTEGER NOT NULL DEFAULT 10 CHECK (monthly_quota >= 0),
  notify_failing BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS provider_services (
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  service_id  INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  PRIMARY KEY (provider_id, service_id)
);

CREATE TABLE IF NOT EXISTS leads (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_name  TEXT NOT NULL,
  mobile         TEXT NOT NULL,
  city           TEXT NOT NULL,
  service_id     INTEGER NOT NULL REFERENCES services(id),
  description    TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'allocated'
                 CHECK (status IN ('allocated', 'pending_allocation')),
  pending_reason TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Duplicate rule enforced by the database itself: one enquiry per mobile + service.
  CONSTRAINT leads_unique_mobile_service UNIQUE (mobile, service_id)
);

CREATE INDEX IF NOT EXISTS leads_created_at_idx ON leads (created_at DESC);
CREATE INDEX IF NOT EXISTS leads_service_idx ON leads (service_id);
CREATE INDEX IF NOT EXISTS leads_status_idx ON leads (status);

CREATE TABLE IF NOT EXISTS lead_assignments (
  id          BIGSERIAL PRIMARY KEY,
  lead_id     UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  provider_id INTEGER NOT NULL REFERENCES providers(id),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- No provider can receive the same lead twice.
  CONSTRAINT lead_assignments_unique UNIQUE (lead_id, provider_id)
);

CREATE INDEX IF NOT EXISTS lead_assignments_provider_idx ON lead_assignments (provider_id);

-- Monthly quota counters. One row per provider per period (YYYY-MM).
CREATE TABLE IF NOT EXISTS provider_usage (
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  period      TEXT NOT NULL,
  leads_used  INTEGER NOT NULL DEFAULT 0 CHECK (leads_used >= 0),
  PRIMARY KEY (provider_id, period)
);

-- Persistent rotation cursor per service so fair distribution survives restarts.
CREATE TABLE IF NOT EXISTS allocation_rotation (
  service_id INTEGER PRIMARY KEY REFERENCES services(id) ON DELETE CASCADE,
  cursor     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS payments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  amount      NUMERIC(10, 2) NOT NULL DEFAULT 0,
  currency    TEXT NOT NULL DEFAULT 'INR',
  status      TEXT NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'success', 'failed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  provider_id     INTEGER PRIMARY KEY REFERENCES providers(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'inactive'
                  CHECK (status IN ('inactive', 'active')),
  activated_at    TIMESTAMPTZ,
  last_payment_id UUID,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every webhook delivery that reached us, valid or not. event_id is UNIQUE:
-- that is what makes duplicate webhook processing impossible.
CREATE TABLE IF NOT EXISTS payment_events (
  id              BIGSERIAL PRIMARY KEY,
  event_id        TEXT NOT NULL UNIQUE,
  payment_id      UUID,
  provider_id     INTEGER,
  event_status    TEXT,
  signature_valid BOOLEAN NOT NULL,
  processed       BOOLEAN NOT NULL DEFAULT FALSE,
  outcome         TEXT,
  payload         JSONB,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notification_events (
  id          BIGSERIAL PRIMARY KEY,
  lead_id     UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  channel     TEXT NOT NULL DEFAULT 'email',
  status      TEXT NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'sent', 'failed')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT notification_events_unique UNIQUE (lead_id, provider_id, channel)
);

CREATE INDEX IF NOT EXISTS notification_events_status_idx ON notification_events (status);
`;

export const SERVICES = [
  { code: 'SERVICE_1', name: 'Service 1' },
  { code: 'SERVICE_2', name: 'Service 2' },
  { code: 'SERVICE_3', name: 'Service 3' },
] as const;

export const PROVIDERS = [
  { code: 'PROVIDER_1', name: 'Provider 1', services: ['SERVICE_1', 'SERVICE_3'] },
  { code: 'PROVIDER_2', name: 'Provider 2', services: ['SERVICE_1', 'SERVICE_3'] },
  { code: 'PROVIDER_3', name: 'Provider 3', services: ['SERVICE_1', 'SERVICE_3'] },
  { code: 'PROVIDER_4', name: 'Provider 4', services: ['SERVICE_1', 'SERVICE_3'] },
  { code: 'PROVIDER_5', name: 'Provider 5', services: ['SERVICE_2', 'SERVICE_3'] },
  { code: 'PROVIDER_6', name: 'Provider 6', services: ['SERVICE_2', 'SERVICE_3'] },
  { code: 'PROVIDER_7', name: 'Provider 7', services: ['SERVICE_2', 'SERVICE_3'] },
  { code: 'PROVIDER_8', name: 'Provider 8', services: ['SERVICE_2', 'SERVICE_3'] },
] as const;

export const MONTHLY_QUOTA = 10;

/**
 * Allocation rules, keyed by service code.
 *  mandatory: providers that must receive every lead for the service.
 *  pool:      providers the remaining slots rotate through.
 *  slots:     how many slots come from the rotation pool.
 */
export const ALLOCATION_RULES: Record<
  string,
  { mandatory: string[]; pool: string[]; slots: number }
> = {
  SERVICE_1: { mandatory: ['PROVIDER_1'], pool: ['PROVIDER_2', 'PROVIDER_3', 'PROVIDER_4'], slots: 2 },
  SERVICE_2: { mandatory: ['PROVIDER_5'], pool: ['PROVIDER_6', 'PROVIDER_7', 'PROVIDER_8'], slots: 2 },
  SERVICE_3: {
    mandatory: ['PROVIDER_1', 'PROVIDER_4'],
    pool: ['PROVIDER_2', 'PROVIDER_3', 'PROVIDER_5', 'PROVIDER_6', 'PROVIDER_7', 'PROVIDER_8'],
    slots: 1,
  },
};

export const TOTAL_SLOTS = 3;
