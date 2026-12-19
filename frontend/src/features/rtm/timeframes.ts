import { DAY, WEEK, type DailyPrice } from '../../rtm-types.ts';

export type TimeframeKey = 'yearly' | 'monthly' | 'weekly' | 'daily' | 'hourly';

export interface TimeframeCandle extends DailyPrice {
  complete: boolean;
  currentPeriod: boolean;
  periodStart: number;
  periodEnd: number;
}

export interface TimeframeView {
  key: TimeframeKey;
  label: string;
  intervalLabel: string;
  source: string;
  candles: TimeframeCandle[];
  count: number;
  firstAt?: number;
  lastAt?: number;
  latest?: TimeframeCandle;
  previous?: TimeframeCandle;
  changePct?: number;
  mean?: number;
  meanCount?: number;
  meanDeltaPct?: number;
  rangeLow?: number;
  rangeHigh?: number;
  rangeCount?: number;
  rangePosition?: number;
  gaps: number;
}

export interface BuildRtmTimeframesInput {
  hourly: DailyPrice[];
  daily: DailyPrice[];
  weeklyFallback: DailyPrice[];
  dailySource: string;
  weeklySource: string;
  hourlySource: string;
  now: number;
}

const highOf = (price: DailyPrice) => price.high ?? price.close;
const lowOf = (price: DailyPrice) => price.low ?? price.close;

function utcPeriodStart(at: number, key: 'weekly' | 'monthly' | 'yearly') {
  const dayStart = at - DAY;
  const date = new Date(dayStart);
  if (key === 'yearly') return Date.UTC(date.getUTCFullYear(), 0, 1);
  if (key === 'monthly') return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - mondayOffset * DAY;
}

function utcPeriodEnd(start: number, key: 'weekly' | 'monthly' | 'yearly') {
  if (key === 'weekly') return start + WEEK;
  const date = new Date(start);
  return key === 'monthly'
    ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)
    : Date.UTC(date.getUTCFullYear() + 1, 0, 1);
}

function aggregateDaily(prices: DailyPrice[], key: 'weekly' | 'monthly' | 'yearly', now: number) {
  const buckets = new Map<number, {
    start: number;
    end: number;
    firstAt: number;
    lastAt: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    hasVolume: boolean;
  }>();
  const ordered = prices
    .filter(({ at, close }) => Number.isSafeInteger(at) && at > 0 && at <= now && Number.isFinite(close) && close > 0)
    .toSorted((a, b) => a.at - b.at);

  for (const price of ordered) {
    const start = utcPeriodStart(price.at, key);
    const end = utcPeriodEnd(start, key);
    const previous = buckets.get(start);
    const open = price.open ?? price.close;
    if (!previous) {
      buckets.set(start, {
        start,
        end,
        firstAt: price.at,
        lastAt: price.at,
        open,
        high: highOf(price),
        low: lowOf(price),
        close: price.close,
        volume: price.volume ?? 0,
        hasVolume: price.volume !== undefined,
      });
      continue;
    }
    previous.lastAt = price.at;
    previous.high = Math.max(previous.high, highOf(price));
    previous.low = Math.min(previous.low, lowOf(price));
    previous.close = price.close;
    if (price.volume === undefined) previous.hasVolume = false;
    else previous.volume += price.volume;
  }

  return [...buckets.values()]
    .toSorted((a, b) => a.start - b.start)
    .flatMap((bucket) => {
      const complete = bucket.firstAt <= bucket.start + DAY && bucket.lastAt >= bucket.end;
      const currentPeriod = now >= bucket.start && now < bucket.end;
      const at = complete ? bucket.end : bucket.lastAt;
      if (at > now) return [];
      return [{
        at,
        periodStart: bucket.start,
        periodEnd: bucket.end,
        complete,
        currentPeriod,
        open: bucket.open,
        high: bucket.high,
        low: bucket.low,
        close: bucket.close,
        ...(bucket.hasVolume ? { volume: bucket.volume } : {}),
      } satisfies TimeframeCandle];
    });
}

