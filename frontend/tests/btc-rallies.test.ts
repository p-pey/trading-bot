import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  btcRallyBenchmark,
  compareBtcRallies,
  qualifiesForRallyScreen,
} from '../src/btc-rallies.ts';
import { closedPriceChanges } from '../src/coin-details.ts';
import { DECISION_DELAY, HOUR, MIN, type Bar } from '../src/domain.ts';
import { bitcoinExpansion, expansionSignal, expansionStatus, type ExpansionRun } from '../src/btc-expansion.ts';
import { FixtureMarket } from './reference/fixture.ts';
import { Scanner } from './reference/scanner.ts';
import { Store } from './reference/storage.ts';

function risingBars(multiplier: number): Bar[] {
  return Array.from({ length: 720 }, (_, index) => {
    const c = 100 * multiplier ** index;
    return { t: (24 + index) * HOUR, c, l: c, h: c, v: 1 };
  });
}

test('the BTC rally screen uses aligned four-hour windows and current relative strength', () => {
  const benchmark = btcRallyBenchmark(risingBars(1.003))!;
  const stronger = compareBtcRallies(risingBars(1.006), benchmark);
  assert.ok(stronger && qualifiesForRallyScreen(stronger));
  assert.equal(stronger.wins, stronger.trials);
  assert.equal(stronger.downsideExcess, null);
  const weaker = compareBtcRallies(risingBars(1.002), benchmark);
  assert.ok(weaker && !qualifiesForRallyScreen(weaker));
  assert.equal(weaker.wins, 0);
  assert.equal(compareBtcRallies(risingBars(1.006).slice(-100), benchmark), null);
});

test('price changes use exact 1 and 24 hour closing prices', () => {
  const bars = risingBars(1.005);
  const changes = closedPriceChanges(bars)!;
  assert.ok(Math.abs(changes.change1h! - 0.5) < 1e-8);
  assert.ok(Math.abs(changes.change24h! - 100 * (1.005 ** 24 - 1)) < 1e-8);
  assert.equal(closedPriceChanges(bars.filter((_, n) => n !== 718))?.change1h, undefined);
  assert.equal(changes.asOf, bars.at(-1)!.t + HOUR);
});

test('the expansion panel distinguishes pending, expired, and missed hourly scans', () => {
  const cutoff = 100 * HOUR + 5 * MIN;
  const run: ExpansionRun = {
    version: '1.0', cutoff, issued: cutoff, expires: cutoff + HOUR, bitcoin: null, signals: {},
  };

  assert.deepEqual(expansionStatus(undefined, undefined, cutoff), { state: 'PENDING' });
  assert.deepEqual(expansionStatus(run, cutoff - HOUR, cutoff), { state: 'ACTIVE', run });
  assert.deepEqual(expansionStatus(run, undefined, run.expires), { state: 'EXPIRED', expiredAt: run.expires });
  assert.deepEqual(expansionStatus(run, run.expires, run.expires + MIN), { state: 'MISSED', cutoff: run.expires });
});

test('a BTC expansion needs fresh evidence, a breakout and coin outperformance', () => {
  const btc = risingBars(1.003);
  const stats = compareBtcRallies(risingBars(1.006), btcRallyBenchmark(btc)!)!;
  const hour = stats.asOf;
  const cutoff = hour + DECISION_DELAY;
  const regime = bitcoinExpansion(btc, hour)!;
  const coin = { id: 'SOL', pair: 'SOLUSD', turnover: 20e6 };
  const quote = { at: cutoff, value: { bid: 100, ask: 100.1 } };
  assert.equal(regime.confirmed, true);
  assert.equal(expansionSignal(coin, stats, regime, quote, hour, cutoff).state, 'CONFIRMED');
  assert.equal(
    expansionSignal(coin, stats, { ...regime, confirmed: false }, quote, hour, cutoff).state,
    'SETUP',
  );
  assert.equal(
    expansionSignal(coin, { ...stats, relativeFourHours: 0 }, regime, quote, hour, cutoff).state,
    'SETUP',
  );
  assert.equal(
    expansionSignal(coin, stats, regime, { ...quote, at: cutoff - 3 * MIN }, hour, cutoff).state,
    'UNAVAILABLE',
  );
  assert.equal(
    expansionSignal({ ...coin, turnover: 1000 }, stats, regime, quote, hour, cutoff).state,
    'WATCH',
  );
  assert.equal(bitcoinExpansion(btc.slice(0, -1), hour), null);
});

test('the hourly scanner saves a versioned BTC signal and excludes observations after cutoff', () => {
  const btc = risingBars(1.003);
  const stats = compareBtcRallies(risingBars(1.006), btcRallyBenchmark(btc)!)!;
  assert.ok(btcRallyBenchmark(btc)!.rallies.every(({ end }) => end <= stats.asOf - 4 * HOUR));
  const hour = stats.asOf;
  const cutoff = hour + DECISION_DELAY;
  const db = new Store(false, ':memory:');
  try {
    const scanner = new Scanner(db, new FixtureMarket());
    db.put('universe', 'all', hour, [
      { id: 'BTC', pair: 'BTCUSD', turnover: 1e9 },
      { id: 'SOL', pair: 'SOLUSD', turnover: 20e6 },
      { id: 'ETH', pair: 'ETHUSD', turnover: 25e6 },
    ]);
    db.put('bars', 'BTC', hour, btc.slice(-100));
    db.put('btc-rallies', 'SOL', hour, stats);
    db.put('btc-rallies', 'ETH', cutoff + 1, stats);
    db.put('quote', 'SOL', cutoff - MIN, { bid: 100, ask: 100.1 });
    scanner.decide(cutoff, hour, cutoff + 1);
    const run = db.latest<ExpansionRun>('btc-expansion', 'all', cutoff)?.value;
    assert.equal(run?.signals.SOL.state, 'CONFIRMED');
    assert.equal(run?.signals.ETH.state, 'UNAVAILABLE');
    assert.equal(run?.expires, cutoff + HOUR);
    assert.equal(run?.version, '1.0');
  } finally {
    db.db.close();
  }
});
