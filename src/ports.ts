import type { Asset, Bar, Position, Quote, Story, Timed } from './domain.ts';
export interface Market {
  universe(): Promise<Asset[]>;
  quotes(): Promise<Record<string, Quote>>;
  bars(asset: Asset): Promise<Bar[]>;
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
