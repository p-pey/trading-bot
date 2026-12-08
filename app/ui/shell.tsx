'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useTransition } from 'react';
import { Icon, type IconName } from './glyph';

const routes = [
  { href: '/', label: 'Markets', icon: 'markets' },
  { href: '/performance', label: 'Outcomes', icon: 'chart' },
  { href: '/health', label: 'Feed health', icon: 'activity' },
] satisfies { href: string; label: string; icon: IconName }[];

export function Shell({ children, demo }: { children: React.ReactNode; demo: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const route = routes.find(({ href }) => href === pathname) ?? routes[0];
  const viewingCoin = pathname.startsWith('/coins/');

  useEffect(() => {
    const timer = window.setInterval(() => router.refresh(), 30_000);
    return () => window.clearInterval(timer);
  }, [router]);

  return (
    <div className="shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className="sidebar">
        <Link className="brand" href="/">
          <span className="brand-mark">
            <Icon name="logo" />
          </span>
          <span>
            Observatory<small>Signal scanner</small>
          </span>
        </Link>
        <nav className="navigation" aria-label="Main navigation">
          {routes.map(({ href, label, icon }) => (
            <Link
              key={href}
              href={href}
              className="nav-link"
              data-active={route.href === href}
              aria-current={pathname === href ? 'page' : undefined}
            >
              <Icon name={icon} />
              <span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="mode-icon">
            <Icon name={demo ? 'flask' : 'radar'} />
          </div>
          <div>
            <strong>{demo ? 'Demo mode' : 'Market scanner'}</strong>
            <small>{demo ? 'Synthetic observations' : 'Kraken USD spot'}</small>
          </div>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="breadcrumbs">
            <span className="breadcrumb-root">Workspace</span>
            <span className="breadcrumb-root breadcrumb-divider" aria-hidden="true">
              /
            </span>
            {viewingCoin ? (
              <>
                <Link href="/">Markets</Link>
                <span className="breadcrumb-divider" aria-hidden="true">
                  /
                </span>
                <strong>Asset details</strong>
              </>
            ) : (
              <strong>{route.label}</strong>
            )}
          </div>
          <div className="topbar-actions">
            {demo && (
              <span className="demo-tag">
                <Icon name="flask" /> Fixture demo
              </span>
            )}
            <button
              type="button"
              className="icon-button refresh-button"
              aria-label="Refresh data"
              aria-busy={refreshing}
              disabled={refreshing}
              title="Refresh data"
              onClick={() => startRefresh(() => router.refresh())}
            >
              <Icon name="refresh" />
            </button>
          </div>
        </header>
        <main className="page" id="main-content" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
