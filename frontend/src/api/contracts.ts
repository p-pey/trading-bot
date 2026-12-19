/** Version 1 of the Go read API. Timestamps are Unix milliseconds. */
export type SnapshotView = 'layout' | 'markets' | 'coin' | 'health' | 'performance' | 'rtm';
export interface Observation {
  kind: string;
  id: string;
  at: number;
  value: unknown;
}
export interface Snapshot {
  version: 1;
  at: number;
  demo: boolean;
  rows: Observation[];
  outcomes: Record<string, number | null>;
}
export interface DecisionGap {
  firstCutoff: number;
  count: number;
  issued?: number;
}

function isPositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function readRtmCandles(value: unknown, cutoff: number): DailyPrice[] {
  if (!Array.isArray(value)) return [];
  const candles = new Map<number, DailyPrice>();
  const duplicates = new Set<number>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const { at, open, high, low, close, volume } = raw as Record<string, unknown>;
    if (!isPositive(at) || !Number.isSafeInteger(at) || at % DAY || at > cutoff || !isPositive(close)) continue;
    if (high !== undefined && (!isPositive(high) || high < close)) continue;
    if (low !== undefined && (!isPositive(low) || low > close)) continue;
    if (open !== undefined &&
      (!isPositive(open) || (high !== undefined && open > high) || (low !== undefined && open < low))) continue;
    if (volume !== undefined && (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0)) continue;
    if (candles.has(at)) duplicates.add(at);
    candles.set(at, { at, close, open, high, low, volume });
  }
  return [...candles.values()].filter(({ at }) => !duplicates.has(at)).sort((a, b) => a.at - b.at);
}

export function readRtmHourlyCandles(value: unknown, cutoff: number): DailyPrice[] {
  if (!Array.isArray(value)) return [];
  const candles = new Map<number, DailyPrice>();
  const duplicates = new Set<number>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const { t, o, h, l, c, v } = raw as Record<string, unknown>;
    if (!isPositive(t) || !Number.isSafeInteger(t) || t % HOUR || t + HOUR > cutoff || !isPositive(c)) continue;
    if (h !== undefined && (!isPositive(h) || h < c)) continue;
    if (l !== undefined && (!isPositive(l) || l > c)) continue;
    if (o !== undefined && (!isPositive(o) || (h !== undefined && o > h) || (l !== undefined && o < l))) continue;
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < 0)) continue;
    const at = t + HOUR;
    if (candles.has(at)) duplicates.add(at);
    candles.set(at, {
      at,
      close: c,
      open: o as number | undefined,
      high: h as number | undefined,
      low: l as number | undefined,
      volume: v as number | undefined,
    });
  }
  return [...candles.values()].filter(({ at }) => !duplicates.has(at)).sort((a, b) => a.at - b.at);
}

function isTimestampOrZero(value: unknown): value is number {
  return value === 0 || (isPositive(value) && Number.isSafeInteger(value));
}

export function readRtmPriceHistory(value: unknown, cutoff: number): RtmPriceHistory | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const { source, product, status, updatedAt, dailyCheckedAt, dailyBackfilledAt, dailyNextBefore, dailyComplete } = raw;
  if (
    typeof source !== 'string' || !source.trim() || typeof status !== 'string' ||
    !isPositive(updatedAt) || !Number.isSafeInteger(updatedAt) || updatedAt > cutoff ||
    !isTimestampOrZero(dailyCheckedAt) || dailyCheckedAt > cutoff ||
    !isTimestampOrZero(dailyBackfilledAt) || dailyBackfilledAt > cutoff ||
    (dailyNextBefore !== undefined && (!isPositive(dailyNextBefore) || !Number.isSafeInteger(dailyNextBefore) || dailyNextBefore % DAY !== 0)) ||
    typeof dailyComplete !== 'boolean' ||
    (product !== undefined && typeof product !== 'string')
  ) return undefined;
  return {
    source,
    product: product as string | undefined,
    status,
    updatedAt,
    dailyCheckedAt,
    dailyBackfilledAt,
    dailyNextBefore: dailyNextBefore as number | undefined,
    dailyComplete,
    daily: readRtmCandles(raw.daily, cutoff),
  };
}

