import './style.css';
import Link from 'next/link';
import { Refresh } from './refresh';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Observatory · Crypto signals',
  description: 'Local public-market signal scanner',
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header>
          <strong>◈ &nbsp; Observatory</strong>
          <nav>
            <Link href="/">Markets</Link>
            <Link href="/health">Feed health</Link>
            <Link href="/performance">Outcomes</Link>
          </nav>
        </header>
        <main>
          {process.env.SCANNER_DEMO === '1' && (
            <aside>Fixture demo · synthetic market observations</aside>
          )}
          {children}
        </main>
        <Refresh />
      </body>
    </html>
  );
}
