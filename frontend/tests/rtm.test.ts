import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstRetest, type CoinBase } from '../src/features/rtm/coin-bases.ts';
import { buildRtmComparison, comparisonWindows } from '../src/features/rtm/comparison.ts';
import { buildMarketComposition } from '../src/features/rtm/composition.ts';
import {
  confluenceFeatureVersion,
  confluenceHistoryDays,
  confluenceSequenceFeatures,
  confluenceZoneFeatures,
  confluenceInput,
  splitConfluenceWindows,
} from '../src/features/rtm/confluence-data.ts';
import { parseConfluenceModel, predictConfluence } from '../src/features/rtm/confluence-model.ts';
import { localLmStudioBaseUrl } from '../src/features/rtm/lm-studio-config.ts';
import { retestHorizon, summarizeRetestSplits } from '../src/features/rtm/retest-data.ts';
import { prepareRtmExamples } from '../src/features/rtm/training-data.ts';
import { FixtureMarket } from './reference/fixture.ts';
import {
  basePosition,
  countTrainingEpisodes,
  type Base,
  currentConfluence,
  detectBases,
  manualZone,
  replayConfluence,
} from '../src/rtm.ts';
import { parseCoinBossCaps, parseTradingViewDailyCsv } from './reference/rtm-data.ts';
import { DAY, WEEK, indexIds, type CapPoint, type DailyPrice, type IndexId } from '../src/rtm-types.ts';
import { intersectsZone, usesWasmZones } from '../src/rtm-wasm.ts';
import { Scanner } from './reference/scanner.ts';
import { Store } from './reference/storage.ts';

test('the WebAssembly price-zone kernel includes boundaries and rejects gaps', () => {
  assert.equal(usesWasmZones, true);
  assert.equal(intersectsZone(4, 5, 5, 6), true);
  assert.equal(intersectsZone(6, 8, 5, 6), true);
  assert.equal(intersectsZone(6.01, 8, 5, 6), false);
  assert.equal(intersectsZone(1, 4.99, 5, 6), false);
});

test('CoinBoss totals share one observation and only use completed daily snapshots', () => {
  const now = Date.parse('2026-12-09T15:00:00Z');
  const parsed = parseCoinBossCaps(
    {
      success: true,
      updated_at: now,
      total_mcap: 1500,
      breakdown: { btc: 700, eth: 300, stable: 200 },
      history: [
        { date: '2026-12-08', total: 1400, btc: 650, eth: 280, stable: 200 },
        { date: '2026-12-09', total: 1500, btc: 700, eth: 300 },
      ],
    },
    now,
  );
  assert.deepEqual(parsed.current, {
    at: now,
    TOTAL: 1500,
    TOTAL2: 800,
    TOTAL3: 500,
    total3WithoutStablecoins: 300,
  });
  assert.equal(parsed.daily.length, 1);
  assert.equal(parsed.daily[0].at, Date.parse('2026-12-09T00:00:00Z'));
});

test('TradingView CSV turns open times into closed UTC days and skips unclosed candles', () => {
  const now = Date.parse('2026-12-09T15:00:00Z');
  assert.deepEqual(
    [
      ...parseTradingViewDailyCsv(
        'time,high,low,close\n2026-12-08,520,490,500\n2026-12-09,530,500,510',
        now,
      ),
    ],
    [
      [
        Date.parse('2026-12-09T00:00:00Z'),
        { at: Date.parse('2026-12-09T00:00:00Z'), close: 500, high: 520, low: 490 },
      ],
    ],
  );
  assert.throws(
    () => parseTradingViewDailyCsv('time,close\n2026-12-09T01:00:00Z,510', now),
    /UTC daily/,
  );
});

