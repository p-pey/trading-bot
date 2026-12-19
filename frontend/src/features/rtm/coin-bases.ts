import { basePosition, type Base, type RtmSide, type Zone } from '../../rtm.ts';
import { DAY, type DailyPrice, type RtmVolumeProfile } from '../../rtm-types.ts';
import { intersectsZone } from '../../rtm-wasm.ts';

export const coinRtmRules = {
  lookback: 250,
  touchDays: 7,
  reactionDays: 3,
  minimumDeparture: 1.6,
  maximumWidth: 1.8,
  swingBars: 5,
} as const;

export interface CoinBase extends Base {
  range: number;
  brokeSwing: boolean;
  relativeVolume?: number;
}

export const hasRange = (bar: DailyPrice): bar is DailyPrice & { low: number; high: number } =>
  bar.low !== undefined && bar.high !== undefined;

export function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function consecutive(bars: DailyPrice[], period = DAY) {
  return bars.every((bar, i) => !i || bar.at - bars[i - 1].at === period);
}

export function trueRange(bar: DailyPrice & { low: number; high: number }, previousClose: number) {
  return Math.max(bar.high, previousClose) - Math.min(bar.low, previousClose);
}

function isBeyond(value: number, zone: Zone, side: RtmSide) {
  return side === 'demand' ? value < zone.low : value > zone.high;
}

export function detectCoinBases(prices: DailyPrice[], cutoff: number, period = DAY): CoinBase[] {
  const bars = prices.filter((bar) => bar.at <= cutoff).slice(-coinRtmRules.lookback);
  const bases: CoinBase[] = [];
  for (let start = 10; start + 1 < bars.length; start++) {
    const history = bars.slice(Math.max(0, start - 21), start);
    if (!consecutive(history, period) || !history.every(hasRange)) continue;
    const previous = history.at(-1)!;
    if (bars[start].at - previous.at !== period) continue;
    const ranges = history.slice(1).map((bar, i) => trueRange(bar, history[i].close));
    const range = Math.max(median(ranges), 0.001 * previous.close);
    const typicalVolume = median(history.flatMap((bar) => bar.volume ?? []));
    const swing = history.slice(-coinRtmRules.swingBars);
    const approach = previous.close - swing[0].close;
    if (Math.abs(approach) < 0.5 * range) continue;

    for (let length = 1; length <= 3 && start + length < bars.length; length++) {
      const base = bars.slice(start, start + length);
      if (!base.every(hasRange) || !consecutive(base, period)) break;
      const low = Math.min(...base.map((bar) => bar.low));
      const high = Math.max(...base.map((bar) => bar.high));
      if (high - low > coinRtmRules.maximumWidth * range) break;
      if (base.some((bar) => Math.abs(bar.close - (bar.open ?? bar.close)) > 0.65 * range)) continue;

      const departure = bars.slice(start + length, start + length + 2);
      for (const [i, bar] of departure.entries()) {
        if (bar.at - base.at(-1)!.at !== (i + 1) * period || !hasRange(bar)) break;
        const side: RtmSide = bar.close > high ? 'demand' : 'supply';
        const jump = side === 'demand' ? bar.close - high : low - bar.close;
        if (jump < coinRtmRules.minimumDeparture * range) continue;
        const open = bar.open ?? (i ? departure[i - 1].close : base.at(-1)!.close);
        const body = side === 'demand' ? bar.close - open : open - bar.close;
        if (body < 0.65 * range || body < 0.5 * (bar.high - bar.low)) continue;

        const zone = side === 'demand'
          ? { low, high: Math.max(...base.map((bar) => Math.max(bar.open ?? bar.close, bar.close))) }
          : { low: Math.min(...base.map((bar) => Math.min(bar.open ?? bar.close, bar.close))), high };
        const later = bars.slice(start + length + i + 1);
        // A missing session can hide a retest or invalidation.
        if (!consecutive([bar, ...later], period) || !later.every(hasRange)) break;
        if (later.some((next) => isBeyond(next.close, zone, side))) break;
        let touching = false;
        let touches = 0;
        for (const next of later) {
          const hit = intersectsZone(next.low, next.high, zone.low, zone.high);
          if (hit && !touching) touches++;
          touching = hit;
        }
        const brokeSwing = side === 'demand'
          ? bar.close > Math.max(...swing.map((row) => row.high))
          : bar.close < Math.min(...swing.map((row) => row.low));
        const relativeVolume = typicalVolume > 0 && bar.volume !== undefined
          ? bar.volume / typicalVolume : undefined;
        const rallyIn = approach > 0;
        bases.push({
          ...zone,
          side,
          pattern: side === 'demand' ? (rallyIn ? 'RBR' : 'DBR') : rallyIn ? 'RBD' : 'DBD',
          formed: base[0].at,
          confirmed: bar.at,
          touches,
          range,
          brokeSwing,
          relativeVolume,
          strength: (Math.min(jump / range, 5) + Number(brokeSwing)) /
            (1 + (zone.high - zone.low) / range + 0.75 * touches),
        });
        break;
      }
    }
  }
  const distinct: CoinBase[] = [];
  for (const base of bases.sort((a, b) => b.strength - a.strength || b.confirmed - a.confirmed)) {
    if (!distinct.some((other) => other.side === base.side &&
      intersectsZone(base.low, base.high, other.low, other.high))) distinct.push(base);
  }
  return distinct;
}

