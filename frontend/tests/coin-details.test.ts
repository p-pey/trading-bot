import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  btcPrice,
  fourHourRange,
  maxRangeHours,
  priceRanges,
  type ProjectSource,
} from '../src/coin-details.ts';
import { HOUR, matchingStories } from '../src/domain.ts';
import { FixtureMarket } from './reference/fixture.ts';
import {
  parseGeckoProject,
  parseGeckoProjectIds,
  parseProject,
  parseProjectIds,
  parseSpotBars,
} from './reference/providers.ts';
import { Scanner } from './reference/scanner.ts';
import { Store } from './reference/storage.ts';

test('Kraken candle ranges use each full window and exclude the in-progress candle', () => {
  const rows = Array.from({ length: maxRangeHours + 1 }, (_, index) => {
    const close = index + 10;
    return [(index + 1) * 3600, close, close + 1, close - 1, close, close, 1, 1];
  });
  const bars = parseSpotBars({ XXBTZUSD: rows, last: 0 }, 'XBTUSD', maxRangeHours);
  assert.equal(bars.length, 720);
  assert.deepEqual(priceRanges(bars), {
    asOf: 721 * HOUR,
    values: [
      { low: 705, high: 730 },
      { low: 561, high: 730 },
      { low: 9, high: 730 },
    ],
  });
  assert.deepEqual(priceRanges(bars.filter((_, index) => index !== 600))?.values, [
    { low: 705, high: 730 },
    null,
    null,
  ]);
  assert.throws(() => parseSpotBars({ ETHUSD: rows, SOLUSD: rows }, 'XBTUSD', 24), /Expected list/);
});

test('BTC prices use matched quote updates and preserve the BTC self-pair', () => {
  const coin = { at: 20, value: { bid: 1900, ask: 2100 } };
  const bitcoin = { at: 20, value: { bid: 99_900, ask: 100_100 } };
  assert.equal(btcPrice(coin, bitcoin), 0.02);
  assert.equal(btcPrice(bitcoin, bitcoin), 1);
  assert.equal(btcPrice(coin, { ...bitcoin, at: 10 }), undefined);
  assert.equal(btcPrice(coin), undefined);
});

test('the outlook band uses observed four-hour changes and needs enough history', () => {
  const closes = Array.from({ length: 49 }, (_, i) => 100 * 1.01 ** i);
  const range = fourHourRange(closes, 100);
  assert.equal(range?.samples, 12);
  assert.ok(Math.abs(range!.high - 100 * 1.01 ** 4) < 1e-8);
  assert.ok(Math.abs(range!.low - 100 / 1.01 ** 4) < 1e-8);
  assert.equal(fourHourRange(closes.slice(1), 100), null);
  assert.equal(fourHourRange(closes, null), null);
});

test('CoinPaprika profiles use unambiguous Kraken USD spot IDs and validated links', () => {
  const spot = { category: 'Spot', quote_currency_id: 'usd-us-dollars' };
  const markets = [
    { ...spot, pair: 'XBT/USD', base_currency_id: 'btc-bitcoin' },
    { ...spot, pair: 'ETH/USD', base_currency_id: 'eth-ethereum' },
    { ...spot, pair: 'ETH/USD', base_currency_id: 'eth-another-project' },
    { ...spot, pair: 'XRP/USD', base_currency_id: 'xrp-ripple', category: 'Futures' },
  ];
  assert.deepEqual([...parseProjectIds(markets)], [['BTC', 'btc-bitcoin']]);
  const payload = {
    id: 'btc-bitcoin',
    symbol: 'BTC',
    name: 'Bitcoin',
    type: 'coin',
    description: 'Peer-to-peer settlement network.',
    links: {
      website: ['javascript:alert(1)', 'https://bitcoin.org'],
      reddit: ['https://reddit.com.example.org/r/bitcoin', 'https://www.reddit.com/r/Bitcoin'],
    },
  };
  const profile = parseProject(payload, 'btc-bitcoin', 'BTC');
  assert.equal(profile.website, 'https://bitcoin.org/');
  assert.equal(profile.reddit, 'https://www.reddit.com/r/Bitcoin');
  assert.throws(() => parseProject(payload, 'btc-bitcoin', 'ETH'), /does not match/);
});

