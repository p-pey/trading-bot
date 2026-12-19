import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { readRtmCandles, readRtmProfiles } from '../frontend/src/api/contracts.ts';
import {
  candleFeatures, minimumRetestOutcomeDates, minimumRetestWindows, prepareRetests,
  retestFeatureVersion, retestHistory, retestHorizon, summarizeRetestSplits, zoneFeatures,
} from '../frontend/src/features/rtm/retest-data.ts';
import { historyDays, prepareRtmExamples } from '../frontend/src/features/rtm/training-data.ts';
import {
  confluenceFeatureVersion, confluenceHistoryDays, confluenceMinimumOutcomeDates, confluenceMinimumWindows,
  confluenceSequenceFeatures, confluenceZoneFeatures, splitConfluenceWindows,
} from '../frontend/src/features/rtm/confluence-data.ts';
import type { Asset } from '../frontend/src/domain.ts';
import { countTrainingEpisodes, rtmRules } from '../frontend/src/rtm.ts';
import { DAY, type DailyPrice, type MarketCaps } from '../frontend/src/rtm-types.ts';

const root = resolve(import.meta.dirname, '..');

function longestDailyStreak(rows: MarketCaps['daily']) {
  let longest = 0;
  let streak = 0;
  let previous: number | undefined;
  for (const { at } of rows) {
    streak = previous !== undefined && at - previous === DAY ? streak + 1 : 1;
    longest = Math.max(longest, streak);
    previous = at;
  }
  return longest;
}