test('an RTM base is confirmed only after departure and disappears after invalidation', () => {
  const bars = [102, 101, 100, 101, 102, 101, 100, 101, 102, 101, 100, 100.1, 101.5, 104].map(
    (close, i) => ({ at: (i + 1) * DAY, close }),
  );
  assert.equal(detectBases(bars, 13 * DAY).length, 0);
  const base = detectBases(bars, 14 * DAY).find(({ low }) => low === 100);
  assert.equal(base?.pattern, 'DBR');
  assert.equal(base?.touches, 0);
  assert.equal(basePosition(base!, 100, 'demand'), 'In zone');
  const weekly = bars.map(({ at, ...bar }) => ({ ...bar, at: at * (WEEK / DAY) }));
  assert.equal(detectBases(weekly, 14 * WEEK, WEEK).find(({ low }) => low === 100)?.pattern, 'DBR');
  assert.equal(
    detectBases([...bars, { at: 15 * DAY, close: 99 }], 15 * DAY).some(({ low }) => low === 100),
    false,
  );
});

test('a same-day touch and reaction needs evidence of the event order', () => {
  const base: CoinBase = {
    low: 98, high: 100, side: 'demand', pattern: 'DBR', formed: DAY, confirmed: 2 * DAY,
    touches: 0, range: 2, strength: 2, brokeSwing: true,
  };
  const future = Array.from({ length: retestHorizon }, (_, i) => ({
    at: (i + 3) * DAY, open: 103, low: 101, high: 104, close: 103,
  }));
  const touch = { ...future[0], low: 99, close: 101 };
  assert.equal(firstRetest(base, [touch, ...future.slice(1)]), 'ambiguous');
  assert.equal(firstRetest(base, [{ ...touch, close: 102 }, ...future.slice(1)]), 'reaction');
  assert.equal(firstRetest(base, [{ ...touch, low: 97, close: 102 }, ...future.slice(1)]), 'ambiguous');
});

test('retest coverage counts dates and preserves ambiguous touches', () => {
  const dates = Array.from({ length: 20 }, (_, i) => (i + 1) * retestHorizon * DAY);
  const examples = dates.flatMap((cutoff) => {
    const example = { cutoff, labelEnd: cutoff + retestHorizon * DAY, candles: [], zone: [], selected: true };
    return [
      { ...example, touch: 0, reaction: null },
      { ...example, touch: 1, reaction: null },
      { ...example, touch: 1, reaction: 1 },
      { ...example, touch: 1, reaction: 1, selected: false },
    ];
  });
  const splits = summarizeRetestSplits(examples.toReversed());
  assert.deepEqual(splits.map(({ dates }) => dates), [11, 3, 3, 3]);
  assert.deepEqual(splits[1], {
    name: 'validation', firstCutoff: dates[11], lastCutoff: dates[13], dates: 3,
    withTouch: 3, withoutTouch: 3, withReaction: 3, withoutReaction: 0, withAmbiguousReaction: 3,
  });
});

const initial = { TOTAL: 1500, TOTAL2: 800, TOTAL3: 500 };
const targets = { TOTAL: manualZone(1350), TOTAL2: manualZone(720), TOTAL3: manualZone(450) };

test('replay requires joint index arrivals and measures the coin only on aligned dates', () => {
  const caps: CapPoint[] = [];
  const coin: DailyPrice[] = [];
  for (let week = 0; week < 6; week++) {
    for (let day = 0; day < 8; day++) {
      const at = (1 + day + week * 8) * DAY;
      const move = day >= 2 && day <= 4 ? 0.9 : 1;
      caps.push({
        at,
        TOTAL: initial.TOTAL * move,
        TOTAL2: initial.TOTAL2 * move,
        TOTAL3: initial.TOTAL3 * move,
      });
      coin.push({ at, close: 100, low: day === 2 ? 80 : 99, high: 101 });
    }
  }
  assert.equal(countTrainingEpisodes(caps), 6);
  const result = replayConfluence(caps, initial, targets, 'demand', coin, 100, manualZone(90));
  assert.equal(result.tested, 6);
  assert.equal(result.matched, 6);
  assert.equal(result.hits, 6);
  assert.equal(result.projected?.median, 80);

  const spreadApart = caps.map((row, i) => ({
    ...row,
    TOTAL3: i % 8 === 6 ? targets.TOTAL3.low : initial.TOTAL3,
  }));
  assert.equal(replayConfluence(spreadApart, initial, targets, 'demand', coin, 100).matched, 0);
  assert.equal(
    currentConfluence(caps.slice(0, 3), caps[2], targets, 'demand'),
    'All three indices in their zones',
  );
  assert.equal(
    currentConfluence(caps.slice(0, 6), caps[5], targets, 'demand'),
    'Daily reaction observed after all three zones were reached',
  );
});

