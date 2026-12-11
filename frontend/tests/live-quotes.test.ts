import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MIN } from '../src/domain.ts';
import { krakenTickerRequest, parseKrakenTicker } from '../src/kraken-ticker.ts';
import { marketQuote, type QuoteFrame } from '../src/live-quotes.ts';

test('Kraken ticker parsing accepts USD bids and asks and skips invalid updates', () => {
  const data = [
    { symbol: 'BTC/USD', bid: 100, ask: 101 },
    { symbol: 'ETH/USD', bid: 99, ask: 98 },
    { symbol: 'ETH/EUR', bid: 1, ask: 2 },
    { symbol: 'XRP/USD', bid: 0, ask: 1 },
    { symbol: 'SOL/USD', bid: '11', ask: 12 },
  ];
  for (const type of ['snapshot', 'update']) {
    assert.deepEqual(parseKrakenTicker(JSON.stringify({ channel: 'ticker', type, data })), [
      { symbol: 'BTC/USD', quote: { bid: 100, ask: 101 } },
    ]);
  }
  assert.deepEqual(parseKrakenTicker('{"channel":"heartbeat"}'), []);
  assert.deepEqual(parseKrakenTicker('bad JSON'), []);
});

test('browser and worker subscriptions request Kraken best bid and ask snapshots', () => {
  assert.deepEqual(JSON.parse(krakenTickerRequest('subscribe', ['BTC/USD', 'ETH/USD'])), {
    method: 'subscribe',
    params: {
      channel: 'ticker',
      symbol: ['BTC/USD', 'ETH/USD'],
      event_trigger: 'bbo',
      snapshot: true,
    },
  });
});

test('market prices select fresh streamed quotes and fall back to the saved pair', () => {
  const saved = { at: 100, value: { bid: 100, ask: 100 } };
  const bitcoin = { at: 100, value: { bid: 1000, ask: 1000 } };
  const frame: QuoteFrame = {
    at: 250,
    status: 'live',
    quotes: {
      ETH: { at: 200, value: { bid: 119, ask: 121 } },
      BTC: { at: 230, value: { bid: 1000, ask: 1000 } },
    },
  };
  assert.deepEqual(marketQuote('ETH', saved, bitcoin, frame, 100), {
    price: 120,
    priceInBtc: 0.12,
    spread: (200 * 2) / 240,
    quoteAt: 200,
    stale: false,
  });
  assert.equal(
    marketQuote('ETH', saved, bitcoin, { ...frame, status: 'offline' }, 250).priceInBtc,
    0.1,
  );
  assert.equal(marketQuote('ETH', { ...saved, at: 240 }, bitcoin, frame, 250).price, 100);
  const old = marketQuote('ETH', saved, bitcoin, { ...frame, at: 250 + 3 * MIN }, 250);
  assert.equal(old.stale, true);
  assert.equal(old.priceInBtc, undefined);
});
