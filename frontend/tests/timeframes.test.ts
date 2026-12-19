import assert from 'node:assert/strict';
import test from 'node:test';
import { readRtmHourlyCandles, readRtmPriceHistory } from '../src/api/contracts.ts';
import { DAY, type DailyPrice } from '../src/rtm-types.ts';
import { buildRtmTimeframes } from '../src/features/rtm/timeframes.ts';

const HOUR = 60 * 60_000;

test('RTM timeframe views aggregate calendar periods and keep partial periods explicit', () => {
  const now = Date.UTC(2026, 3, 15, 12, 30);
  const daily: DailyPrice[] = [];
  for (let at = Date.UTC(2024, 0, 2); at <= Date.UTC(2026, 3, 15); at += DAY) {
    const close = 100 + daily.length / 10;
    daily.push({ at, open: close - 0.5, close, low: close - 2, high: close + 2, volume: 10 });
  }
  const hourly: DailyPrice[] = Array.from({ length: 10 }, (_, i) => {
    const at = Math.floor(now / HOUR) * HOUR - (9 - i) * HOUR;
    return { at, open: 150 + i, close: 151 + i, low: 149 + i, high: 153 + i, volume: 2 };
  });
  const views = buildRtmTimeframes({
    hourly,
    daily,
    weeklyFallback: [],
    dailySource: 'Coinbase Exchange · BTC-USD',
    weeklySource: 'Derived from Coinbase Exchange · BTC-USD',
    hourlySource: 'Kraken OHLC · BTC/USD',
    now,
  });

  assert.deepEqual(views.map(({ key }) => key), ['yearly', 'monthly', 'weekly', 'daily', 'hourly']);
  const yearly = views[0];
  const monthly = views[1];
  const weekly = views[2];
  const dailyView = views[3];
  const hourlyView = views[4];
  assert.equal(yearly.count, 3);
  assert.equal(yearly.candles.at(-1)?.complete, false);
  assert.equal(yearly.candles.at(-1)?.currentPeriod, true);
  assert.equal(yearly.candles.at(-1)?.at, daily.at(-1)?.at);
  assert.equal(monthly.candles.at(-1)?.complete, false);
  assert.equal(monthly.candles.at(-1)?.currentPeriod, true);
  assert.equal(weekly.candles.at(-1)?.complete, false);
  assert.equal(weekly.candles.at(-1)?.currentPeriod, true);
  assert.equal(dailyView.count, daily.length);
  assert.equal(hourlyView.count, hourly.length);
  assert.equal(new Date(weekly.candles.at(-1)!.periodStart).getUTCDay(), 1);
  assert.ok(yearly.changePct! > 0);
  assert.ok(dailyView.mean !== undefined);
  assert.ok(hourlyView.rangeHigh! > hourlyView.rangeLow!);
});

test('daily history gaps are counted without inventing candles', () => {
  const now = Date.UTC(2026, 1, 10);
  const first = Date.UTC(2026, 0, 1) + DAY;
  const daily: DailyPrice[] = Array.from({ length: 35 }, (_, i) => ({
    at: first + i * DAY,
    close: 100 + i,
  })).filter(({ at }) => at !== first + 10 * DAY);
  const views = buildRtmTimeframes({
    hourly: [],
    daily,
    weeklyFallback: [],
    dailySource: 'Coinbase Exchange · XYZ-USD',
    weeklySource: 'Kraken OHLC · XYZ/USD',
    hourlySource: 'Kraken OHLC · XYZ/USD',
    now,
  });
  const dailyView = views.find(({ key }) => key === 'daily')!;
  assert.equal(dailyView.count, 34);
  assert.equal(dailyView.gaps, 1);
});

test('old partial calendar periods stay distinct from current periods and skipped buckets are counted', () => {
  const now = Date.UTC(2026, 0, 1, 12);
  const daily: DailyPrice[] = [
    { at: Date.UTC(2024, 0, 16), close: 100 },
    { at: Date.UTC(2024, 0, 17), close: 101 },
    { at: Date.UTC(2024, 2, 16), close: 105 },
    { at: Date.UTC(2024, 2, 17), close: 106 },
  ];
  const views = buildRtmTimeframes({
    hourly: [],
    daily,
    weeklyFallback: [],
    dailySource: 'Kraken OHLC · XYZ/USD',
    weeklySource: 'Derived from Kraken OHLC · XYZ/USD',
    hourlySource: 'No hourly candles collected',
    now,
  });
  const yearly = views.find(({ key }) => key === 'yearly')!;
  const monthly = views.find(({ key }) => key === 'monthly')!;
  assert.equal(yearly.candles.at(-1)?.complete, false);
  assert.equal(yearly.candles.at(-1)?.currentPeriod, false);
  assert.equal(monthly.count, 2);
  assert.equal(monthly.gaps, 1);
});

test('RTM candle contracts keep only closed, aligned hourly and daily observations', () => {
  const cutoff = Date.UTC(2026, 0, 3);
  const hourStart = cutoff - HOUR;
  const hourly = readRtmHourlyCandles([
    { t: hourStart, o: 100, h: 105, l: 98, c: 102, v: 5 },
    { t: cutoff, o: 102, h: 107, l: 100, c: 106, v: 4 },
    { t: hourStart + 30_000, o: 100, h: 105, l: 98, c: 102, v: 5 },
  ], cutoff);
  assert.equal(hourly.length, 1);
  assert.equal(hourly[0].at, cutoff);
  assert.equal(hourly[0].open, 100);

  const history = readRtmPriceHistory({
    source: 'Coinbase Exchange',
    product: 'BTC-USD',
    status: 'backfilling',
    updatedAt: cutoff - 1,
    dailyCheckedAt: cutoff - 2,
    dailyBackfilledAt: cutoff - 3,
    dailyNextBefore: cutoff - DAY,
    dailyComplete: false,
    daily: [
      { at: cutoff - DAY, open: 99, high: 103, low: 98, close: 101, volume: 10 },
      { at: cutoff + DAY, close: 200 },
    ],
  }, cutoff);
  assert.equal(history?.daily.length, 1);
  assert.equal(history?.product, 'BTC-USD');
  assert.equal(readRtmPriceHistory({
    source: 'Coinbase Exchange',
    product: 'BTC-USD',
    status: 'backfilling',
    updatedAt: cutoff - 1,
    dailyCheckedAt: cutoff + 1,
    dailyBackfilledAt: cutoff - 3,
    dailyNextBefore: cutoff - DAY,
    dailyComplete: false,
    daily: [],
  }, cutoff), undefined);
  assert.equal(readRtmPriceHistory({ source: 'Coinbase', status: 'bad' }, cutoff), undefined);
});
