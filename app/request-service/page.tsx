'use client';

import React from 'react';

import { useState } from 'react';

type SubmitState =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'allocated'; leadId: string; serviceName: string; providers: { id: number; name: string }[] }
  | { kind: 'pending'; leadId: string; serviceName: string; reason: string }
  | { kind: 'duplicate'; message: string }
  | { kind: 'error'; message: string; fields?: Record<string, string> };

const SERVICES = [
  { code: 'SERVICE_1', label: 'Service 1' },
  { code: 'SERVICE_2', label: 'Service 2' },
  { code: 'SERVICE_3', label: 'Service 3' },
];

export default function RequestServicePage() {
  const [form, setForm] = useState({
    customerName: '',
    mobile: '',
    city: '',
    serviceCode: '',
    description: '',
  });
  const [state, setState] = useState<SubmitState>({ kind: 'idle' });

  const update =
    (key: keyof typeof form) =>
    (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      setForm((current) => ({ ...current, [key]: event.target.value }));
    };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setState({ kind: 'submitting' });
    try {
      const response = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await response.json();
      if (response.status === 409) {
        setState({ kind: 'duplicate', message: data.message });
        return;
      }
      if (response.status === 422) {
        setState({ kind: 'error', message: data.error ?? 'Please check the form.', fields: data.fields });
        return;
      }
      if (!response.ok) {
        setState({ kind: 'error', message: data.error ?? 'Something went wrong.' });
        return;
      }
      if (data.status === 'allocated') {
        setState({
          kind: 'allocated',
          leadId: data.leadId,
          serviceName: data.serviceName,
          providers: data.assignedProviders,
        });
        setForm({ customerName: '', mobile: '', city: '', serviceCode: '', description: '' });
      } else {
        setState({
          kind: 'pending',
          leadId: data.leadId,
          serviceName: data.serviceName,
          reason: data.reason,
        });
        setForm({ customerName: '', mobile: '', city: '', serviceCode: '', description: '' });
      }
    } catch {
      setState({ kind: 'error', message: 'Network error. Please try again.' });
    }
  }

  const fieldError = state.kind === 'error' ? state.fields ?? {} : {};

  return (
    <main className="page narrow">
      <h1>Request a service</h1>
      <p className="lede">
        Submit an enquiry and it is saved and distributed to three providers straight away. You do not
        choose the provider: the allocation rules decide. The same mobile number can enquire about each
        service once.
      </p>

      {state.kind === 'allocated' && (
        <div className="alert ok">
          <strong>Enquiry saved and distributed.</strong> Reference{' '}
          <span className="mono">{state.leadId.slice(0, 8)}</span> for {state.serviceName}. Sent to{' '}
          {state.providers.map((provider) => provider.name).join(', ')}.
        </div>
      )}
      {state.kind === 'pending' && (
        <div className="alert warn">
          <strong>Enquiry saved, allocation pending.</strong> Reference{' '}
          <span className="mono">{state.leadId.slice(0, 8)}</span>. Reason: {state.reason} The lead is kept
          safely and will be allocated when a provider is available again.
        </div>
      )}
      {state.kind === 'duplicate' && (
        <div className="alert danger">
          <strong>Duplicate enquiry.</strong> {state.message}
        </div>
      )}
      {state.kind === 'error' && (
        <div className="alert danger">
          <strong>Could not submit.</strong> {state.message}
        </div>
      )}

      <form className="card" onSubmit={submit}>
        <div className="field">
          <label htmlFor="customerName">Customer name</label>
          <input id="customerName" type="text" value={form.customerName} onChange={update('customerName')} placeholder="Full name" required />
          {fieldError.customerName && <div className="error">{fieldError.customerName}</div>}
        </div>

        <div className="field">
          <label htmlFor="mobile">Mobile number</label>
          <input id="mobile" type="tel" value={form.mobile} onChange={update('mobile')} placeholder="10-digit mobile number" required />
          {fieldError.mobile ? (
            <div className="error">{fieldError.mobile}</div>
          ) : (
            <div className="hint">One enquiry per mobile number per service.</div>
          )}
        </div>

        <div className="field">
          <label htmlFor="city">City</label>
          <input id="city" type="text" value={form.city} onChange={update('city')} placeholder="City" required />
          {fieldError.city && <div className="error">{fieldError.city}</div>}
        </div>

        <div className="field">
          <label htmlFor="serviceCode">Service type</label>
          <select id="serviceCode" value={form.serviceCode} onChange={update('serviceCode')} required>
            <option value="">Choose a service</option>
            {SERVICES.map((service) => (
              <option key={service.code} value={service.code}>
                {service.label}
              </option>
            ))}
          </select>
          {fieldError.serviceCode && <div className="error">{fieldError.serviceCode}</div>}
        </div>

        <div className="field">
          <label htmlFor="description">Description of the requirement</label>
          <textarea id="description" value={form.description} onChange={update('description')} placeholder="What do you need done?" required />
          {fieldError.description && <div className="error">{fieldError.description}</div>}
        </div>

        <div className="button-row">
          <button type="submit" disabled={state.kind === 'submitting'}>
            {state.kind === 'submitting' ? 'Submitting...' : 'Submit enquiry'}
          </button>
          <a className="small" href="/dashboard">
            See the provider dashboard
          </a>
        </div>
      </form>
    </main>
  );
}