export function readRtmProfiles(value: unknown, pair: string, cutoff: number) {
  const profiles = new Map<number, RtmVolumeProfile>();
  if (!value || typeof value !== 'object') return profiles;
  const { pair: sourcePair, profiles: rows } = value as Record<string, unknown>;
  if (sourcePair !== pair || !Array.isArray(rows)) return profiles;
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const { startAt, endAt, pointOfControl, valueLow, valueHigh, volume } = raw as Record<string, unknown>;
    if (!isPositive(startAt) || !isPositive(endAt) || endAt % DAY || endAt > cutoff ||
      endAt - startAt !== 30 * DAY || !isPositive(pointOfControl) || !isPositive(valueLow) ||
      !isPositive(valueHigh) || !isPositive(volume) || pointOfControl < valueLow || pointOfControl > valueHigh) continue;
    profiles.set(endAt, { startAt, endAt, pointOfControl, valueLow, valueHigh, volume });
  }
  return profiles;
}

export interface ExpansionPerformance {
  version: string;
  scans: number;
  confirmingScans: number;
  confirmed: number;
  measured: number;
  pending: number;
  unavailable: number;
  hitRate: number | null;
  median: number | null;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function readExpansionPerformance(value: unknown): ExpansionPerformance | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { version, scans, confirmingScans, confirmed, measured, pending, unavailable, hitRate, median } =
    value as Record<string, unknown>;
  if (
    typeof version !== 'string' || !version || !isCount(scans) || !isCount(confirmingScans) ||
    !isCount(confirmed) || !isCount(measured) || !isCount(pending) || !isCount(unavailable) ||
    scans === 0 || confirmingScans > scans || confirmingScans > confirmed ||
    measured + pending + unavailable !== confirmed
  ) return undefined;

  if (measured === 0) {
    if (hitRate !== null || median !== null) return undefined;
  } else if (
    typeof hitRate !== 'number' || !Number.isFinite(hitRate) || hitRate < 0 || hitRate > 100 ||
    typeof median !== 'number' || !Number.isFinite(median)
  ) {
    return undefined;
  }
  return { version, scans, confirmingScans, confirmed, measured, pending, unavailable, hitRate, median };
}

export interface PriceForecast {
  issuedAt: number;
  targetAt: number;
  reference: number;
  estimate: number;
  low: number;
  high: number;
  technicalPoints: number;
  newsPoints: number;
  headlines: number;
  samples: number;
}

const forecastFields = [
  'issuedAt', 'targetAt', 'reference', 'estimate', 'low', 'high',
  'technicalPoints', 'newsPoints', 'headlines', 'samples',
] as const satisfies readonly (keyof PriceForecast)[];

export function readPriceForecast(value: unknown): PriceForecast | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Partial<Record<keyof PriceForecast, unknown>>;
  if (!forecastFields.every((key) => Number.isFinite(raw[key]))) return undefined;

  const forecast = raw as PriceForecast;
  if (
    !Number.isSafeInteger(forecast.issuedAt) ||
    !Number.isSafeInteger(forecast.targetAt) ||
    forecast.issuedAt <= 0 ||
    forecast.targetAt <= forecast.issuedAt ||
    forecast.reference <= 0 ||
    forecast.low <= 0 ||
    forecast.estimate < forecast.low ||
    forecast.estimate > forecast.high ||
    !Number.isSafeInteger(forecast.headlines) ||
    forecast.headlines < 0 ||
    !Number.isSafeInteger(forecast.samples) ||
    forecast.samples <= 0
  ) return undefined;
  return forecast;
}
import { HOUR } from '../domain.ts';
import { DAY, type DailyPrice, type RtmPriceHistory, type RtmVolumeProfile } from '../rtm-types.ts';

