import type { Asset, Bar, Position, Quote, Story, Timed } from './domain.ts';
import type { ProjectProfile, ProjectSource } from './coin-details.ts';
import type { DailyPrice, MarketCaps } from './rtm-types.ts';
export interface Market {
  universe(): Promise<Asset[]>;
  quotes(): Promise<Record<string, Quote>>;
  bars(asset: Asset, limit?: number): Promise<Bar[]>;
  dailyPrices(asset: Asset): Promise<DailyPrice[]>;
  weeklyPrices(asset: Asset): Promise<DailyPrice[]>;
  marketCaps(): Promise<MarketCaps>;
  projectIds(source: ProjectSource): AsyncIterable<ReadonlyMap<string, string>>;
  project(source: ProjectSource, id: string, symbol: string): Promise<ProjectProfile>;
  positions(): Promise<Record<string, Position>>;
  headlines(source: string): Promise<Story[]>;
  mood(): Promise<string>;
}
export interface Repository {
  put<T>(kind: string, id: string, at: number, value: T): void;
  latest<T>(kind: string, id: string, end?: number): Timed<T> | undefined;
  history<T>(kind: string, id: string, start: number, end: number): Timed<T>[];
  transaction<T>(job: () => T): T;
}
export const MARKET = Symbol('market'),
  REPOSITORY = Symbol('repository');
