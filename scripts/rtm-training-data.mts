import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { prepareRtmExamples, splitRtmExamples } from '../frontend/src/features/rtm/training-data.ts';
import { countTrainingEpisodes, rtmRules } from '../frontend/src/rtm.ts';
import type { DailyPrice, MarketCaps } from '../frontend/src/rtm-types.ts';

try {
  const { values } = parseArgs({ options: {
    db: { type: 'string', default: process.env.SCANNER_DB || 'data/live.sqlite' },
    indices: { type: 'string' },
    coin: { type: 'string', default: 'XRP' },
    'coin-csv': { type: 'string' },
    output: { type: 'string' },
  } });
  const coin = values.coin.toUpperCase();
  const coinCsv = values['coin-csv'];
  let caps: MarketCaps | undefined;
  let prices: DailyPrice[] = [];
  if (!values.indices || !coinCsv) {
    const db = new DatabaseSync(values.db, { readOnly: true });
    try {
      const latest = db.prepare('SELECT value FROM observation WHERE kind = ? AND id = ? ORDER BY at DESC LIMIT 1');
      function observation<T>(kind: string, id: string): T | undefined {
        const row = latest.get(kind, id);
        return typeof row?.value === 'string' ? JSON.parse(row.value) as T : undefined;
      }
      if (!values.indices) caps = observation<MarketCaps>('rtm-caps', 'all');
      if (!coinCsv) prices = observation<DailyPrice[]>('rtm-daily', coin) ?? [];
    } finally {
      db.close();
    }
  }
  function readCsv<T>(flag: string, path: string): T {
    return JSON.parse(execFileSync(process.env.GO_BINARY || 'go', [
      '-C', 'backend', 'run', './cmd/observatory', flag, resolve(path),
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 8 * 1024 * 1024 }));
  }
  if (values.indices) caps = readCsv<MarketCaps>('-rtm-indices', values.indices);
  if (coinCsv) prices = readCsv<DailyPrice[]>('-rtm-coin-csv', coinCsv);
  if (!caps?.daily?.length) throw new Error('No closed market-cap history. Collect it first or supply --indices.');

  const { completeWindows, windows } = prepareRtmExamples(caps.daily, prices);
  const splits = splitRtmExamples(windows);
  const counts = (rows: typeof windows) => ({
    firstCutoff: rows[0] ? new Date(rows[0].cutoff).toISOString().slice(0, 10) : null,
    lastCutoff: rows.length ? new Date(rows[rows.length - 1].cutoff).toISOString().slice(0, 10) : null,
    marketWindows: rows.length,
    withAlignment: rows.filter((row) => row.scenarios.some((scenario) => scenario.aligned)).length,
    withNonAlignment: rows.filter((row) => row.scenarios.some((scenario) => !scenario.aligned)).length,
    withCoinOutcome: rows.filter((row) => row.scenarios.some((scenario) => scenario.coinLabels)).length,
    withCoinHit: rows.filter((row) => row.scenarios.some((scenario) => scenario.coinLabels?.targetHit === true)).length,
    withCoinMiss: rows.filter((row) => row.scenarios.some((scenario) => scenario.coinLabels?.targetHit === false)).length,
  });
  const splitCounts = Object.fromEntries(Object.entries(splits).map(([name, rows]) => [name, counts(rows)]));
  const blockers: string[] = [];
  if (caps.source !== 'TradingView CSV') blockers.push('Exact TradingView index history is required.');
  if (windows.length < rtmRules.minimumTrainingEpisodes) {
    blockers.push(`Need at least ${rtmRules.minimumTrainingEpisodes} labeled, non-overlapping market windows.`);
  }
  for (const [name, split] of Object.entries(splitCounts)) {
    if (!split.withAlignment || !split.withNonAlignment) blockers.push(`${name} needs both market outcomes.`);
    if (!split.withCoinHit || !split.withCoinMiss) blockers.push(`${name} needs coin-target hits and misses.`);
  }
  const report = {
    featureVersion: 1,
    marketSource: caps.source,
    marketClosedDays: caps.daily.length,
    coin,
    coinSource: coinCsv ? 'TradingView CSV' : 'Kraken cache',
    coinClosedDays: prices.length,
    replayWindows: countTrainingEpisodes(caps.daily),
    completeWindows,
    counts: counts(windows),
    splits: splitCounts,
    blockers,
  };
  if (values.output && !blockers.length) {
    writeFileSync(values.output, JSON.stringify({ report, splits }) + '\n', { flag: 'wx' });
  }
  if (values.output && blockers.length) process.exitCode = 1;
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