test('CoinGecko fallback verifies the Kraken USD pair and extracts project resources', () => {
  const market = { identifier: 'kraken' };
  const { ids, hasMore } = parseGeckoProjectIds({
    tickers: [
      { base: 'HYPE', target: 'USD', coin_id: 'hyperliquid', market },
      { base: 'HYPE', target: 'USDT', coin_id: 'another-project', market },
      { base: 'SOL', target: 'USD', coin_id: 'solana', market: { identifier: 'another-exchange' } },
    ],
  });
  assert.deepEqual([...ids], [['HYPE', 'hyperliquid']]);
  assert.equal(hasMore, false);
  const payload = {
    id: 'hyperliquid',
    symbol: 'hype',
    name: 'Hyperliquid',
    asset_platform_id: null,
    description: { en: '<p>Project description.</p>' },
    links: {
      homepage: ['https://hyperliquid.xyz/'],
      official_forum_url: ['https://example.org/forum'],
    },
  };
  const profile = parseGeckoProject(payload, 'hyperliquid', 'HYPE');
  assert.equal(profile.description, 'Project description.');
  assert.equal(profile.forum, 'https://example.org/forum');
  assert.equal(profile.source?.name, 'CoinGecko');
  assert.throws(() => parseGeckoProject(payload, 'hyperliquid', 'SOL'), /does not match/);
});

test('coin news matches project names and deduplicates stories in the selected window', () => {
  const story = {
    title: 'Update from Internet Computer developers',
    url: 'https://example.org/a',
    source: 'Test',
    published: 10,
  };
  const stories = [
    story,
    { ...story, url: 'https://example.org/b' },
    { ...story, title: 'ICP release', url: 'https://example.org/c', published: 5 },
  ];
  assert.deepEqual(matchingStories(stories, 'ICP', 5, 15, 'Internet Computer'), [story]);
  assert.deepEqual(matchingStories(stories, 'ICP', 5, 15), []);
  assert.deepEqual(
    matchingStories([{ ...story, title: 'Bitcoin Cash update' }], 'BTC', 5, 15, 'Bitcoin'),
    [],
  );
});

test('the scanner caches project profiles and long price ranges separately from scoring bars', async () => {
  const db = new Store(false, ':memory:');
  try {
    const market = new FixtureMarket();
    const scanner = new Scanner(db, market);
    await scanner.collectUniverse();
    await scanner.projects();
    await scanner.projects();
    await scanner.candles(0);
    assert.equal(db.history('project', 'BTC', 0, Date.now()).length, 1);
    const saved = db.latest<{ values: unknown[] }>('price-ranges', 'BTC');
    const bars = db.latest<unknown[]>('bars', 'BTC');
    assert.equal(bars?.value.length, 100);
    assert.equal(saved?.at, bars?.at);
    assert.ok(saved?.value.values.every(Boolean));
  } finally {
    db.db.close();
  }
});

test('the scanner uses fallback profiles when the primary catalog is incomplete', async () => {
  class IncompleteCatalog extends FixtureMarket {
    override async *projectIds(source: ProjectSource) {
      if (source === 'CoinPaprika') {
        yield new Map([['BTC', 'BTC']]);
        return;
      }
      yield new Map([['ETH', 'ETH']]);
      yield new Map([['SOL', 'SOL']]);
    }
  }
  const db = new Store(false, ':memory:');
  try {
    const scanner = new Scanner(db, new IncompleteCatalog());
    await scanner.collectUniverse();
    await scanner.projects();
    const expected = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana' };
    for (const [id, name] of Object.entries(expected)) {
      assert.equal(
        db.latest<{ profile?: { name?: string } }>('project', id)?.value.profile?.name,
        name,
      );
    }
  } finally {
    db.db.close();
  }
});
