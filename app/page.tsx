export default function HomePage() {
  return (
    <main className="page">
      <h1>Prowider - lead generation and automatic distribution</h1>
      <p className="lede">
        A customer submits an enquiry. The system saves it, picks the three providers the allocation
        rules call for, respects monthly quotas and shows the lead on those providers&apos; dashboards
        without a refresh.
      </p>

      <div className="grid three">
        <a className="card" href="/request-service">
          <h2>Request a service</h2>
          <p className="muted">
            The public enquiry form. One enquiry per mobile number per service, enforced by a unique
            constraint in PostgreSQL.
          </p>
          <span className="badge info">Customer</span>
        </a>
        <a className="card" href="/dashboard">
          <h2>Provider dashboard</h2>
          <p className="muted">
            All eight providers with their quota, leads received, search, service filter and
            pagination. Updates live.
          </p>
          <span className="badge info">Provider</span>
        </a>
        <a className="card" href="/test-tools">
          <h2>Test tools</h2>
          <p className="muted">
            Generate 1, 10 or 20 simultaneous leads, simulate payments and duplicate webhooks, retry
            failed notifications. Token protected.
          </p>
          <span className="badge warn">Restricted</span>
        </a>
      </div>

      <div className="card" style={{ marginTop: 24 }}>
        <h2>Allocation rules in force</h2>
        <table>
          <thead>
            <tr>
              <th>Service</th>
              <th>Mandatory providers</th>
              <th>Rotating slots</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Service 1</td>
              <td>Provider 1</td>
              <td>2 of Provider 2, 3, 4</td>
            </tr>
            <tr>
              <td>Service 2</td>
              <td>Provider 5</td>
              <td>2 of Provider 6, 7, 8</td>
            </tr>
            <tr>
              <td>Service 3</td>
              <td>Provider 1 and Provider 4</td>
              <td>1 of Provider 2, 3, 5, 6, 7, 8</td>
            </tr>
          </tbody>
        </table>
        <p className="small muted" style={{ marginTop: 12 }}>
          Every lead goes to exactly three providers, no provider receives the same lead twice, and no
          provider goes past its monthly quota of 10. If a mandatory provider cannot take the lead, the
          lead is parked as <em>pending allocation</em> with the reason recorded instead of breaking the
          rules.
        </p>
      </div>
    </main>
  );
}
