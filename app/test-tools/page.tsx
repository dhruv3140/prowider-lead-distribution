'use client';

import React from 'react';

import { useCallback, useEffect, useState } from 'react';

type StatePayload = {
  period: string;
  totals: Record<string, string>;
  quotas: {
    id: number;
    name: string;
    active: boolean;
    monthly_quota: number;
    leads_used: number;
    remaining: number;
    subscription_status: string;
    notify_failing: boolean;
    failed_notifications: string;
  }[];
  pendingAllocations: {
    id: string;
    customer_name: string;
    mobile: string;
    city: string;
    service: string;
    pending_reason: string;
    created_at: string;
  }[];
  failedNotifications: {
    id: number;
    lead_id: string;
    provider: string;
    status: string;
    attempts: number;
    last_error: string;
    customer_name: string;
  }[];
  rotation: { service: string; cursor: number }[];
  paymentEvents: {
    event_id: string;
    provider_id: number | null;
    event_status: string | null;
    signature_valid: boolean;
    processed: boolean;
    outcome: string | null;
    received_at: string;
  }[];
};

export default function TestToolsPage() {
  const [token, setToken] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [state, setState] = useState<StatePayload | null>(null);
  const [output, setOutput] = useState<string>('');
  const [busy, setBusy] = useState<string | null>(null);
  const [providerId, setProviderId] = useState<number>(1);

  const loadState = useCallback(async () => {
    const response = await fetch('/api/test-tools/state', { cache: 'no-store' });
    if (response.ok) {
      setState(await response.json());
      setUnlocked(true);
    } else if (response.status === 401) {
      setUnlocked(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  async function unlock(event: React.FormEvent) {
    event.preventDefault();
    setAuthError(null);
    const response = await fetch('/api/test-tools/auth', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    if (!response.ok) {
      setAuthError('That token is not correct.');
      return;
    }
    setToken('');
    await loadState();
  }

  async function call(label: string, path: string, body: unknown, method = 'POST') {
    setBusy(label);
    setOutput('');
    try {
      const response = await fetch(path, {
        method,
        headers: { 'content-type': 'application/json' },
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      });
      const data = await response.json();
      setOutput(`${label} -> HTTP ${response.status}\n\n${JSON.stringify(data, null, 2)}`);
      await loadState();
    } catch (error) {
      setOutput(`${label} failed: ${String(error)}`);
    } finally {
      setBusy(null);
    }
  }

  if (!unlocked) {
    return (
      <main className="page narrow">
        <h1>Test tools</h1>
        <p className="lede">
          This panel can generate leads and activate subscriptions, so it is locked. Enter the
          test-tools token to continue.
        </p>
        {authError && <div className="alert danger">{authError}</div>}
        <form className="card" onSubmit={unlock}>
          <div className="field">
            <label htmlFor="token">Test tools token</label>
            <input
              id="token"
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="Shared with the evaluator"
              required
            />
          </div>
          <button type="submit">Unlock</button>
        </form>
      </main>
    );
  }

  return (
    <main className="page">
      <h1>Test tools</h1>
      <p className="lede">
        Everything the evaluator needs without Postman. Each button calls the real API, so the results
        here are what the application actually did.
      </p>

      <div className="card">
        <h2>1. Leads</h2>
        <div className="tool-grid">
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() => call('Generate 1 lead', '/api/test-tools/leads', { action: 'generate', count: 1 })}
          >
            Generate a test lead
            <span className="sub">One enquiry through the normal distribution path.</span>
          </button>
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() => call('Generate 10 leads', '/api/test-tools/leads', { action: 'generate', count: 10 })}
          >
            Generate 10 leads simultaneously
            <span className="sub">Ten concurrent enquiries, mixed services.</span>
          </button>
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() => call('Generate 20 leads', '/api/test-tools/leads', { action: 'generate', count: 20 })}
          >
            Generate 20 leads simultaneously
            <span className="sub">Watch quotas hold and the rest park as pending.</span>
          </button>
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() => call('Duplicate race', '/api/test-tools/leads', { action: 'duplicate-race' })}
          >
            Test the duplicate rule
            <span className="sub">Same mobile + service twice at once; one must be rejected.</span>
          </button>
        </div>
      </div>

      <div className="card">
        <h2>2. Payments and webhooks</h2>
        <div className="field" style={{ maxWidth: 260 }}>
          <label htmlFor="provider">Provider for payment tests</label>
          <select
            id="provider"
            value={providerId}
            onChange={(event) => setProviderId(Number(event.target.value))}
          >
            {(state?.quotas ?? []).map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.name}
              </option>
            ))}
          </select>
        </div>
        <div className="tool-grid">
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() => call('Payment success', '/api/test-tools/payments', { action: 'success', providerId })}
          >
            Simulate successful payment
            <span className="sub">Signed webhook: subscription active, quota reset to 10.</span>
          </button>
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() => call('Payment failed', '/api/test-tools/payments', { action: 'failed', providerId })}
          >
            Simulate failed payment
            <span className="sub">Payment recorded as failed, subscription untouched.</span>
          </button>
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() => call('Duplicate webhook', '/api/test-tools/payments', { action: 'duplicate', providerId })}
          >
            Trigger duplicate webhook
            <span className="sub">Same event twice: second is ignored, no second quota reset.</span>
          </button>
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() =>
              call('Invalid signature', '/api/test-tools/payments', { action: 'invalid-signature', providerId })
            }
          >
            Test invalid signature
            <span className="sub">Badly signed event must be rejected with 401.</span>
          </button>
        </div>
      </div>

      <div className="card">
        <h2>3. Recovery and provider switches</h2>
        <div className="tool-grid">
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() => call('Retry notifications', '/api/test-tools/retry', { action: 'notifications' })}
          >
            Retry failed notifications
            <span className="sub">Re-sends only; no new lead assignments.</span>
          </button>
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() =>
              call('Retry pending allocations', '/api/test-tools/retry', { action: 'pending-allocations' })
            }
          >
            Retry pending allocations
            <span className="sub">Re-runs distribution for leads parked earlier.</span>
          </button>
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() =>
              call('Toggle notification failure', '/api/test-tools/providers', { providerId, notifyFailing: true }, 'PATCH')
            }
          >
            Force notifications to fail for the selected provider
            <span className="sub">Then generate a lead and use the retry button.</span>
          </button>
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() =>
              call('Toggle provider inactive', '/api/test-tools/providers', { providerId, active: false }, 'PATCH')
            }
          >
            Mark the selected provider inactive
            <span className="sub">Allocation must skip it; mandatory provider blocks the lead.</span>
          </button>
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() =>
              call('Toggle provider active', '/api/test-tools/providers', { providerId, active: true, notifyFailing: false }, 'PATCH')
            }
          >
            Restore the selected provider
            <span className="sub">Active again, notifications working.</span>
          </button>
          <button
            className="tool-button"
            disabled={busy !== null}
            onClick={() => loadState()}
          >
            Refresh the panels below
            <span className="sub">Re-reads quotas, pending leads and webhook history.</span>
          </button>
        </div>
      </div>

      {output && (
        <div className="card">
          <h2>Last result</h2>
          <pre className="output">{output}</pre>
        </div>
      )}

      <div className="card">
        <h2>Provider quotas ({state?.period})</h2>
        <table>
          <thead>
            <tr>
              <th>Provider</th>
              <th>Active</th>
              <th>Used</th>
              <th>Quota</th>
              <th>Remaining</th>
              <th>Subscription</th>
              <th>Failed notifications</th>
            </tr>
          </thead>
          <tbody>
            {(state?.quotas ?? []).map((provider) => (
              <tr key={provider.id}>
                <td>{provider.name}</td>
                <td>{provider.active ? 'Yes' : 'No'}</td>
                <td>{provider.leads_used}</td>
                <td>{provider.monthly_quota}</td>
                <td>{provider.remaining}</td>
                <td>{provider.subscription_status}</td>
                <td>{provider.failed_notifications}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small muted" style={{ marginTop: 10 }}>
          Rotation cursors: {(state?.rotation ?? []).map((row) => `${row.service}=${row.cursor}`).join(' · ')}
        </p>
      </div>

      <div className="card">
        <h2>Pending allocations ({state?.pendingAllocations.length ?? 0})</h2>
        {(state?.pendingAllocations.length ?? 0) === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            None. Every lead so far has been fully allocated.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Mobile</th>
                <th>Service</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {state!.pendingAllocations.map((lead) => (
                <tr key={lead.id}>
                  <td>{lead.customer_name}</td>
                  <td>{lead.mobile}</td>
                  <td>{lead.service}</td>
                  <td className="small">{lead.pending_reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h2>Failed notifications ({state?.failedNotifications.length ?? 0})</h2>
        {(state?.failedNotifications.length ?? 0) === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            None.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Provider</th>
                <th>Customer</th>
                <th>Attempts</th>
                <th>Last error</th>
              </tr>
            </thead>
            <tbody>
              {state!.failedNotifications.map((notification) => (
                <tr key={notification.id}>
                  <td>{notification.provider}</td>
                  <td>{notification.customer_name}</td>
                  <td>{notification.attempts}</td>
                  <td className="small">{notification.last_error}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h2>Recent webhook events</h2>
        <table>
          <thead>
            <tr>
              <th>Event</th>
              <th>Status</th>
              <th>Signature</th>
              <th>Processed</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {(state?.paymentEvents ?? []).map((event) => (
              <tr key={event.event_id}>
                <td className="mono">{event.event_id.slice(0, 26)}</td>
                <td>{event.event_status}</td>
                <td>{event.signature_valid ? 'valid' : 'invalid'}</td>
                <td>{event.processed ? 'yes' : 'no'}</td>
                <td className="small">{event.outcome}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small muted" style={{ marginTop: 10 }}>
          Totals: {state ? Object.entries(state.totals).map(([key, value]) => `${key}=${value}`).join(' · ') : ''}
        </p>
      </div>
    </main>
  );
}
