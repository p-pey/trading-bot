import {
  basePosition,
  confluenceInterval,
  detectBases,
  marketIndexSeries,
  nextBases,
  rtmRules,
  type RtmSide,
  type Zone,
} from '../../rtm.ts';
import { DAY, indexIds, type CapPoint, type DailyPrice } from '../../rtm-types.ts';
import { intersectsZone } from '../../rtm-wasm.ts';
import { confluenceInput } from './confluence-data.ts';

export const historyDays = 60;
const sides: RtmSide[] = ['demand', 'supply'];

function continuous<T extends { at: number }>(rows: T[], length: number) {
  return rows.length === length && rows.every((row, i) => i === 0 || row.at - rows[i - 1].at === DAY);
}

function returns(closes: number[]) {
  const changes = closes.slice(1).map((close, i) => Math.log(close / closes[i]));
  const volatility = Math.sqrt(changes.reduce((sum, value) => sum + value ** 2, 0) / changes.length);
  return { volatility, changes: changes.map((value) => value / Math.max(volatility, 0.0001)) };
}

function approachingBase(bars: DailyPrice[], cutoff: number, close: number, side: RtmSide) {
  return nextBases(detectBases(bars, cutoff), close, side)
    .find((base) => basePosition(base, close, side) === 'Approaching');
}

function coinLabels(bars: DailyPrice[], close: number, interval: { first: number; last: number }, side: RtmSide, zone?: Zone) {
  const path = bars.filter(({ at }) => at >= interval.first && at <= interval.last);
  if (!continuous(path, (interval.last - interval.first) / DAY + 1)) return null;
  const lows = path.map((bar) => bar.low ?? bar.close);
  const highs = path.map((bar) => bar.high ?? bar.close);
  return {
    extremeReturn: (side === 'demand' ? Math.min(...lows) : Math.max(...highs)) / close - 1,
    targetHit: zone ? path.some((_, i) => intersectsZone(lows[i], highs[i], zone.low, zone.high)) : null,
  };
}

export function prepareRtmExamples(caps: CapPoint[], prices: DailyPrice[]) {
  const byDay = new Map(prices.map((bar) => [bar.at, bar]));
  const { daysForward } = rtmRules;
  const marketBars = indexIds.map((id) => marketIndexSeries(caps, id));
  let nextCutoff = 0;
  let completeWindows = 0;
  const windows = [];

  for (let i = historyDays; i + daysForward < caps.length; i++) {
    const origin = caps[i];
    if (origin.at < nextCutoff) continue;
    const history = caps.slice(i - historyDays, i + 1);
    const future = caps.slice(i, i + daysForward + 1);
    if (!continuous(history, historyDays + 1) || !continuous(future, daysForward + 1)) continue;
    completeWindows++;
    nextCutoff = origin.at + (daysForward + 1) * DAY;

    const market = {
      btc: returns(history.map((point) => point.TOTAL - point.TOTAL2)),
      eth: returns(history.map((point) => point.TOTAL2 - point.TOTAL3)),
      other: returns(history.map((point) => point.TOTAL3)),
    };
    const coinHistory = history.flatMap((point) => byDay.get(point.at) ?? []);
    const coin = continuous(coinHistory, historyDays + 1)
      ? returns(coinHistory.map((bar) => bar.close))
      : null;
    const coinOrigin = coin ? byDay.get(origin.at) : undefined;
    const scenarios = sides.flatMap((side) => {
      const [TOTAL, TOTAL2, TOTAL3] = marketBars.map((bars, j) =>
        approachingBase(bars.slice(Math.max(0, i - 249), i + 1), origin.at, origin[indexIds[j]], side),
      );
      if (!TOTAL || !TOTAL2 || !TOTAL3) return [];
      const zones = { TOTAL, TOTAL2, TOTAL3 };
      const interval = confluenceInterval(future, zones, side);
      const coinBase = coinOrigin && approachingBase(prices, origin.at, coinOrigin.close, side);
      const labels = interval && coinOrigin
        ? coinLabels(future.flatMap((point) => byDay.get(point.at) ?? []), coinOrigin.close, interval, side, coinBase)
        : null;
      const input = confluenceInput(history, prices, side, zones, coinBase);
      if (!input) return [];
      return [{ side, zones, coinBase: coinBase ?? null, aligned: Boolean(interval), coinLabels: labels, input }];
    });
    if (scenarios.length) {
      windows.push({
        cutoff: origin.at,
        labelEnd: origin.at + daysForward * DAY,
        indexCloses: { TOTAL: origin.TOTAL, TOTAL2: origin.TOTAL2, TOTAL3: origin.TOTAL3 },
        coinClose: coinOrigin?.close ?? null,
        market,
        coin,
        scenarios,
      });
    }
  }
  return { completeWindows, windows };
}

export function splitRtmExamples<T>(windows: T[]) {
  const trainEnd = Math.floor(windows.length * 0.6);
  const validationEnd = Math.floor(windows.length * 0.8);
  return {
    train: windows.slice(0, trainEnd),
    validation: windows.slice(trainEnd, validationEnd),
    test: windows.slice(validationEnd),
  };
}
