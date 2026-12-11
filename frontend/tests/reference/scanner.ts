import {
  HOUR,
  MIN,
  DECISION_DELAY,
  decisionWasMissed,
  score,
  type Asset,
  type Quote,
  type Position,
  type Story,
  type Bar,
} from '../../src/domain.ts';
import type { Market, Repository } from '../../src/ports.ts';
import { feeds } from '../../src/config.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { DAY, WEEK, type DailyPrice, type MarketCaps } from '../../src/rtm-types.ts';
import {
  maxRangeHours,
  priceRanges,
  projectSources,
  type MarketProject,
  type PriceRanges,
} from '../../src/coin-details.ts';
import {
  btcRallyBenchmark,
  compareBtcRallies,
  type BtcRallyBenchmark,
  type BtcRallyStats,
} from '../../src/btc-rallies.ts';
import {
  bitcoinExpansion,
  btcExpansionVersion,
  expansionSignal,
  type ExpansionRun,
  type ExpansionSignal,
} from '../../src/btc-expansion.ts';

export interface DecisionGap {
  firstCutoff: number;
  count: number;
}

export class Scanner {
  private repo: Repository;
  private market: Market;
  private btcBenchmark?: BtcRallyBenchmark;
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
  async rtmMarketCaps() {
    const caps = await this.market.marketCaps();
    this.repo.put<MarketCaps>('rtm-caps', 'all', Date.now(), caps);
  }
  async rtmCoinPrices(deadline = Infinity) {
    const day = Math.floor(Date.now() / DAY) * DAY;
    const assets = this.assets();
    let failed = 0;
    let firstError = '';
    for (const kind of ['rtm-daily', 'rtm-weekly']) {
      for (const asset of assets) {
        const now = Date.now();
        if (now >= deadline) break;
        const saved = this.repo.latest<DailyPrice[]>(kind, asset.id);
        const closed = saved?.value.at(-1)?.at ?? 0;
        const upToDate = kind === 'rtm-daily' ? closed >= day : closed + WEEK > now;
        if (upToDate) continue;
        try {
          const prices =
            kind === 'rtm-daily'
              ? await this.market.dailyPrices(asset)
              : await this.market.weeklyPrices(asset);
          this.repo.put(kind, asset.id, Date.now(), prices);
        } catch (error) {
          if (!failed) firstError = error instanceof Error ? error.message : String(error);
          failed++;
        }
      }
    }
    if (failed) throw Error(`${failed} coin price histories failed (${firstError})`);
  }
  async projects() {
    const now = Date.now();
    const pending = new Map<string, string>();
    for (const { id, pair } of this.assets(now)) {
      const saved = this.repo.latest<MarketProject>('project', id, now);
      if (
        !saved ||
        saved.value.pair !== pair ||
        (saved.value.profile && saved.value.profile.logo === undefined) ||
        now - saved.at >= (saved.value.profile ? 7 : 1) * 24 * HOUR
      )
        pending.set(id, pair);
    }
    let firstError: unknown;
    for (const source of projectSources) {
      if (!pending.size) return;
      try {
        for await (const ids of this.market.projectIds(source)) {
          for (const [id, pair] of pending) {
            const providerId = ids.get(id);
            if (!providerId) continue;
            try {
              const profile = await this.market.project(source, providerId, id);
              this.repo.put<MarketProject>('project', id, Date.now(), { pair, profile });
              pending.delete(id);
            } catch (error) {
              firstError ??= error;
            }
          }
          if (!pending.size) return;
        }
      } catch (error) {
        firstError ??= error;
      }
    }
    if (pending.size && firstError) {
      const reason = firstError instanceof Error ? firstError.message : String(firstError);
      throw Error(`${pending.size} project profiles unavailable (${reason})`);
    }
    for (const [id, pair] of pending) {
      const saved = this.repo.latest<MarketProject>('project', id);
      if (saved?.value.pair === pair && saved.value.profile) continue;
      this.repo.put<MarketProject>('project', id, Date.now(), { pair, profile: null });
    }
  }
  async candles(pace: number, hour = Math.floor(Date.now() / HOUR) * HOUR) {
    const assets = this.assets();
    const bitcoin = assets.find(({ id }) => id === 'BTC');
    const ordered = bitcoin ? [bitcoin, ...assets.filter((asset) => asset !== bitcoin)] : assets;
    let failed = 0;
    let firstError = '';
    for (const a of ordered) {
      if (Date.now() >= hour + HOUR) break;
      const saved = this.repo.latest<Bar[]>('bars', a.id);
      const rallyReady =
        a === bitcoin
          ? this.btcBenchmark?.asOf === hour
          : !bitcoin || this.repo.latest('btc-rallies', a.id)?.at === saved?.at;
      if (
        saved &&
        saved.at >= hour &&
        saved.value.at(-1)?.t === hour - HOUR &&
        this.repo.latest('price-ranges', a.id)?.at === saved.at &&
        rallyReady
      )
        continue;
      try {
        const bars = await this.market.bars(a, maxRangeHours);
        const now = Date.now();
        if (now >= hour + HOUR) break;
        if (a === bitcoin) this.btcBenchmark = btcRallyBenchmark(bars);
        this.repo.transaction(() => {
          this.repo.put('bars', a.id, now, bars.slice(-100));
          this.repo.put<PriceRanges | null>('price-ranges', a.id, now, priceRanges(bars));
          if (a !== bitcoin && this.btcBenchmark?.asOf === hour)
            this.repo.put('btc-rallies', a.id, now, compareBtcRallies(bars, this.btcBenchmark));
        });
      } catch (error) {
        if (!failed) firstError = error instanceof Error ? error.message : String(error);
        failed++;
      }
      if (pace) await delay(pace);
    }
    if (failed) throw Error(`${failed} candle requests failed (${firstError})`);
  }
  decide(cutoff: number, hour = Math.floor(cutoff / HOUR) * HOUR, issued = Date.now()) {
    const previousRun = this.repo.latest('run', 'all', cutoff);
    const scheduled = cutoff - hour === DECISION_DELAY;
    const previousGap = scheduled ? this.repo.latest('decision-gap', 'all', cutoff) : undefined;
    if (previousRun?.at === cutoff || previousGap?.at === cutoff) return;
    const assets = this.assets(cutoff);
    if (!assets.length) return;
    const missed = decisionWasMissed(cutoff, issued);
    this.repo.transaction(() => {
      if (scheduled) {
        const previousCutoff = Math.max(
          previousRun && previousRun.at % HOUR === DECISION_DELAY ? previousRun.at : 0,
          previousGap?.at ?? 0,
        );
        const firstCutoff = previousCutoff ? previousCutoff + HOUR : cutoff;
        const lastCutoff = missed ? cutoff : cutoff - HOUR;
        if (firstCutoff <= lastCutoff) {
          this.repo.put<DecisionGap>('decision-gap', 'all', lastCutoff, {
            firstCutoff,
            count: (lastCutoff - firstCutoff) / HOUR + 1,
          });
        }
      }
      if (missed) return;
      const feedsAt = Object.keys(feeds).map((s) => this.repo.latest<Story[]>('feed', s, cutoff));
      const newsReady = feedsAt.some((f) => f && cutoff - f.at < 20 * MIN);
      const stories = feedsAt.flatMap((f) => (f && cutoff - f.at < 20 * MIN ? f.value : []));
      const bitcoin = bitcoinExpansion(
        this.repo.latest<Bar[]>('bars', 'BTC', cutoff)?.value ?? [],
        hour,
      );
      const expansionSignals: Record<string, ExpansionSignal> = {};
      for (const a of assets) {
        const position = this.repo.latest<Position>('position', a.id, cutoff);
        const quote = this.repo.latest<Quote>('quote', a.id, cutoff);
        const signal = score({
          id: a.id,
          hour,
          cutoff,
          stories,
          newsReady,
          quote,
          position,
          previous: this.repo.latest<Position>('position', a.id, (position?.at ?? cutoff) - HOUR),
          bars: this.repo.latest<Bar[]>('bars', a.id, cutoff)?.value ?? [],
        });
        this.repo.put('signal', a.id, cutoff, { ...signal, issued });
        if (a.id !== 'BTC') {
          const stats = this.repo.latest<BtcRallyStats | null>('btc-rallies', a.id, cutoff)?.value;
          expansionSignals[a.id] = expansionSignal(a, stats, bitcoin, quote, hour, cutoff);
        }
      }
      this.repo.put<ExpansionRun>('btc-expansion', 'all', cutoff, {
        version: btcExpansionVersion,
        cutoff,
        issued,
        expires: cutoff + HOUR,
        bitcoin,
        signals: expansionSignals,
      });
      this.repo.put('run', 'all', cutoff, { issued, count: assets.length });
    });
  }
}