test('training freezes past features at the cutoff and skips gaps in market history', () => {
  const closes = [
    ...Array.from({ length: 57 }, (_, i) => 101 + i % 2),
    100, 100.1, 101.5, 104, 104, 100.05, 101, 102, 102, 103, 104,
  ];
  const caps = closes.map((close, i) => ({
    at: (i + 1) * DAY, TOTAL: close * 3, TOTAL2: close * 2, TOTAL3: close,
  }));
  const coin = closes.map((close, i) => ({ at: (i + 1) * DAY, close }));
  const original = prepareRtmExamples(caps, coin);
  assert.equal(original.completeWindows, 1);
  const [window] = original.windows;
  const [scenario] = window.scenarios;
  assert.equal(window.cutoff, 61 * DAY);
  assert.equal(window.market.btc.changes.length, 60);
  assert.equal(scenario.side, 'demand');
  assert.equal(scenario.aligned, true);
  assert.equal(scenario.coinLabels?.targetHit, true);

  const raised = caps.map((row, i) => i <= 60 ? row : { ...row, TOTAL: 315, TOTAL2: 210, TOTAL3: 105 });
  const [later] = prepareRtmExamples(raised, coin).windows;
  assert.deepEqual(later.market, window.market);
  assert.deepEqual(later.scenarios[0].zones, scenario.zones);
  assert.equal(later.scenarios[0].aligned, false);
  assert.equal(later.scenarios[0].coinLabels, null);
  assert.equal(prepareRtmExamples(caps.filter((_, i) => i !== 30), coin).completeWindows, 0);
});

test('the worker can collect market-cap and coin histories through the existing scanner', async () => {
  const db = new Store(false, ':memory:');
  try {
    const scanner = new Scanner(db, new FixtureMarket());
    await scanner.collectUniverse();
    await scanner.rtmMarketCaps();
    await scanner.rtmCoinPrices();
    assert.ok(db.latest('rtm-caps', 'all'));
    assert.ok(db.latest('rtm-daily', 'SOL'));
    assert.ok(db.latest('rtm-weekly', 'SOL'));
  } finally {
    db.db.close();
  }
});

test('market-confluence features are cutoff-frozen and include all three nested index components', () => {
  const history: CapPoint[] = Array.from({ length: confluenceHistoryDays + 1 }, (_, i) => ({
    at: (i + 1) * DAY,
    TOTAL: 1000 + i * 3,
    TOTAL2: 600 + i * 2,
    TOTAL3: 300 + i,
  }));
  const prices: DailyPrice[] = history.map(({ at }, i) => ({ at, close: 100 + i }));
  const cutoff = history.at(-1)!.at;
  const base = (price: number): Base => ({
    low: price * 0.96,
    high: price * 0.98,
    side: 'demand',
    pattern: 'DBR',
    formed: cutoff - 10 * DAY,
    confirmed: cutoff - 5 * DAY,
    touches: 0,
    strength: 2,
  });
  const bases = Object.fromEntries(indexIds.map((id) => [id, base(history.at(-1)![id])])) as Record<IndexId, Base>;
  const coinBase = base(prices.at(-1)!.close);
  const input = confluenceInput(history, prices, 'demand', bases, coinBase);
  assert.ok(input);
  assert.equal(input.sequence.length, confluenceHistoryDays);
  assert.ok(input.sequence.every((row) => row.length === confluenceSequenceFeatures));
  assert.equal(input.zones.length, confluenceZoneFeatures);
  assert.ok(input.sequence.flat().every(Number.isFinite));
  assert.ok(input.zones.every(Number.isFinite));

  const futureChanged = confluenceInput(history, [...prices, { at: cutoff + DAY, close: 1_000_000 }], 'demand', bases, coinBase);
  assert.deepEqual(futureChanged, input);
});

