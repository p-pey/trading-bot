import { DAY, type DailyPrice, type MarketCaps } from '../../rtm-types.ts';

export const comparisonSeries = ['TOTAL', 'TOTAL2', 'TOTAL3', 'coin'] as const;
export type ComparisonSeriesId = (typeof comparisonSeries)[number];
export const comparisonWindows = [30, 90, 180, 365, 730, 1825, 3650] as const;
export type ComparisonWindow = (typeof comparisonWindows)[number];
const maximumComparisonDays = 3650;

export interface RtmComparisonPoint {
  at: number;
  TOTAL: number;
  TOTAL2: number;
  TOTAL3: number;
  coin: number;
}

export interface RtmComparisonChange {
  days: 1 | 7 | 30 | 90 | 180 | 365 | 730 | 1825 | 3650;
  series: Record<ComparisonSeriesId, number | null>;
}

const valid = (value: number) => Number.isFinite(value) && value > 0;

export function buildRtmComparison(caps: MarketCaps | undefined, prices: DailyPrice[]) {
  if (!caps) return { points: [] as RtmComparisonPoint[], changes: [] as RtmComparisonChange[] };
  const coinByDay = new Map(prices.map((bar) => [bar.at, bar.close]));
  const common = caps.daily.flatMap((point) => {
    const coin = coinByDay.get(point.at);
    if (coin === undefined || !valid(coin) || !valid(point.TOTAL) || !valid(point.TOTAL2) || !valid(point.TOTAL3)) return [];
    return [{ at: point.at, TOTAL: point.TOTAL, TOTAL2: point.TOTAL2, TOTAL3: point.TOTAL3, coin }];
  }).sort((a, b) => a.at - b.at);
  const lastCommon = common.at(-1);
  const points = lastCommon ? common.filter((point) => point.at >= lastCommon.at - maximumComparisonDays * DAY) : [];
  const latest = points.at(-1);
  const periods = [1, 7, 30, 90, 180, 365, 730, 1825, 3650] as const;
  const changes = latest ? periods.map((days) => {
    const first = points.find((point) => point.at === latest.at - days * DAY);
    const series = Object.fromEntries(comparisonSeries.map((id) => {
      const from = first?.[id] ?? 0;
      const to = latest[id];
      return [id, first && valid(from) && valid(to) ? (to / from - 1) * 100 : null];
    })) as Record<ComparisonSeriesId, number | null>;
    return { days, series };
  }) : [];
  return { points, changes };
}
