import {
  HOUR,
  MIN,
  DECISION_DELAY,
  DECISION_WINDOW,
  score,
  type Asset,
  type Quote,
  type Position,
  type Story,
  type Bar,
} from './domain.ts';
import type { Market, Repository } from './ports.ts';
import { feeds } from './config.ts';
import { setTimeout as delay } from 'node:timers/promises';

export interface DecisionGap {
  firstCutoff: number;
  count: number;
}

export class Scanner {
  private repo: Repository;
  private market: Market;
  constructor(repo: Repository, market: Market) {
    this.repo = repo;
    this.market = market;
  }
  assets(end = Date.now()) {
    return this.repo.latest<Asset[]>('universe', 'all', end)?.value ?? [];
  }
  async collectUniverse() {
    const assets = await this.market.universe();
    if (!assets.length) throw Error('No eligible USD pairs');
    this.repo.put('universe', 'all', Date.now(), assets);
  }
  async quotes() {
    const quotes = await this.market.quotes(),
      now = Date.now();
    this.repo.transaction(() => {
      for (const a of this.assets())
        if (quotes[a.pair]) this.repo.put('quote', a.id, now, quotes[a.pair]);
    });
  }
  async positions() {
    const rows = await this.market.positions(),
      now = Date.now();
    this.repo.transaction(() => {
      for (const [id, p] of Object.entries(rows)) this.repo.put('position', id, now, p);
    });
  }
  async news(source: string) {
    const items = await this.market.headlines(source),
      now = Date.now();
    this.repo.transaction(() => {
      for (const s of items)
        if (
          s.published <= now &&
          s.published > now - 24 * HOUR &&
          !this.repo.latest('story', s.url)
        )
          this.repo.put('story', s.url, now, s);
      const previous = this.repo.latest<Story[]>('feed', source)?.value ?? [];
      const stories = new Map(
        [...previous, ...items]
          .filter((s) => s.published <= now && s.published > now - 24 * HOUR)
          .map((s) => [s.url, s]),
      );
      this.repo.put('feed', source, now, [...stories.values()]);
    });
  }
  async mood() {
    const value = await this.market.mood();
    this.repo.put('mood', 'btc', Date.now(), value);
  }
  async candles(pace: number) {
    const assets = this.assets();
    let failed = 0;
    for (const a of assets) {
      try {
        const bars = await this.market.bars(a);
        this.repo.put('bars', a.id, Date.now(), bars);
      } catch {
        failed++;
      }
      if (pace) await delay(pace);
    }
    if (failed) throw Error(failed + ' candle requests failed');
  }
  decide(cutoff: number, hour = Math.floor(cutoff / HOUR) * HOUR) {
    const previousRun = this.repo.latest('run', 'all', cutoff);
    if (previousRun?.at === cutoff) return;
    const assets = this.assets(cutoff);
    if (!assets.length) return;
    const feedsAt = Object.keys(feeds).map((s) => this.repo.latest<Story[]>('feed', s, cutoff));
    const newsReady = feedsAt.some((f) => f && cutoff - f.at < 20 * MIN);
    const stories = feedsAt.flatMap((f) => (f && cutoff - f.at < 20 * MIN ? f.value : []));
    const issued = Date.now();
    const missed = issued - cutoff >= DECISION_WINDOW;
    this.repo.transaction(() => {
      if (cutoff - hour === DECISION_DELAY) {
        const firstCutoff =
          previousRun && previousRun.at % HOUR === DECISION_DELAY ? previousRun.at + HOUR : cutoff;
        const lastCutoff = missed ? cutoff : cutoff - HOUR;
        if (firstCutoff <= lastCutoff) {
          this.repo.put<DecisionGap>('decision-gap', 'all', lastCutoff, {
            firstCutoff,
            count: (lastCutoff - firstCutoff) / HOUR + 1,
          });
        }
      }
      for (const a of assets) {
        const position = this.repo.latest<Position>('position', a.id, cutoff);
        const signal = score({
          id: a.id,
          hour,
          cutoff,
          stories,
          newsReady,
          quote: this.repo.latest<Quote>('quote', a.id, cutoff),
          position,
          previous: this.repo.latest<Position>('position', a.id, (position?.at ?? cutoff) - HOUR),
          bars: this.repo.latest<Bar[]>('bars', a.id, cutoff)?.value ?? [],
        });
        if (missed) {
          signal.direction = 'INSUFFICIENT DATA';
          signal.reasons.push('Worker missed the decision window');
        }
        this.repo.put('signal', a.id, cutoff, { ...signal, issued });
      }
      this.repo.put('run', 'all', cutoff, { issued, count: assets.length });
    });
  }
}