function toCandles(prices: DailyPrice[], now: number, alignmentPeriod: number, candlePeriod = alignmentPeriod) {
  const byTime = new Map<number, DailyPrice>();
  for (const price of prices) {
    if (!Number.isSafeInteger(price.at) || price.at <= 0 || price.at > now ||
      price.at % alignmentPeriod !== 0 || !Number.isFinite(price.close) || price.close <= 0) continue;
    byTime.set(price.at, price);
  }
  return [...byTime.values()]
    .toSorted((a, b) => a.at - b.at)
    .map((price) => ({
      ...price,
      periodStart: price.at - candlePeriod,
      periodEnd: price.at,
      complete: true,
      currentPeriod: false,
    }));
}

function countGaps(candles: TimeframeCandle[], period: number) {
  if (candles.length < 2) return 0;
  let gaps = 0;
  for (let i = 1; i < candles.length; i++) {
    const steps = Math.round((candles[i].at - candles[i - 1].at) / period);
    if (steps > 1) gaps += steps - 1;
  }
  return gaps;
}

function countCalendarGaps(candles: TimeframeCandle[], key: 'monthly' | 'yearly') {
  let gaps = 0;
  for (let i = 1; i < candles.length; i++) {
    const previous = new Date(candles[i - 1].periodStart);
    const current = new Date(candles[i].periodStart);
    const years = current.getUTCFullYear() - previous.getUTCFullYear();
    const steps = key === 'yearly'
      ? years
      : years * 12 + current.getUTCMonth() - previous.getUTCMonth();
    if (steps > 1) gaps += steps - 1;
  }
  return gaps;
}

function describe(
  key: TimeframeKey,
  label: string,
  intervalLabel: string,
  source: string,
  candles: TimeframeCandle[],
  gaps: number,
): TimeframeView {
  const latest = candles.at(-1);
  const previous = candles.at(-2);
  const changePct = latest && previous ? (latest.close / previous.close - 1) * 100 : undefined;
  const meanCount = Math.min(20, candles.length);
  const meanBars = candles.slice(-meanCount);
  const mean = meanCount >= 5
    ? meanBars.reduce((total, price) => total + price.close, 0) / meanCount
    : undefined;
  const meanDeltaPct = latest && mean ? (latest.close / mean - 1) * 100 : undefined;
  const rangeCount = Math.min(20, candles.length);
  const rangeBars = candles.slice(-rangeCount);
  const rangeHigh = rangeCount ? Math.max(...rangeBars.map(highOf)) : undefined;
  const rangeLow = rangeCount ? Math.min(...rangeBars.map(lowOf)) : undefined;
  const rangePosition = latest && rangeHigh !== undefined && rangeLow !== undefined && rangeHigh > rangeLow
    ? (latest.close - rangeLow) / (rangeHigh - rangeLow) * 100
    : undefined;
  return {
    key,
    label,
    intervalLabel,
    source,
    candles,
    count: candles.length,
    firstAt: candles[0]?.at,
    lastAt: latest?.at,
    latest,
    previous,
    changePct,
    mean,
    meanCount: mean === undefined ? undefined : meanCount,
    meanDeltaPct,
    rangeLow,
    rangeHigh,
    rangeCount: rangeCount || undefined,
    rangePosition,
    gaps,
  };
}

export function buildRtmTimeframes(input: BuildRtmTimeframesInput): TimeframeView[] {
  const HOUR = 60 * 60_000;
  const daily = toCandles(input.daily, input.now, DAY);
  const hourly = toCandles(input.hourly, input.now, HOUR);
  const weeklyFallback = toCandles(input.weeklyFallback, input.now, DAY, WEEK);
  const weekly = weeklyFallback.length > 0
    ? weeklyFallback
    : aggregateDaily(input.daily, 'weekly', input.now);
  const monthly = aggregateDaily(input.daily, 'monthly', input.now);
  const yearly = aggregateDaily(input.daily, 'yearly', input.now);

  return [
    describe('yearly', 'Yearly', '1 year', input.dailySource, yearly, countCalendarGaps(yearly, 'yearly')),
    describe('monthly', 'Monthly', '1 month', input.dailySource, monthly, countCalendarGaps(monthly, 'monthly')),
    describe(
      'weekly',
      'Weekly',
      '1 week',
      input.weeklySource,
      weekly,
      countGaps(weekly, WEEK),
    ),
    describe('daily', 'Daily', '1 day', input.dailySource, daily, countGaps(daily, DAY)),
    describe('hourly', 'Hourly', '1 hour', input.hourlySource, hourly, countGaps(hourly, HOUR)),
  ];
}
