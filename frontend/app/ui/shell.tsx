'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { Icon, type IconName } from './glyph';
import { readTheme, themeCookie, type Theme } from './theme';

const routes = [
  { href: '/', label: 'Markets', icon: 'markets' },
  { href: '/performance', label: 'Outcomes', icon: 'chart' },
  { href: '/health', label: 'Feed health', icon: 'activity' },
] satisfies { href: string; label: string; icon: IconName }[];

const themeIcons: Record<Theme, IconName> = { system: 'monitor', light: 'sun', dark: 'moon' };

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

  function changeTheme(value: string) {
    const next = readTheme(value);
    setTheme(next);
    document.documentElement.dataset.theme = next;
    document.cookie = `${themeCookie}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }

  function toggleSidebar() {
    const expanded = !sidebarExpanded;
    setSidebarExpanded(expanded);
    document.cookie = `observatory-sidebar=${expanded ? 'expanded' : 'collapsed'}; Path=/; Max-Age=31536000; SameSite=Lax`;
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
          <span>Observatory</span>
        </Link>
        <div className="topbar-actions">
          {demo && (
            <span className="demo-tag" title="Fixture demo">
              <Icon name="flask" /> <span>Demo</span>
            </span>
          )}
          <div className="select-field theme-field">
            <Icon name={themeIcons[theme]} />
            <select
              aria-label="Color theme"
              value={theme}
              onChange={(event) => changeTheme(event.target.value)}
            >
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
            <Icon name="chevron" className="select-chevron" />
          </div>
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
