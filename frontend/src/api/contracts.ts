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
