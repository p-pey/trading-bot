import {
  btcRallyThreshold,
  qualifiesForRallyScreen,
  rallyHours,
  type BtcRallyStats,
} from './btc-rallies.ts';
import {
  HOUR,
  MIN,
  spreadPercent,
  type Asset,
  type Bar,
  type Quote,
  type Timed,
} from './domain.ts';

export const btcExpansionVersion = '1.0';
const minimumTurnover = 1_000_000;

export interface BitcoinExpansion {
  move: number;
  priorHigh: number;
  close: number;
  confirmed: boolean;
}

export interface ExpansionSignal {
  state: 'CONFIRMED' | 'SETUP' | 'WATCH' | 'UNAVAILABLE';
  reason: string;
}

export interface ExpansionRun {
  version: string;
  cutoff: number;
  issued: number;
  expires: number;
  bitcoin: BitcoinExpansion | null;
  signals: Record<string, ExpansionSignal>;
}

export type ExpansionStatus =
  | { state: 'ACTIVE'; run: ExpansionRun }
  | { state: 'EXPIRED'; expiredAt: number }
  | { state: 'MISSED'; cutoff: number }
  | { state: 'PENDING' };

export function expansionStatus(run: ExpansionRun | undefined, missedAt: number | undefined, now: number): ExpansionStatus {
  if (missedAt !== undefined && missedAt > (run?.cutoff ?? 0)) {
    return { state: 'MISSED', cutoff: missedAt };
  }
  if (!run) return { state: 'PENDING' };
  if (run.expires <= now) return { state: 'EXPIRED', expiredAt: run.expires };
  return { state: 'ACTIVE', run };
}

export function bitcoinExpansion(bars: Bar[], hour: number): BitcoinExpansion | null {
  const recent = bars.slice(-25);
  if (recent.length < 25 || recent.some((bar, i) => bar.t !== hour - (25 - i) * HOUR)) return null;
  const close = recent[24].c;
  const fourHoursAgo = recent[24 - rallyHours].c;
  const move = 100 * (close / fourHoursAgo - 1);
  const priorHigh = Math.max(...recent.slice(0, -1).map((bar) => bar.c));
  return { move, priorHigh, close, confirmed: move >= btcRallyThreshold && close > priorHigh };
}

export function expansionSignal(
  asset: Asset,
  stats: BtcRallyStats | null | undefined,
  bitcoin: BitcoinExpansion | null,
  quote: Timed<Quote> | undefined,
  hour: number,
  cutoff: number,
): ExpansionSignal {
  if (!stats || stats.asOf !== hour)
    return { state: 'UNAVAILABLE', reason: 'Incomplete aligned BTC rally history' };
  if (!qualifiesForRallyScreen(stats))
    return {
      state: 'WATCH',
      reason: 'Historical outperformance or current BTC strength is below the setup criteria',
    };
  if (asset.turnover < minimumTurnover)
    return { state: 'WATCH', reason: '24-hour turnover is below $1 million' };

  const spread = spreadPercent(quote?.value);
  if (!quote || quote.at > cutoff || cutoff - quote.at >= 3 * MIN || spread === null)
    return { state: 'UNAVAILABLE', reason: 'Missing or stale quote at cutoff' };
  if (spread > 0.5) return { state: 'WATCH', reason: 'Bid–ask spread exceeds 0.5%' };
  if (!bitcoin) return { state: 'UNAVAILABLE', reason: 'Missing BTC candles at cutoff' };
  if (!bitcoin.confirmed)
    return {
      state: 'SETUP',
      reason: 'Relative strength qualifies. Awaiting a confirmed BTC expansion',
    };
  if (!(stats.relativeFourHours > 0))
    return {
      state: 'SETUP',
      reason: 'BTC expanded. The coin has yet to outperform it over four hours',
    };
  return {
    state: 'CONFIRMED',
    reason: 'BTC broke out and the coin outperformed BTC over four hours',
  };
}
