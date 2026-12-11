import {
  DAY,
  indexIds,
  type CapPoint,
  type DailyPrice,
  type IndexId,
  type IndexLevels,
} from './rtm-types.ts';
import { intersectsZone } from './rtm-wasm.ts';

export type RtmSide = 'demand' | 'supply';
export type Zone = { low: number; high: number };
export interface Base extends Zone {
  side: RtmSide;
  pattern: 'RBR' | 'DBR' | 'DBD' | 'RBD';
  formed: number;
  confirmed: number;
  touches: number;
  strength: number;
}

export const rtmRules = {
  daysForward: 7,
  arrivalSpread: 2,
  minimumAnalogues: 5,
  manualWidth: 0.01,
  minimumTrainingEpisodes: 250,
} as const;

const lowOf = (p: DailyPrice) => p.low ?? p.close;
const highOf = (p: DailyPrice) => p.high ?? p.close;
const distance = (z: Zone, price: number) =>
  price > z.high ? price - z.high : Math.max(0, z.low - price);
const consecutive = (p: DailyPrice[], period: number) =>
  p.every((row, i) => !i || row.at - p[i - 1].at === period);

function quantile(values: number[], p: number) {
  const sorted = values.toSorted((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
}

export function marketIndexSeries(points: CapPoint[], id: IndexId): DailyPrice[] {
  return points.map((point) => ({ at: point.at, close: point[id], ...point.ranges?.[id] }));
}

function indexTouched(point: CapPoint, id: IndexId, zone: Zone) {
  const range = point.ranges?.[id];
  return intersectsZone(range?.low ?? point[id], range?.high ?? point[id], zone.low, zone.high);
}

function volatility(series: DailyPrice[], end: number, period: number) {
  const recent = series.slice(Math.max(0, end - 20), end);
  const ranges = recent.flatMap((p, i) => {
    const previous = recent[i - 1];
    if (!previous || p.at - previous.at !== period) return [];
    return [
      (Math.max(highOf(p), previous.close) - Math.min(lowOf(p), previous.close)) / previous.close,
    ];
  });
  return ranges.length >= 8 ? Math.max(0.004, quantile(ranges, 0.5)) : undefined;
}

function invalidated(zone: Zone, value: number, side: RtmSide) {
  return side === 'demand' ? value < zone.low : value > zone.high;
}

export function detectBases(series: DailyPrice[], asOf: number, period = DAY): Base[] {
  const bars = series.filter((p) => p.at <= asOf).slice(-250);
  const bases: Base[] = [];
  for (let start = 10; start + 3 < bars.length; start++) {
    const scale = volatility(bars, start, period);
    if (scale === undefined || !consecutive(bars.slice(start - 2, start + 4), period)) continue;
    const band = bars.slice(start, start + 2);
    const low = Math.min(...band.map(lowOf));
    const high = Math.max(...band.map(highOf));
    const center = (low + high) / 2;
    const width = (high - low) / center;
    if (width > 1.8 * scale || Math.abs(band[0].close - band[1].close) / center > 0.75 * scale)
      continue;

    const departure = bars[start + 3].close;
    const jump = departure > high ? departure / high - 1 : low / departure - 1;
    if (jump < 1.6 * scale) continue;
    const side = departure > high ? 'demand' : 'supply';
    const rallyIn = bars[start - 2].close < center;
    const pattern = side === 'demand' ? (rallyIn ? 'RBR' : 'DBR') : rallyIn ? 'RBD' : 'DBD';
    let touches = 0;
    let touching = false;
    let invalid = false;
    for (const p of bars.slice(start + 4)) {
      if (invalidated({ low, high }, p.close, side)) {
        invalid = true;
        break;
      }
      const inBase = intersectsZone(lowOf(p), highOf(p), low, high);
      if (inBase && !touching) touches++;
      touching = inBase;
    }
    if (!invalid) {
      bases.push({
        side,
        pattern,
        low,
        high,
        formed: band[0].at,
        confirmed: bars[start + 3].at,
        touches,
        strength: Math.min(jump / scale, 8) / (1 + width / scale + 0.45 * touches),
      });
    }
  }
  const distinct: Base[] = [];
  for (const base of bases.sort((a, b) => b.strength - a.strength || b.formed - a.formed)) {
    if (
      !distinct.some(
        (other) =>
          other.side === base.side && intersectsZone(base.low, base.high, other.low, other.high),
      )
    )
      distinct.push(base);
  }
  return distinct;
}

export function nextBases(bases: Base[], price: number, side: RtmSide) {
  return bases
    .filter((base) => base.side === side && !invalidated(base, price, side))
    .sort((a, b) => distance(a, price) - distance(b, price) || b.strength - a.strength);
}

export function basePosition(zone: Zone, price: number, side: RtmSide) {
  if (intersectsZone(price, price, zone.low, zone.high)) return 'In zone';
  return invalidated(zone, price, side) ? 'Beyond zone' : 'Approaching';
}

export function manualZone(level: number): Zone {
  return { low: level * (1 - rtmRules.manualWidth), high: level * (1 + rtmRules.manualWidth) };
}

export function currentConfluence(
  daily: CapPoint[],
  current: CapPoint,
  zones: Record<IndexId, Zone>,
  side: RtmSide,
) {
  const positions = indexIds.map((id) => basePosition(zones[id], current[id], side));
  if (positions.includes('Beyond zone')) return 'At least one index moved beyond its zone';
  if (positions.every((p) => p === 'In zone')) return 'All three indices in their zones';
  const recent = daily.filter(
    (p) => p.at >= current.at - rtmRules.daysForward * DAY && p.at <= current.at,
  );
  const arrivals = indexIds.map((id) => {
    let at = 0;
    for (const point of [...recent, { ...current, ranges: undefined }]) {
      if (invalidated(zones[id], point[id], side)) at = 0;
      else if (indexTouched(point, id, zones[id])) at = point.at;
    }
    return at;
  });
  if (
    arrivals.every(Boolean) &&
    Math.max(...arrivals) - Math.min(...arrivals) <= rtmRules.arrivalSpread * DAY
  ) {
    const lastArrival = Math.max(...arrivals);
    const closedAfter = recent.find(
      (point) =>
        point.at > lastArrival &&
        indexIds.every((id) => basePosition(zones[id], point[id], side) === 'Approaching'),
    );
    if (closedAfter) return 'Daily reaction observed after all three zones were reached';
    return 'All three zones reached recently';
  }
  return `${positions.filter((p) => p === 'In zone').length} of 3 in their zones`;
}

function rescale(zone: Zone, baseline: number, today: number): Zone {
  return { low: (baseline * zone.low) / today, high: (baseline * zone.high) / today };
}

function dayRange<T extends { at: number }>(map: Map<number, T>, start: number, days: number) {
  const rows: T[] = [];
  for (let i = 0; i <= days; i++) {
    const row = map.get(start + i * DAY);
    if (!row) return null;
    rows.push(row);
  }
  return rows;
}

export function countTrainingEpisodes(caps: CapPoint[]) {
  const byDay = new Map(caps.map((p) => [p.at, p]));
  let episodes = 0;
  let nextStart = 0;
  for (const point of caps) {
    if (point.at < nextStart || !dayRange(byDay, point.at, rtmRules.daysForward)) continue;
    episodes++;
    nextStart = point.at + (rtmRules.daysForward + 1) * DAY;
  }
  return episodes;
}

function firstArrival(path: CapPoint[], id: IndexId, zone: Zone, side: RtmSide) {
  const [start, ...later] = path;
  for (const point of [{ ...start, ranges: undefined }, ...later]) {
    if (invalidated(zone, point[id], side)) return;
    if (indexTouched(point, id, zone)) return point.at;
  }
}

export function confluenceInterval(path: CapPoint[], zones: Record<IndexId, Zone>, side: RtmSide) {
  const times = indexIds.flatMap((id) => firstArrival(path, id, zones[id], side) ?? []);
  if (times.length !== indexIds.length) return null;
  const first = Math.min(...times);
  const last = Math.max(...times);
  return last - first <= rtmRules.arrivalSpread * DAY ? { first, last } : null;
}

export function replayConfluence(
  caps: CapPoint[],
  market: IndexLevels,
  targets: Record<IndexId, Zone>,
  side: RtmSide,
  prices: DailyPrice[],
  coinPrice?: number,
  coinZone?: Zone,
) {
  const { daysForward, minimumAnalogues } = rtmRules;
  const capMap = new Map(caps.map((p) => [p.at, p]));
  const priceMap = new Map(prices.map((p) => [p.at, p]));
  const returns: number[] = [];
  let tested = 0;
  let matched = 0;
  let hits = 0;
  let coinTests = 0;
  let nextStart = 0;
  if (
    indexIds.some((id) => invalidated(targets[id], market[id], side)) ||
    indexIds.every((id) => basePosition(targets[id], market[id], side) === 'In zone')
  ) {
    return { tested, matched, coinTests, hits, projected: null };
  }
  for (const start of caps) {
    if (start.at < nextStart) continue;
    const path = dayRange(capMap, start.at, daysForward);
    if (!path) continue;
    tested++;
    nextStart = start.at + (daysForward + 1) * DAY;
    const zones = Object.fromEntries(
      indexIds.map((id) => [id, rescale(targets[id], start[id], market[id])]),
    ) as Record<IndexId, Zone>;
    const interval = confluenceInterval(path, zones, side);
    if (!interval) continue;
    const { first, last } = interval;
    matched++;
    const origin = priceMap.get(start.at);
    const coinPath = dayRange(priceMap, first, (last - first) / DAY)?.map((bar) =>
      bar.at === start.at ? { at: bar.at, close: bar.close } : bar,
    );
    if (!origin || !coinPath) continue;
    const extreme =
      side === 'demand' ? Math.min(...coinPath.map(lowOf)) : Math.max(...coinPath.map(highOf));
    returns.push(extreme / origin.close);
    if (coinZone && coinPrice) {
      coinTests++;
      const zone = rescale(coinZone, origin.close, coinPrice);
      if (coinPath.some((bar) => intersectsZone(lowOf(bar), highOf(bar), zone.low, zone.high)))
        hits++;
    }
  }
  const projected =
    coinPrice && returns.length >= minimumAnalogues
      ? {
          low: coinPrice * quantile(returns, 0.2),
          median: coinPrice * quantile(returns, 0.5),
          high: coinPrice * quantile(returns, 0.8),
          samples: returns.length,
        }
      : null;
  return { tested, matched, coinTests, hits, projected };
}
