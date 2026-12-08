import './style.css';
import { Shell } from './ui/shell';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Observatory · Crypto signals',
  description: 'Local public-market signal scanner',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Shell demo={process.env.SCANNER_DEMO === '1'}>{children}</Shell>
      </body>
    </html>
  );
}