test('confluence splits keep both sides together and purge overlapping outcome windows', () => {
  const windows = Array.from({ length: 250 }, (_, i) => {
    const cutoff = (i + 1) * 8 * DAY;
    return ['demand', 'supply'].map((side) => ({ cutoff, labelEnd: cutoff + 7 * DAY, side }));
  }).flat();
  const splits = splitConfluenceWindows(windows);
  assert.deepEqual(Object.fromEntries(Object.entries(splits).map(([name, rows]) => [
    name, new Set(rows.map(({ cutoff }) => cutoff)).size,
  ])), { train: 150, validation: 37, calibration: 25, test: 38 });
  assert.ok(Math.max(...splits.train.map(({ labelEnd }) => labelEnd)) < splits.validation[0].cutoff);
  assert.ok(Math.max(...splits.validation.map(({ labelEnd }) => labelEnd)) < splits.calibration[0].cutoff);
  assert.ok(Math.max(...splits.calibration.map(({ labelEnd }) => labelEnd)) < splits.test[0].cutoff);
});

test('market composition separates nested TOTAL indexes into non-overlapping categories', () => {
  const composition = buildMarketComposition({ TOTAL: 1500, TOTAL2: 800, TOTAL3: 500 });
  assert.ok(composition);
  assert.deepEqual(composition.slices.map(({ id, value }) => [id, value]), [
    ['bitcoin', 700],
    ['ethereum', 300],
    ['other', 500],
  ]);
  assert.equal(composition.slices.reduce((sum, { share }) => sum + share, 0), 1);
  assert.equal(buildMarketComposition({ TOTAL: 800, TOTAL2: 900, TOTAL3: 500 }), undefined);
  assert.equal(buildMarketComposition({ TOTAL: 1500, TOTAL2: 800, TOTAL3: 900 }), undefined);
});

test('shared chart comparison uses matching closed dates and shows different horizons', () => {
  const daily: CapPoint[] = Array.from({ length: 91 }, (_, i) => ({
    at: (i + 1) * DAY,
    TOTAL: 1000 + i,
    TOTAL2: 600 + 0.5 * i,
    TOTAL3: 300 + 0.25 * i,
  }));
  const prices: DailyPrice[] = daily.map(({ at }, i) => ({ at, close: 10 + i * 0.1 }));
  const caps = { source: 'TradingView CSV' as const, current: daily.at(-1)!, daily };
  const comparison = buildRtmComparison(caps, prices);
  assert.equal(comparison.points.length, 91);
  assert.equal(comparison.changes[0].days, 1);
  assert.ok(Math.abs(comparison.changes[0].series.TOTAL! - ((1090 / 1089 - 1) * 100)) < 1e-9);
  assert.equal(comparison.changes[3].days, 90);

  const missingDate = buildRtmComparison(caps, prices.filter(({ at }) => at !== 90 * DAY));
  assert.equal(missingDate.points.length, 90);
  assert.equal(missingDate.changes[0].series.TOTAL, null);
});

