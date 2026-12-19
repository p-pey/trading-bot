import { HOUR } from './domain.ts';

export const DAY = 24 * HOUR;
export const WEEK = 7 * DAY;
export const indexIds = ['TOTAL', 'TOTAL2', 'TOTAL3'] as const;
export type IndexId = (typeof indexIds)[number];
export type IndexLevels = Record<IndexId, number>;

export interface DailyPrice {
  at: number;
  close: number;
  low?: number;
  high?: number;
  open?: number;
  volume?: number;
}

export interface RtmPriceHistory {
  source: string;
  product?: string;
  status: string;
  updatedAt: number;
  dailyCheckedAt: number;
  dailyBackfilledAt: number;
  dailyNextBefore?: number;
  dailyComplete: boolean;
  daily: DailyPrice[];
}

export interface RtmVolumeProfile {
  startAt: number;
  endAt: number;
  pointOfControl: number;
  valueLow: number;
  valueHigh: number;
  volume: number;
}

export interface CapPoint extends IndexLevels {
  at: number;
  total3WithoutStablecoins?: number;
  ranges?: Partial<Record<IndexId, { low: number; high: number }>>;
}

export interface MarketCaps {
  source: 'CoinBoss proxy' | 'TradingView CSV' | 'Demo';
  current: CapPoint;
  daily: CapPoint[];
}
