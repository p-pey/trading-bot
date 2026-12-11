import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DAY, indexIds, type CapPoint, type DailyPrice, type MarketCaps } from '../../src/rtm-types.ts';

function capitalizations(
  at: number,
  total: number,
  btc: number,
  eth: number,
  stable?: number,
): CapPoint | undefined {
  if (
    [at, total, btc, eth].some((value) => !Number.isFinite(value) || value <= 0) ||
    btc + eth >= total
  )
    return;
  const total3 = total - btc - eth;
  return {
    at,
    TOTAL: total,
    TOTAL2: total - btc,
    TOTAL3: total3,
    total3WithoutStablecoins:
      stable != null && stable > 0 && stable < total3 ? total3 - stable : undefined,
  };
}

interface CoinBossCaps {
  success: boolean;
  updated_at: number;
  total_mcap: number;
  breakdown: { btc: number; eth: number; stable?: number };
  history: { date: string; total: number; btc: number; eth: number; stable?: number }[];
}

export function parseCoinBossCaps(raw: unknown, now: number): MarketCaps {
  const result = raw as Partial<CoinBossCaps> | null;
  if (!result?.success || !result.breakdown || !Array.isArray(result.history))
    throw Error('Invalid CoinBoss market-cap response');
  const { breakdown } = result;
  const current = capitalizations(
    result.updated_at!,
    result.total_mcap!,
    breakdown.btc,
    breakdown.eth,
    breakdown.stable,
  );
  if (!current || current.at > now + 60_000) throw Error('Invalid market-cap observation');
  const samples = new Map<number, CapPoint>();
  for (const row of result.history) {
    if (!row || typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    const at = Date.parse(row.date) + DAY;
    if (at > now || at > current.at) continue;
    const point = capitalizations(at, row.total, row.btc, row.eth, row.stable);
    if (point) samples.set(at, point);
  }
  const daily = [...samples.values()].sort((a, b) => a.at - b.at);
  if (!daily.length) throw Error('CoinBoss returned no closed daily snapshots');
  return { source: 'CoinBoss proxy', current, daily };
}

export function parseTradingViewDailyCsv(text: string, now: number) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const headers = header
    .split(',')
    .map((field) => field.trim().replace(/^"|"$/g, '').toLowerCase());
  const time = headers.indexOf('time');
  const close = headers.indexOf('close');
  const lowIndex = headers.indexOf('low');
  const highIndex = headers.indexOf('high');
  if (time < 0 || close < 0) throw Error('TradingView CSV requires time and close columns');
  const rows = new Map<number, DailyPrice>();
  for (const line of lines) {
    if (!line.trim()) continue;
    const fields = line.split(',').map((field) => field.trim().replace(/^"|"$/g, ''));
    const timestamp = fields[time] ?? '';
    const raw = /^\d+$/.test(timestamp) ? Number(timestamp) : Date.parse(timestamp);
    const start = /^\d+$/.test(timestamp) && raw < 1e12 ? raw * 1000 : raw;
    const price = Number(fields[close]);
    if (
      !Number.isSafeInteger(start) ||
      start <= 0 ||
      start % DAY ||
      !Number.isFinite(price) ||
      price <= 0
    )
      throw Error('Use 1D USD TradingView CSV exports with UTC daily timestamps');
    const at = start + DAY;
    if (at > now) continue;
    const low = lowIndex >= 0 ? Number(fields[lowIndex]) : undefined;
    const high = highIndex >= 0 ? Number(fields[highIndex]) : undefined;
    if (
      (low !== undefined && (!Number.isFinite(low) || low <= 0 || low > price)) ||
      (high !== undefined && (!Number.isFinite(high) || high < price))
    )
      throw Error('Invalid high or low in TradingView CSV');
    rows.set(at, { at, close: price, low, high });
  }
  return rows;
}

export async function readTradingViewCaps(directory: string, now: number): Promise<MarketCaps> {
  const csv = await Promise.all(
    indexIds.map((id) => readFile(join(directory, id + '.csv'), 'utf8')),
  );
  const [total, total2, total3] = csv.map((text) => parseTradingViewDailyCsv(text, now));
  const daily = [...total]
    .flatMap(([at, totalBar]) => {
      const noBtc = total2.get(at);
      const noBtcEth = total3.get(at);
      if (!noBtc || !noBtcEth || totalBar.close <= noBtc.close || noBtc.close <= noBtcEth.close)
        return [];
      const ranges: CapPoint['ranges'] = {};
      for (const [i, bar] of [totalBar, noBtc, noBtcEth].entries()) {
        if (bar.low !== undefined && bar.high !== undefined)
          ranges[indexIds[i]] = { low: bar.low, high: bar.high };
      }
      return [{ at, TOTAL: totalBar.close, TOTAL2: noBtc.close, TOTAL3: noBtcEth.close, ranges }];
    })
    .sort((a, b) => a.at - b.at);
  const current = daily.at(-1);
  if (!current) throw Error('No common closed days across the three TradingView exports');
  return { source: 'TradingView CSV', current, daily };
}
