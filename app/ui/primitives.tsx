import type { ReactNode } from 'react';
import { Icon, type IconName } from './glyph';

const statusIcons: Record<string, IconName> = {
  BULLISH: 'northeast',
  BEARISH: 'southeast',
  WATCH: 'minus',
  'INSUFFICIENT DATA': 'alert',
  EXPIRED: 'clock',
  PENDING: 'clock',
  STALE: 'alert',
  OK: 'check',
  ERROR: 'alert',
};

export function Status({ state }: { state: string }) {
  const label =
    state === 'OK'
      ? 'Operational'
      : state === 'INSUFFICIENT DATA'
        ? 'Insufficient data'
        : state.charAt(0) + state.slice(1).toLowerCase();
  return (
    <span className="status" data-state={state}>
      <Icon name={statusIcons[state] ?? 'minus'} />
      {label}
    </span>
  );
}

export function Metric({
  icon,
  label,
  value,
  note,
}: {
  icon: IconName;
  label: string;
  value: ReactNode;
  note?: ReactNode;
}) {
  return (
    <article className="glass metric">
      <div className="metric-label">
        <span className="metric-icon">
          <Icon name={icon} />
        </span>
        {label}
      </div>
      <strong className="metric-value">{value}</strong>
      {note && <div className="metric-note">{note}</div>}
    </article>
  );
}

export function EmptyState({
  icon,
  title,
  children,
}: {
  icon: IconName;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Icon name={icon} />
      </span>
      <strong>{title}</strong>
      {children && <div className="empty-copy">{children}</div>}
    </div>
  );
}

export function PageIntro({
  label,
  title,
  children,
}: {
  label: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="page-intro enter">
      <span className="eyebrow">{label}</span>
      <h1>{title}</h1>
      <div className="page-intro-copy">{children}</div>
    </div>
  );
}

const coinNames: Partial<Record<string, string>> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  XRP: 'XRP',
  DOGE: 'Dogecoin',
  ADA: 'Cardano',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
  DOT: 'Polkadot',
  LTC: 'Litecoin',
  BCH: 'Bitcoin Cash',
  XMR: 'Monero',
  HBAR: 'Hedera',
  XLM: 'Stellar',
  SUI: 'Sui',
  UNI: 'Uniswap',
  AAVE: 'Aave',
  TRX: 'TRON',
  ATOM: 'Cosmos',
  NEAR: 'NEAR Protocol',
  ETC: 'Ethereum Classic',
  BNB: 'BNB',
  ZEC: 'Zcash',
  OP: 'Optimism',
  ARB: 'Arbitrum',
  FIL: 'Filecoin',
  TON: 'Toncoin',
  XTZ: 'Tezos',
  SHIB: 'Shiba Inu',
  PEPE: 'Pepe',
  ENS: 'Ethereum Name Service',
  INJ: 'Injective',
};

const coinSymbols: Partial<Record<string, string>> = {
  BTC: '₿',
  ETH: '◆',
  SOL: '≋',
  DOGE: 'Ð',
  LTC: 'Ł',
  ADA: '✳',
  XRP: '×',
  XMR: 'ɱ',
};

export function coinName(id: string) {
  return coinNames[id];
}

export function CoinMark({ id }: { id: string }) {
  return (
    <span className="coin-mark" data-coin={id} aria-hidden="true">
      {coinSymbols[id] ?? id.slice(0, 2)}
    </span>
  );
}
