import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import { cookies } from 'next/headers';
import { read } from '../src/api/read-model';
import { AppCardEnvironment } from '../src/app-card-environment';
import { AppConstants } from '../src/app-constants';
import type { Asset } from '../src/domain';
import './style.css';
import { LivePrices } from './ui/live-prices';
import { Shell } from './ui/shell';
import { readTheme, themeCookie } from './ui/theme';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: AppConstants.pageTitle,
  description: AppConstants.description,
};

export default async function Layout({ children }: { children: React.ReactNode; }) {
  const preferences = await cookies();
  const theme = readTheme(preferences.get(themeCookie)?.value);
  const demo = AppCardEnvironment.isDemo();
  const symbols = demo
    ? ''
    : await read('layout', (db) => {
      const assets = db.latest<Asset[]>('universe', 'all')?.value ?? [];
      return assets.length
        ? [...new Set(['BTC', ...assets.map(({ id }) => id)])].sort().join(',')
        : '';
    }, '');

  return (
    <html lang="en" data-theme={theme} className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>
        <Shell
          demo={demo}
          initialTheme={theme}
          initialSidebarExpanded={
            preferences.get(AppConstants.sidebarCookie)?.value !== 'collapsed'
          }
        >
          <LivePrices port={AppCardEnvironment.quotePort} symbols={symbols}>
            {children}
          </LivePrices>
        </Shell>
      </body>
    </html>
  );
}