function main() {
  const { values } = parseArgs({ options: {
    help: { type: 'boolean', short: 'h' },
    db: { type: 'string' },
    indices: { type: 'string' },
    coin: { type: 'string', default: 'XRP' },
    'coin-csv': { type: 'string' },
    'kraken-csv': { type: 'string' },
    'trade-csv': { type: 'string' },
    'retests': { type: 'boolean' },
    'with-profile': { type: 'boolean' },
    pair: { type: 'string' },
    output: { type: 'string' },
  } });
  if (values.help) {
    console.log(`Usage: npm run rtm:training -- [options]

--coin XRP              Coin symbol (default XRP)
--indices DIRECTORY     Directory with TOTAL.csv, TOTAL2.csv and TOTAL3.csv
--coin-csv FILE         Daily USD coin export instead of cached Kraken candles
--retests               Prepare daily coin first-retests independently of the indices
--kraken-csv FILE       Kraken 1440-minute OHLCVT archive (also supplies matching training candles)
--trade-csv FILE        Matching Kraken trade archive (with --kraken-csv and --with-profile)
--with-profile          Require a verified trade profile for each model candidate (with --retests)
--pair PAIR             Kraken pair for the selected coin (required to train either model)
--db FILE               Scanner database (defaults to SCANNER_DB or data/live.sqlite)
--output FILE           Write a new dataset file if all training checks pass
--help                  Show this help`);
    return;
  }
  const coin = values.coin.toUpperCase();
  if (!/^[A-Z0-9]{1,32}$/.test(coin)) throw new Error('Use a tracked coin symbol with letters and digits, such as XRP.');
  const coinCsv = values['coin-csv'];
  const krakenCsv = values['kraken-csv'];
  const tradeCsv = values['trade-csv'];
  const retests = Boolean(values.retests);
  const withProfile = Boolean(values['with-profile']);
  if ((withProfile || tradeCsv) && !retests) throw new Error('Trade-profile options require --retests.');
  if (retests && values.indices) throw new Error('--retests uses coin data independently of --indices.');
  if (coinCsv && krakenCsv) throw new Error('Choose one daily candle export.');
  if (tradeCsv && (!krakenCsv || !withProfile)) throw new Error('--trade-csv requires --kraken-csv and --with-profile.');
  const configuredDb = values.db ?? process.env.SCANNER_DB;
  const dbPath = configuredDb ?? resolve(root, 'data/live.sqlite');
  const missingDefaultDb = configuredDb === undefined && !existsSync(dbPath);
  let caps: MarketCaps | undefined;
  let prices: DailyPrice[] = [];
  let pair = values.pair;
  const now = Date.now();
  let profiles = readRtmProfiles(undefined, '', now);
  if (missingDefaultDb && (retests ? !coinCsv && !krakenCsv : !values.indices)) {
    throw new Error('Scanner database is missing. Supply a Kraken daily archive for retests or index exports for market confluence.');
  }
  if (retests ? !missingDefaultDb : (!values.indices || (!coinCsv && !missingDefaultDb))) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const latest = db.prepare('SELECT value FROM observation WHERE kind = ? AND id = ? AND at <= ? ORDER BY at DESC LIMIT 1');
      function observation<T>(kind: string, id: string): T | undefined {
        const row = latest.get(kind, id, now);
        return typeof row?.value === 'string' ? JSON.parse(row.value) as T : undefined;
      }
      if (!retests && !values.indices) caps = observation<MarketCaps>('rtm-caps', 'all');
      if (!coinCsv && !krakenCsv) prices = observation<DailyPrice[]>('rtm-daily', coin) ?? [];
      const cachedPair = observation<Asset[]>('universe', 'all')?.find((asset) => asset.id === coin)?.pair;
      if (cachedPair && pair && cachedPair !== pair) throw new Error(`The cached Kraken pair for ${coin} is ${cachedPair}.`);
      pair = cachedPair ?? pair;
      if (retests) profiles = readRtmProfiles(observation('rtm-volume-profile', coin), pair ?? '', now);
    } finally {
      db.close();
    }
  }
  function readCsv<T>(flag: string, path: string, extra: string[] = []): T {
    return JSON.parse(execFileSync(process.env.GO_BINARY || 'go', [
      '-C', resolve(root, 'backend'), 'run', './cmd/observatory', flag, resolve(path), ...extra,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 8 * 1024 * 1024 }));
  }
  if (values.indices) caps = readCsv<MarketCaps>('-rtm-indices', values.indices);
  if (coinCsv) prices = readCsv<DailyPrice[]>('-rtm-coin-csv', coinCsv);
  if (retests) {
    if (krakenCsv) {
      const archive = readCsv<{ candles: DailyPrice[]; profiles?: unknown }>('-rtm-kraken-daily', krakenCsv,
        tradeCsv ? ['-rtm-trade-csv', resolve(tradeCsv)] : []);
      prices = archive.candles;
      if (tradeCsv) profiles = readRtmProfiles({ pair, profiles: archive.profiles }, pair ?? '', now);
    }
    prices = readRtmCandles(prices, now);
    const { examples, comparison } = prepareRetests(prices, profiles, withProfile);
    const splits = summarizeRetestSplits(examples);
    const windows = splits.reduce((total, split) => total + split.dates, 0);
    const blockers = [];
    if (!pair || !/^[A-Z0-9]{1,32}$/.test(pair)) blockers.push('A Kraken API pair is required. Supply --pair for a matching Kraken daily archive.');
    if (windows < minimumRetestWindows) {
      blockers.push(`Need at least ${minimumRetestWindows} independent retest dates.`);
    } else {
      for (const { name, withTouch, withoutTouch, withReaction, withoutReaction } of splits) {
        if (Math.min(withTouch, withoutTouch) < minimumRetestOutcomeDates) {
          blockers.push(`${name} needs each touch outcome on at least ${minimumRetestOutcomeDates} distinct dates.`);
        }
        if (Math.min(withReaction, withoutReaction) < minimumRetestOutcomeDates) {
          blockers.push(`${name} needs each reaction outcome on at least ${minimumRetestOutcomeDates} distinct dates.`);
        }
      }
    }
    if (withProfile && !profiles.size) blockers.push('Import matching Kraken trades with RTM_TRADE_DIR to produce verified profiles.');
    const report = {
      featureVersion: retestFeatureVersion, candleDays: retestHistory, candleFeatures, zoneFeatures, retestHorizon,
      coin, pair, source: coinCsv || krakenCsv ? 'Kraken pair daily CSV (operator supplied)' : 'Kraken cache', withProfile,
      coinClosedDays: prices.length, profileDays: profiles.size, windows, examples: examples.length, comparison, splits, blockers,
    };
    if (values.output && !blockers.length) {
      writeFileSync(values.output, JSON.stringify({ report, examples }) + '\n', { flag: 'wx' });
    }
    if (values.output && blockers.length) process.exitCode = 1;
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (krakenCsv) {
    const archive = readCsv<{ candles: DailyPrice[] }>('-rtm-kraken-daily', krakenCsv);
    prices = archive.candles;
  }
  if (!caps?.daily?.length) throw new Error('No closed market-cap history. Collect it first or supply --indices.');

  const { completeWindows, windows } = prepareRtmExamples(caps.daily, prices);
  const longestMarketStreak = longestDailyStreak(caps.daily);
  const daysPerWindow = historyDays + rtmRules.daysForward + 1;
  const examples = windows.flatMap(({ cutoff, labelEnd, scenarios }) => scenarios.map((scenario) => ({
    cutoff,
    labelEnd,
    side: scenario.side,
    sequence: scenario.input.sequence,
    zones: scenario.input.zones,
    aligned: scenario.aligned,
    coinTarget: scenario.coinLabels?.targetHit ?? null,
  })));
  const splits = splitConfluenceWindows(examples);
  const dates = [...new Set(examples.map(({ cutoff }) => cutoff))].sort((a, b) => a - b);
  const counts = (rows: typeof examples) => {
    const unique = [...new Set(rows.map(({ cutoff }) => cutoff))].sort((a, b) => a - b);
    const dateCount = (predicate: (row: (typeof rows)[number]) => boolean) =>
      new Set(rows.filter(predicate).map(({ cutoff }) => cutoff)).size;
    return {
      firstCutoff: unique[0] ? new Date(unique[0]).toISOString().slice(0, 10) : null,
      lastCutoff: unique.at(-1) ? new Date(unique.at(-1)!).toISOString().slice(0, 10) : null,
      marketWindows: unique.length,
      examples: rows.length,
      withAlignment: dateCount((row) => row.aligned),
      withNonAlignment: dateCount((row) => !row.aligned),
      withCoinOutcome: dateCount((row) => row.coinTarget !== null),
      withCoinHit: dateCount((row) => row.coinTarget === true),
      withCoinMiss: dateCount((row) => row.coinTarget === false),
    };
  };
  const splitCounts = Object.fromEntries(Object.entries(splits).map(([name, rows]) => [name, counts(rows)]));
  const blockers: string[] = [];
  if (caps.source !== 'TradingView CSV') {
    blockers.push('Supply --indices with exact daily TradingView exports for TOTAL, TOTAL2 and TOTAL3.');
  }
  if (completeWindows === 0) {
    blockers.push(`The longest run is ${longestMarketStreak} consecutive closed days. One training window requires ${daysPerWindow}.`);
  }
  if (!prices.length) {
    blockers.push(`No closed ${coin} candles. Collect Kraken history or supply a Kraken archive with --kraken-csv.`);
  }
  if (coinCsv) {
    blockers.push('A deployable confluence model requires Kraken pair candles, matching runtime data. Supply --kraken-csv or use the scanner cache; --coin-csv is research-only.');
  }
  if (!pair || !/^[A-Z0-9]{1,32}$/.test(pair)) {
    blockers.push('A Kraken pair is required to identify the coin data. Supply --pair or a scanner database with that asset.');
  }
  if (dates.length < confluenceMinimumWindows) {
    blockers.push(`Need at least ${confluenceMinimumWindows} eligible, non-overlapping market dates with all three RTM zones.`);
  }
  for (const [name, split] of Object.entries(splitCounts)) {
    if (split.withAlignment < confluenceMinimumOutcomeDates || split.withNonAlignment < confluenceMinimumOutcomeDates) {
      blockers.push(`${name} needs at least ${confluenceMinimumOutcomeDates} distinct dates for both alignment outcomes.`);
    }
    if (split.withCoinHit < confluenceMinimumOutcomeDates || split.withCoinMiss < confluenceMinimumOutcomeDates) {
      blockers.push(`${name} needs at least ${confluenceMinimumOutcomeDates} distinct dates for both coin-target outcomes.`);
    }
  }
  const report = {
    kind: 'market-confluence',
    featureVersion: confluenceFeatureVersion,
    sequenceDays: confluenceHistoryDays,
    sequenceFeatures: confluenceSequenceFeatures,
    zoneFeatures: confluenceZoneFeatures,
    horizonDays: rtmRules.daysForward,
    arrivalSpreadDays: rtmRules.arrivalSpread,
    marketSource: caps.source,
    marketClosedDays: caps.daily.length,
    longestMarketStreak,
    daysPerWindow,
    coin,
    pair,
    coinSource: prices.length
      ? krakenCsv ? 'Operator-supplied Kraken OHLCVT archive' : coinCsv ? 'Operator-supplied research CSV' : 'Kraken cache'
      : 'Unavailable',
    coinClosedDays: prices.length,
    replayWindows: countTrainingEpisodes(caps.daily),
    completeWindows,
    counts: counts(examples),
    splits: splitCounts,
    blockers,
  };
  if (values.output && !blockers.length) {
    writeFileSync(values.output, JSON.stringify({ report, examples, splits: splitCounts }) + '\n', { flag: 'wx' });
  }
  if (values.output && blockers.length) process.exitCode = 1;
  console.log(JSON.stringify(report, null, 2));
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
