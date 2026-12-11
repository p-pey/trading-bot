import { cookies } from 'next/headers';
import { read } from '../src/api/read-model';
import type { Asset } from '../src/domain';
import './style.css';
import { LivePrices } from './ui/live-prices';
import { Shell } from './ui/shell';
import { readTheme, themeCookie } from './ui/theme';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Observatory · Crypto signals',
  description: 'Local public-market signal scanner',
};

export default async function Layout({ children }: { children: React.ReactNode; }) {
  const preferences = await cookies();
  const theme = readTheme(preferences.get(themeCookie)?.value);
  const demo = process.env.SCANNER_DEMO === '1';
  const symbols = demo
    ? ''
    : await read('layout', (db) => {
      const assets = db.latest<Asset[]>('universe', 'all')?.value ?? [];
      return assets.length
        ? [...new Set(['BTC', ...assets.map(({ id }) => id)])].sort().join(',')
        : '';
    }, '');

  return (
    <html lang="en" data-theme={theme}>
      <body>
        <Shell
          demo={demo}
          initialTheme={theme}
          initialSidebarExpanded={preferences.get('observatory-sidebar')?.value !== 'collapsed'}
        >
          <LivePrices port={process.env.QUOTE_PORT} symbols={symbols}>
            {children}
          </LivePrices>
        </Shell>
      </body>
    </html>
  );
}
