import type { Zone } from '../../rtm';

export interface ScenarioBand {
  label: string;
  kind: 'scenario' | 'historical';
  low: number;
  high: number;
  marker: number;
}

function moveTo(price: number, target: number) {
  return 100 * (target / price - 1);
}

export function midpointMove(price: number, zone: Zone) {
  return moveTo(price, zone.low + (zone.high - zone.low) / 2);
}

export function scenarioBand(
  label: string,
  price: number | undefined,
  zone: (Zone & { median?: number }) | null | undefined,
): ScenarioBand | undefined {
  if (!price || !Number.isFinite(price) || price < 0 || !zone) return undefined;

  const low = moveTo(price, zone.low);
  const high = moveTo(price, zone.high);
  const marker = zone.median === undefined ? midpointMove(price, zone) : moveTo(price, zone.median);
  if (![low, high, marker].every(Number.isFinite) || low > high) return undefined;

  return { label, kind: zone.median === undefined ? 'scenario' : 'historical', low, high, marker };
}