test('shared-date coin and TOTAL comparisons expose annual and multi-year windows', () => {
  const daily: CapPoint[] = Array.from({ length: 2000 }, (_, i) => ({
    at: (i + 1) * DAY,
    TOTAL: 1000 + i,
    TOTAL2: 600 + i * 0.7,
    TOTAL3: 300 + i * 0.4,
  }));
  const prices: DailyPrice[] = daily.map(({ at }, i) => ({ at, close: 10 + i * 0.05 }));
  const caps = { source: 'TradingView CSV' as const, current: daily.at(-1)!, daily };
  const comparison = buildRtmComparison(caps, prices);
  assert.deepEqual(comparisonWindows, [30, 90, 180, 365, 730, 1825, 3650]);
  assert.equal(comparison.points.length, 2000);
  assert.ok(comparison.changes.find(({ days }) => days === 365)?.series.TOTAL3 !== null);
  assert.ok(comparison.changes.find(({ days }) => days === 365)?.series.coin !== null);
  assert.ok(comparison.changes.find(({ days }) => days === 1825)?.series.coin !== null);
  assert.equal(comparison.changes.find(({ days }) => days === 3650)?.series.coin, null);
});

test('LM Studio configuration is strictly loopback-only', () => {
  assert.equal(localLmStudioBaseUrl(), 'http://127.0.0.1:1234/v1');
  assert.equal(localLmStudioBaseUrl('http://localhost:1234/v1/'), 'http://localhost:1234/v1');
  assert.throws(() => localLmStudioBaseUrl('https://127.0.0.1:1234/v1'));
  assert.throws(() => localLmStudioBaseUrl('http://example.com:1234/v1'));
  assert.throws(() => localLmStudioBaseUrl('http://127.0.0.1:1234/v1?target=example.com'));
});

test('a promoted confluence artifact is dimension-checked and inference is calibrated', () => {
  const convolution = (inputs: number) => ({
    weights: Array.from({ length: 16 }, () => Array.from({ length: inputs }, () => [0, 0, 0])),
    bias: Array(16).fill(0),
  });
  const dense = (inputs: number, outputs: number) => ({
    weights: Array.from({ length: outputs }, () => Array(inputs).fill(0)),
    bias: Array(outputs).fill(0),
  });
  const evaluation = (networkBrier: number) => Object.fromEntries(
    ['alignment', 'coinTargetGivenAlignment', 'joint'].map((key) => [
      key, { dates: 30, positiveDates: 12, negativeDates: 12, brier: networkBrier, calibrationError: 0.05 },
    ]),
  );
  const evaluationSet = () => ({
    baseRate: evaluation(0.3),
    linear: evaluation(0.25),
    network: evaluation(0.15),
  });
  const artifact = {
    version: 1,
    featureVersion: confluenceFeatureVersion,
    coin: 'XRP',
    pair: 'XXRPZUSD',
    marketSource: 'TradingView CSV',
    testDates: 30,
    testThrough: 250 * DAY,
    sequenceMean: Array(confluenceSequenceFeatures).fill(0),
    sequenceScale: Array(confluenceSequenceFeatures).fill(1),
    zoneMean: Array(confluenceZoneFeatures).fill(0),
    zoneScale: Array(confluenceZoneFeatures).fill(1),
    convolutions: [convolution(confluenceSequenceFeatures), convolution(16), convolution(16), convolution(16)],
    hidden: dense(2 * 16 + confluenceZoneFeatures, 24),
    heads: dense(24, 2),
    calibrationBias: [0, 0],
    testMetrics: { ...evaluationSet(), periods: [evaluationSet(), evaluationSet()] },
  };
  const model = parseConfluenceModel(artifact);
  assert.ok(model);
  const result = predictConfluence(model, {
    sequence: Array.from({ length: confluenceHistoryDays }, () => Array(confluenceSequenceFeatures).fill(0)),
    zones: Array(confluenceZoneFeatures).fill(0),
  });
  assert.deepEqual(result, { alignment: 0.5, coinTargetGivenAlignment: 0.5, joint: 0.25 });
  assert.equal(parseConfluenceModel({ ...artifact, marketSource: 'CoinBoss proxy' }), undefined);
  assert.equal(parseConfluenceModel({ ...artifact, testThrough: artifact.testThrough + 1 }), undefined);
  assert.equal(parseConfluenceModel({
    ...artifact,
    testMetrics: { ...artifact.testMetrics, network: evaluation(0.4) },
  }), undefined);
});
