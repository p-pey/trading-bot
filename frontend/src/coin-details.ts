import { HOUR, type Bar, type Quote, type Timed } from './domain.ts';

export const priceRangePeriods = [
  { label: 'Daily', hours: 24 },
  { label: 'Weekly', hours: 7 * 24 },
  { label: 'Monthly', hours: 30 * 24 },
] as const;
export const maxRangeHours = priceRangePeriods[2].hours;

interface PriceRange {
  low: number;
  high: number;
}

export interface PriceRanges {
  asOf: number;
  values: (PriceRange | null)[];
}

export const projectSources = ['CoinPaprika', 'CoinGecko'] as const;
export type ProjectSource = (typeof projectSources)[number];

export interface ProjectProfile {
  name: string;
  description?: string;
  logo?: string | null;
  type?: 'coin' | 'token';
  website?: string;
  sourceCode?: string;
  whitepaper?: string;
  forum?: string;
  reddit?: string;
  source?: { name: ProjectSource; url: string };
}
export interface PriceChanges {
  asOf: number;
  change1h?: number;
  change24h?: number;
}

export function closedPriceChanges(bars?: Bar[]): PriceChanges | undefined {
  const last = bars?.at(-1);
  if (!bars || !last) return;
  const change = (hours: number) => {
    const previous = bars.find((bar) => bar.t === last.t - hours * HOUR)?.c;
    return previous ? 100 * (last.c / previous - 1) : undefined;
  };
  return { asOf: last.t + HOUR, change1h: change(1), change24h: change(24) };
}

export interface MarketProject {
  pair: string;
  profile: ProjectProfile | null;
}

export function priceRanges(bars: Bar[]): PriceRanges | null {
  const last = bars.at(-1);
  if (!last) return null;
  const asOf = last.t + HOUR;
  return {
    asOf,
    values: priceRangePeriods.map(({ hours }) => {
      const recent = bars.slice(-hours);
      if (
        recent.length !== hours ||
        recent.some((bar, index) => bar.t !== asOf - (hours - index) * HOUR)
      )
        return null;
      return {
        low: Math.min(...recent.map((bar) => bar.l)),
        high: Math.max(...recent.map((bar) => bar.h)),
      };
    }),
  };
}

export function fourHourRange(closes: number[], mid: number | null) {
  if (mid === null || mid <= 0) return null;
  const moves: number[] = [];
  for (let i = closes.length - 1; i >= 4; i -= 4) {
    const from = closes[i - 4];
    const to = closes[i];
    if (from > 0 && to > 0) moves.push(Math.abs(Math.log(to / from)));
  }
  if (moves.length < 12) return null;
  moves.sort((a, b) => a - b);
  const middle = Math.floor(moves.length / 2);
  const median = (moves[Math.ceil(moves.length / 2) - 1] + moves[middle]) / 2;
  const factor = Math.exp(median);
  return { low: mid / factor, high: mid * factor, samples: moves.length };
}

export function btcPrice(quote?: Timed<Quote>, bitcoin?: Timed<Quote>, maxSkew = 0) {
  if (!quote || !bitcoin || Math.abs(quote.at - bitcoin.at) > maxSkew) return undefined;
  const base = bitcoin.value.bid + bitcoin.value.ask;
  return base > 0 ? (quote.value.bid + quote.value.ask) / base : undefined;
}
