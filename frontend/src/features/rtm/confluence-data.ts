import {
  DAY,
  indexIds,
  type CapPoint,
  type DailyPrice,
  type IndexId,
} from '../../rtm-types.ts';
import type { Base, RtmSide } from '../../rtm.ts';

export const confluenceFeatureVersion = 1;
export const confluenceHistoryDays = 60;
export const confluenceSequenceFeatures = 18;
export const confluenceZoneFeatures = 34;
export const confluenceMinimumWindows = 250;
export const confluenceMinimumOutcomeDates = 8;

export interface ConfluenceInput {
  sequence: number[][];
  zones: number[];
}

const clip = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const finitePositive = (value: number) => Number.isFinite(value) && value > 0;

function consecutive<T extends { at: number }>(rows: T[], days: number) {
  return rows.every((row, i) => i === 0 || row.at - rows[i - 1].at === days);
}

function components(point: CapPoint) {
  return [
    point.TOTAL - point.TOTAL2,
    point.TOTAL2 - point.TOTAL3,
    point.TOTAL3,
    point.TOTAL,
  ];
}

function logReturns(values: number[]) {
  return values.slice(1).map((value, index) => Math.log(value / values[index]));
}

function volatility(values: number[]) {
  const changes = logReturns(values);
  if (!changes.length) return 0.0001;
  const scale = Math.sqrt(changes.reduce((sum, value) => sum + value * value, 0) / changes.length);
  return Math.max(scale, 0.0001);
}

function normalizedReturn(values: number[], index: number, period: number, scale: number) {
  if (index < period) return 0;
  const value = Math.log(values[index] / values[index - period]) / (scale * Math.sqrt(period));
  return clip(value, -8, 8);
}

function inZoneFeatures(base: Base | undefined, price: number, scale: number, at: number) {
  if (!base || !finitePositive(price) || !finitePositive(base.low) || !finitePositive(base.high)) {
    return [0, 0, 0, 0, 0, 0, 0, 0];
  }
  const edge = base.side === 'demand' ? base.high : base.low;
  const distance = Math.abs(Math.log(price / edge)) / scale;
  const width = Math.log(base.high / base.low) / scale;
  return [
    1,
    clip(distance, 0, 12),
    clip(width, 0, 8),
    clip(base.strength / 8, 0, 1),
    clip((at - base.confirmed) / (250 * DAY), 0, 5),
    clip(base.touches / 10, 0, 1),
    Number(base.pattern === 'RBR' || base.pattern === 'RBD'),
    Number(base.pattern === 'RBR' || base.pattern === 'DBD'),
  ];
}

/**
 * Construct only cutoff-available features for one three-index scenario. The
 * caller passes the 61 closed market observations ending at the cutoff; coin
 * rows after that cutoff are ignored even when the full history is supplied.
 */
export function confluenceInput(
  history: CapPoint[],
  prices: DailyPrice[],
  side: RtmSide,
  bases: Record<IndexId, Base>,
  coinBase?: Base,
): ConfluenceInput | undefined {
  if (history.length !== confluenceHistoryDays + 1 || !consecutive(history, DAY)) return;
  const origin = history.at(-1)!;
  const rows = history.map(components);
  if (rows.some((row) => row.some((value) => !finitePositive(value)))) return;

  const coinByDay = new Map(
    prices.filter((bar) => bar.at <= origin.at && finitePositive(bar.close)).map((bar) => [bar.at, bar.close]),
  );
  const coinValues = history.map(({ at }) => coinByDay.get(at));
  const componentSeries = [0, 1, 2, 3].map((component) => rows.map((row) => row[component]));
  const marketScales = componentSeries.map(volatility);
  const indexScales = indexIds.map((id) => volatility(history.map((point) => point[id])));
  const availableCoinReturns = history.flatMap(({ at }, i) => {
    if (i === 0) return [];
    const current = coinByDay.get(at);
    const previous = coinByDay.get(at - DAY);
    return current && previous ? [Math.log(current / previous)] : [];
  });
  const coinScale = Math.max(
    0.0001,
    Math.sqrt(availableCoinReturns.reduce((sum, value) => sum + value * value, 0) /
      Math.max(1, availableCoinReturns.length)),
  );

  const sequence = history.slice(1).map((point, offset) => {
    const index = offset + 1;
    const marketFeatures = componentSeries.flatMap((values, component) =>
      [1, 7, 30].map((period) => normalizedReturn(values, index, period, marketScales[component])),
    );
    const coinFeatures = [1, 7, 30].map((period) => {
      const firstIndex = index - period;
      if (firstIndex < 0) return 0;
      const firstAt = history[firstIndex].at;
      const lastAt = point.at;
      if (lastAt - firstAt !== period * DAY) return 0;
      const periodBars = history.slice(firstIndex, index + 1);
      if (periodBars.some(({ at }) => !coinByDay.has(at))) return 0;
      const first = coinByDay.get(firstAt)!;
      const last = coinByDay.get(lastAt)!;
      return clip(Math.log(last / first) / (coinScale * Math.sqrt(period)), -8, 8);
    });
    const total = point.TOTAL;
    const btcDominance = (point.TOTAL - point.TOTAL2) / total;
    const ethDominance = (point.TOTAL2 - point.TOTAL3) / total;
    const coinMask = Number(coinByDay.has(point.at) && coinByDay.has(point.at - DAY));
    return [
      ...marketFeatures,
      ...coinFeatures,
      clip(btcDominance, 0, 1),
      clip(ethDominance, 0, 1),
      coinMask,
    ];
  });

  const zoneFeatures = [
    side === 'demand' ? 1 : -1,
    ...indexIds.flatMap((id, index) =>
      inZoneFeatures(bases[id], origin[id], indexScales[index], origin.at),
    ),
    ...inZoneFeatures(coinBase, coinValues.at(-1) ?? 0, coinScale, origin.at),
    Number(coinValues.every((value) => value !== undefined)),
  ];
  if (sequence.length !== confluenceHistoryDays || sequence.some((row) =>
    row.length !== confluenceSequenceFeatures || row.some((value) => !Number.isFinite(value)))) return;
  if (zoneFeatures.length !== confluenceZoneFeatures || zoneFeatures.some((value) => !Number.isFinite(value))) return;
  return { sequence, zones: zoneFeatures };
}

export function splitConfluenceWindows<T extends { cutoff: number; labelEnd: number }>(windows: T[]) {
  const dates = [...new Set(windows.map(({ cutoff }) => cutoff))].sort((a, b) => a - b);
  const edges = [0, Math.floor(dates.length * 0.6), Math.floor(dates.length * 0.75),
    Math.floor(dates.length * 0.85), dates.length];
  const names = ['train', 'validation', 'calibration', 'test'] as const;
  return Object.fromEntries(names.map((name, index) => {
    const first = dates[edges[index]];
    const last = dates[edges[index + 1] - 1];
    const next = dates[edges[index + 1]];
    const rows = first === undefined || last === undefined
      ? []
      : windows.filter(({ cutoff, labelEnd }) => cutoff >= first && cutoff <= last &&
        (next === undefined || labelEnd < next));
    return [name, rows];
  })) as Record<(typeof names)[number], T[]>;
}
