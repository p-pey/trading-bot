'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { AppConstants } from '../../src/app-constants';
import { Icon, type IconName } from './glyph';
import { themeCookie, type Theme } from './theme';
import { ThemePicker } from './theme-picker';

const routes = [
  { href: '/', label: 'Markets', icon: 'markets' },
  { href: '/rtm', label: 'RTM analysis', icon: 'layers' },
  { href: '/performance', label: 'Outcomes', icon: 'chart' },
  { href: '/health', label: 'Feed health', icon: 'activity' },
] satisfies { href: string; label: string; icon: IconName }[];

export function Shell({
  children,
  demo,
  initialTheme,
  initialSidebarExpanded,
}: {
  children: React.ReactNode;
  demo: boolean;
  initialTheme: Theme;
  initialSidebarExpanded: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [theme, setTheme] = useState(initialTheme);
  const [sidebarExpanded, setSidebarExpanded] = useState(initialSidebarExpanded);
  const [refreshing, startRefresh] = useTransition();
  const activePath = pathname.startsWith('/coins/') ? '/' : pathname;

  useEffect(() => {
    const timer = window.setInterval(() => router.refresh(), 30_000);
    return () => window.clearInterval(timer);
  }, [router]);

  function changeTheme(next: Theme) {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    document.cookie = `${themeCookie}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }

  function toggleSidebar() {
    const expanded = !sidebarExpanded;
    setSidebarExpanded(expanded);
    document.cookie = `${AppConstants.sidebarCookie}=${expanded ? 'expanded' : 'collapsed'}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }

  return (
    <div className="shell" data-sidebar-expanded={sidebarExpanded}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="topbar">
        <Link className="brand" href="/">
          <span className="brand-mark">
            <Icon name="logo" />
          </span>
          <span>{AppConstants.appName}</span>
        </Link>
        <div className="topbar-actions">
          {demo && (
            <span className="demo-tag" title="Fixture demo">
              <Icon name="flask" /> <span>Demo</span>
            </span>
          )}
          <ThemePicker theme={theme} onChange={changeTheme} />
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
      <aside className="sidebar">
        <button
          type="button"
          className="icon-button sidebar-toggle"
          aria-controls="primary-navigation"
          aria-expanded={sidebarExpanded}
          aria-label={sidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
          title={sidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
          onClick={toggleSidebar}
        >
          <Icon name="sidebar" />
        </button>
        <nav className="navigation" id="primary-navigation" aria-label="Main navigation">
          {routes.map(({ href, label, icon }) => (
            <Link
              key={href}
              href={href}
              className="nav-link"
              data-active={activePath === href}
              aria-current={pathname === href ? 'page' : undefined}
              aria-label={label}
              title={sidebarExpanded ? undefined : label}
            >
              <Icon name={icon} />
              <span className="nav-label">{label}</span>
            </Link>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="mode-icon">
            <Icon name={demo ? 'flask' : 'radar'} />
          </div>
          <div className="sidebar-footer-label">
            <strong>{demo ? 'Demo mode' : 'Market scanner'}</strong>
            <small>{demo ? 'Synthetic observations' : 'Kraken USD spot'}</small>
          </div>
        </div>
      </aside>

      <main className="page" id="main-content" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
