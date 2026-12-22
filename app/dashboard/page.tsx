'use client';

import React from 'react';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type Lead = {
  id: string;
  customerName: string;
  mobile: string;
  city: string;
  description: string;
  service: string;
  serviceCode: string;
  receivedAt: string;
};

type Provider = {
  id: number;
  code: string;
  name: string;
  active: boolean;
  services: string[];
  monthlyQuota: number;
  leadsUsedThisMonth: number;
  remainingQuota: number;
  totalLeadsReceived: number;
  subscription: { status: string; activatedAt: string | null };
  leads: Lead[];
  filteredLeadsTotal: number;
  totalPages: number;
};

type DashboardPayload = {
  period: string;
  generatedAt: string;
  pendingAllocations: number;
  providers: Provider[];
};

const POLL_MS = 3000;

function formatDate(value: string): string {
  const date = new Date(value);
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [service, setService] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [freshProviders, setFreshProviders] = useState<Set<number>>(new Set());
  const seenLeadIds = useRef<Set<string>>(new Set());
  const firstLoad = useRef(true);

  // Debounce the search box so typing does not hammer the API.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (service) params.set('service', service);
      params.set('page', String(page));
      params.set('pageSize', '5');
      const response = await fetch(`/api/providers?${params.toString()}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('Dashboard request failed');
      const payload: DashboardPayload = await response.json();

      // Work out which provider cards gained a lead since the previous poll.
      const touched = new Set<number>();
      if (!firstLoad.current) {
        for (const provider of payload.providers) {
          for (const lead of provider.leads) {
            if (!seenLeadIds.current.has(lead.id)) touched.add(provider.id);
          }
        }
      }
      for (const provider of payload.providers) {
        for (const lead of provider.leads) seenLeadIds.current.add(lead.id);
      }
      firstLoad.current = false;

      setData(payload);
      setError(null);
      setLastUpdated(new Date().toLocaleTimeString('en-IN'));
      if (touched.size > 0) {
        setFreshProviders(touched);
        setTimeout(() => setFreshProviders(new Set()), 1500);
      }
    } catch {
      setError('Could not refresh the dashboard. Retrying automatically.');
    } finally {
      setLoading(false);
    }
  }, [search, service, page]);

  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const periodLabel = useMemo(() => {
    if (!data?.period) return '';
    const [year, month] = data.period.split('-');
    return new Date(Number(year), Number(month) - 1, 1).toLocaleString('en-IN', {
      month: 'long',
      year: 'numeric',
    });
  }, [data?.period]);

  return (
    <main className="page">
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h1 style={{ marginBottom: 0 }}>Provider dashboard</h1>
        <span className="badge ok">
          <span className="live-dot" /> Live
        </span>
        <span className="small muted">
          {lastUpdated ? `Updated ${lastUpdated}` : 'Loading...'} · quota period {periodLabel} · refresh
          every {POLL_MS / 1000}s
        </span>
      </div>
      <p className="lede" style={{ marginTop: 8 }}>
        All eight providers in one place. New leads appear here on their own, without reloading the page.
      </p>

      {error && <div className="alert danger">{error}</div>}
      {data && data.pendingAllocations > 0 && (
        <div className="alert warn">
          {data.pendingAllocations} lead{data.pendingAllocations === 1 ? '' : 's'} parked as pending
          allocation because the rules could not be honoured. See{' '}
          <a href="/test-tools">test tools</a> for the reasons and the retry.
        </div>
      )}

      <div className="card">
        <div className="toolbar">
          <div className="field">
            <label htmlFor="search">Search leads</label>
            <input
              id="search"
              type="text"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Name, mobile, city or description"
            />
          </div>
          <div className="field">
            <label htmlFor="service">Service</label>
            <select
              id="service"
              value={service}
              onChange={(event) => {
                setService(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All services</option>
              <option value="SERVICE_1">Service 1</option>
              <option value="SERVICE_2">Service 2</option>
              <option value="SERVICE_3">Service 3</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="page">Page</label>
            <select
              id="page"
              value={page}
              onChange={(event) => setPage(Number(event.target.value))}
            >
              {Array.from({ length: Math.max(data?.providers[0]?.totalPages ?? 1, 1) }, (_, index) => (
                <option key={index + 1} value={index + 1}>
                  {index + 1}
                </option>
              ))}
            </select>
          </div>
          <div className="spacer" />
          <button
            className="secondary"
            onClick={() => {
              setSearchInput('');
              setService('');
              setPage(1);
            }}
          >
            Reset filters
          </button>
          <button className="secondary" onClick={load} disabled={loading}>
            Refresh now
          </button>
        </div>

        <p className="small muted" style={{ margin: 0 }}>
          Showing up to 5 leads per provider per page, newest first. Search and the service filter apply
          to the lead lists below.
        </p>
      </div>

      <div className="grid two" style={{ marginTop: 16 }}>
        {(data?.providers ?? []).map((provider) => {
          const usedPercent = provider.monthlyQuota
            ? Math.min((provider.leadsUsedThisMonth / provider.monthlyQuota) * 100, 100)
            : 0;
          return (
            <section
              key={provider.id}
              className={`provider-card${freshProviders.has(provider.id) ? ' new-lead' : ''}`}
            >
              <header>
                <h3>{provider.name}</h3>
                {provider.active ? (
                  <span className="badge ok">Active</span>
                ) : (
                  <span className="badge danger">Inactive</span>
                )}
                <span className={`badge ${provider.subscription.status === 'active' ? 'info' : ''}`}>
                  {provider.subscription.status === 'active' ? 'Subscribed' : 'No subscription'}
                </span>
              </header>

              <p className="small muted" style={{ margin: '0 0 8px' }}>
                Services offered: {provider.services.join(', ') || 'none'}
              </p>

              <div className="quota-bar">
                <span
                  className={provider.leadsUsedThisMonth >= provider.monthlyQuota ? 'full' : ''}
                  style={{
                    width: `${usedPercent}%`,
                    background:
                      provider.leadsUsedThisMonth >= provider.monthlyQuota ? undefined : undefined,
                  }}
                />
              </div>

              <div className="stat-row" style={{ marginTop: 12 }}>
                <div className="stat">
                  <div className="value">{provider.monthlyQuota}</div>
                  <div className="label">Monthly quota</div>
                </div>
                <div className="stat">
                  <div className="value">{provider.leadsUsedThisMonth}</div>
                  <div className="label">Used this month</div>
                </div>
                <div className="stat">
                  <div className="value">{provider.remainingQuota}</div>
                  <div className="label">Remaining</div>
                </div>
                <div className="stat">
                  <div className="value">{provider.totalLeadsReceived}</div>
                  <div className="label">Total received</div>
                </div>
              </div>

              <h3 style={{ marginTop: 16, marginBottom: 8, fontSize: 14 }}>
                Leads received ({provider.filteredLeadsTotal})
              </h3>
              {provider.leads.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No leads match the current filters.
                </p>
              ) : (
                <ul className="lead-list">
                  {provider.leads.map((lead) => (
                    <li key={lead.id}>
                      <div className="lead-top">
                        <span className="lead-name">{lead.customerName}</span>
                        <span className="badge info">{lead.service}</span>
                        <span className="small muted">{formatDate(lead.receivedAt)}</span>
                      </div>
                      <div className="small">
                        {lead.mobile} · {lead.city}
                      </div>
                      <div className="lead-desc">{lead.description}</div>
                    </li>
                  ))}
                </ul>
              )}

              <div className="pager">
                <button
                  className="secondary small"
                  onClick={() => setPage((current) => Math.max(current - 1, 1))}
                  disabled={page <= 1}
                >
                  Previous
                </button>
                <span className="muted">
                  Page {page} of {provider.totalPages}
                </span>
                <button
                  className="secondary small"
                  onClick={() => setPage((current) => Math.min(current + 1, provider.totalPages))}
                  disabled={page >= provider.totalPages}
                >
                  Next
                </button>
              </div>
            </section>
          );
        })}
      </div>

      {loading && !data && <p className="muted">Loading providers...</p>}
    </main>
  );
}
