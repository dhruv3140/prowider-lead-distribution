import React from 'react';
import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Prowider - Lead Generation & Automatic Distribution',
  description:
    'Mini lead distribution system: customer enquiries, automatic provider allocation, provider dashboards, subscriptions and payment webhooks.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <div className="inner">
            <a className="brand" href="/">
              Pro<span>vider</span>
            </a>
            <nav className="site-nav">
              <a href="/request-service">Request a service</a>
              <a href="/dashboard">Provider dashboard</a>
              <a href="/test-tools">Test tools</a>
            </nav>
          </div>
        </header>
        {children}
        <footer className="site-footer">
          Prowider - full stack internship evaluation build. Next.js, PostgreSQL, transactional lead
          distribution, signed payment webhooks.
        </footer>
      </body>
    </html>
  );
}