export function distanceInRanges(base: CoinBase, price: number) {
  const edge = base.side === 'demand' ? base.high : base.low;
  return Math.abs(price - edge) / base.range;
}

export function nearestCoinBase(bases: CoinBase[], price: number) {
  return bases.reduce<CoinBase | undefined>((nearest, base) =>
    !nearest || distanceInRanges(base, price) * base.range < distanceInRanges(nearest, price) * nearest.range
      ? base : nearest, undefined);
}

export function profileDistance(base: CoinBase, profile: RtmVolumeProfile) {
  const edge = base.side === 'demand' ? profile.valueLow : profile.valueHigh;
  return Math.max(base.low - edge, edge - base.high, 0) / base.range;
}

export function rankCoinBases(
  bases: CoinBase[],
  price: number,
  side: RtmSide,
  profiles?: ReadonlyMap<number, RtmVolumeProfile>,
) {
  function score(base: CoinBase) {
    const profile = profiles?.get(base.confirmed);
    const context = profile ? 0.5 / (1 + profileDistance(base, profile)) : 0;
    return (base.strength + context) / (1 + 0.2 * distanceInRanges(base, price));
  }
  return bases.filter((base) =>
    base.side === side && base.touches === 0 && basePosition(base, price, side) === 'Approaching')
    .sort((a, b) => score(b) - score(a) || b.confirmed - a.confirmed);
}

export type RetestOutcome = 'untouched' | 'reaction' | 'breach' | 'expired' | 'ambiguous';

export function firstRetest(base: CoinBase, future: DailyPrice[]): RetestOutcome | undefined {
  const { touchDays, reactionDays } = coinRtmRules;
  if (future.length < touchDays + reactionDays || !consecutive(future) || !future.every(hasRange)) {
    return;
  }
  const demand = base.side === 'demand';
  const far = demand ? base.low : base.high;
  const target = demand ? base.high + base.range : base.low - base.range;
  for (let i = 0; i < touchDays; i++) {
    const bar = future[i];
    if (isBeyond(bar.open ?? bar.close, base, base.side) &&
      !intersectsZone(bar.low, bar.high, base.low, base.high)) return 'untouched';
    if (!intersectsZone(bar.low, bar.high, base.low, base.high)) continue;
    for (let j = i; j <= i + reactionDays; j++) {
      const next = future[j];
      const reaction = demand ? next.high >= target : next.low <= target;
      const breach = demand ? next.low < far : next.high > far;
      // On the touch candle, only an open in the zone or a close at the target proves ordering.
      const opensInZone = next.open !== undefined && next.open >= base.low && next.open <= base.high;
      const closesAtTarget = demand ? next.close >= target : next.close <= target;
      if (reaction && (breach || (j === i && !opensInZone && !closesAtTarget))) return 'ambiguous';
      if (breach) return 'breach';
      if (reaction) return 'reaction';
    }
    return 'expired';
  }
  return 'untouched';
}
