import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, MIN, matches, score, type Evidence } from '../src/domain.ts';
import { FixtureMarket } from '../src/fixture.ts';
import { parseFeed } from '../src/providers.ts';
import { Scanner } from '../src/scanner.ts';
import { outcome, type Issued } from '../src/outcomes.ts';
import { Store } from '../src/storage.ts';

test('closed rising bars and healthy independent inputs can generate a bullish call', async () => {
  const market = new FixtureMarket(),
    a = (await market.universe())[0],
    bars = await market.bars(a);
  const hour = bars.at(-1)!.t + HOUR,
    cutoff = hour + 5 * MIN;
  const e: Evidence = {
    id: 'BTC',
    hour,
    cutoff,
    bars,
    newsReady: true,
    stories: [],
    quote: { at: cutoff, value: { bid: 100, ask: 100.01 } },
  };
  assert.equal(score(e).direction, 'BULLISH');
  assert.equal(score({ ...e, newsReady: false }).direction, 'INSUFFICIENT DATA');
  assert.equal(
    score({ ...e, quote: { ...e.quote!, at: cutoff - 3 * MIN } }).direction,
    'INSUFFICIENT DATA',
  );
  assert.equal(score({ ...e, bars: bars.slice(1) }).direction, 'INSUFFICIENT DATA');
});
test('news excludes common tickers without context and parses dated publisher links', () => {
  assert.equal(matches('ONE exchange halts', 'ONE'), false);
  assert.equal(matches('$ONE exchange halts', 'ONE'), true);
  const xml =
    '<rss><channel><item><title><![CDATA[Bitcoin & markets]]></title><link>https://example.org/a?utm_source=x</link><pubDate>Mon, 07 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>';
  assert.equal(parseFeed(xml, 'demo')[0].url, 'https://example.org/a');
  assert.throws(() => parseFeed('<html/>', 'demo'));
});
test('atomic decisions reuse a cutoff and measure only observed outcomes', async () => {
  const db = new Store(false, ':memory:'),
    scanner = new Scanner(db, new FixtureMarket());
  try {
    await scanner.collectUniverse();
    await scanner.quotes();
    await scanner.candles(0);
    await scanner.news('CoinDesk');
    const cutoff = Date.now();
    scanner.decide(cutoff);
    scanner.decide(cutoff);
    assert.equal(
      db.db.prepare("SELECT count(*) n FROM observation WHERE kind='signal'").get()?.n,
      3,
    );
    const s = db.latest<Issued>('signal', 'BTC')!.value;
    assert.equal(s.direction, 'BULLISH');
    assert.equal(outcome(db, 'BTC', s, cutoff), null);
    db.put('quote', 'BTC', s.issued + 4 * HOUR, { bid: 330, ask: 330 });
    assert.ok(outcome(db, 'BTC', s, s.issued + 4 * HOUR)! > 0);
    assert.throws(() =>
      db.transaction(() => {
        db.put('test', 'a', 1, 1);
        throw Error('interrupt');
      }),
    );
    assert.equal(db.latest('test', 'a'), undefined);
  } finally {
    db.db.close();
  }
});

test('100 symbols publish atomically and later input cannot revise an issued run', async () => {
  class HundredMarkets extends FixtureMarket {
    override async universe() {
      return Array.from({ length: 100 }, (_, i) => ({
        id: 'COIN' + i,
        pair: 'PAIR' + i,
        turnover: 100 - i,
      }));
    }
  }
  const db = new Store(false, ':memory:');
  try {
    const scanner = new Scanner(db, new HundredMarkets());
    await scanner.collectUniverse();
    const cutoff = Date.now();
    scanner.decide(cutoff);
    const count = db.db.prepare("SELECT count(*) n FROM observation WHERE kind='signal'").get()?.n;
    assert.equal(count, 100);
    db.put('quote', 'COIN0', cutoff + 1, { bid: 1, ask: 1 });
    scanner.decide(cutoff);
    const signal = db.latest<Issued>('signal', 'COIN0')!.value;
    assert.equal(signal.direction, 'INSUFFICIENT DATA');
    assert.equal(signal.mid, null);
  } finally {
    db.db.close();
  }
});
