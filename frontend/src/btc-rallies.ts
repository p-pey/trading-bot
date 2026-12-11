import { HOUR, type Bar } from './domain.ts';

export const rallyHours = 4;
export const btcRallyThreshold = 1;
const minSamples = 8;

interface ReturnWindow {
  end: number;
  btcReturn: number;
}

export interface BtcRallyBenchmark {
  asOf: number;
  closes: Map<number, number>;
  rallies: ReturnWindow[];
  selloffs: ReturnWindow[];
}

export interface BtcRallyStats {
  asOf: number;
  medianExcess: number;
  medianBtcRally: number;
  wins: number;
  trials: number;
  relativeDay: number;
  relativeWeek: number;
  relativeFourHours: number;
  downsideExcess: number | null;
  downsideTrials: number;
}

function closesByHour(bars: Bar[]) {
  return new Map(bars.map(({ t, c }) => [t + HOUR, c]));
}

function fourHourChange(closes: Map<number, number>, end: number) {
  for (let hour = 0; hour <= rallyHours; hour++) {
    if (!closes.has(end - hour * HOUR)) return undefined;
  }
  return 100 * (closes.get(end)! / closes.get(end - rallyHours * HOUR)! - 1);
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[Math.floor(sorted.length / 2)] + sorted[Math.ceil(sorted.length / 2) - 1]) / 2;
}

export function btcRallyBenchmark(bars: Bar[]): BtcRallyBenchmark | undefined {
  const last = bars.at(-1);
  if (!last) return;
  const asOf = last.t + HOUR;
  const closes = closesByHour(bars);
  const rallies: ReturnWindow[] = [];
  const selloffs: ReturnWindow[] = [];
  const step = rallyHours * HOUR;
  for (let end = Math.floor((asOf - step) / step) * step; end - step > bars[0].t; end -= step) {
    const btcReturn = fourHourChange(closes, end);
    if (btcReturn === undefined) continue;
    if (btcReturn >= btcRallyThreshold) rallies.push({ end, btcReturn });
    if (btcReturn <= -btcRallyThreshold) selloffs.push({ end, btcReturn });
  }
  return { asOf, closes, rallies, selloffs };
}

function excessReturns(closes: Map<number, number>, windows: ReturnWindow[]) {
  return windows.flatMap(({ end, btcReturn }) => {
    const change = fourHourChange(closes, end);
    return change === undefined ? [] : [{ excess: change - btcReturn, btcReturn }];
  });
}

export function compareBtcRallies(bars: Bar[], benchmark: BtcRallyBenchmark): BtcRallyStats | null {
  const { asOf, closes: btc, rallies, selloffs } = benchmark;
  const coin = closesByHour(bars);
  const current = coin.get(asOf);
  const bitcoin = btc.get(asOf);
  const day = asOf - 24 * HOUR;
  const week = asOf - 7 * 24 * HOUR;
  const coinDay = coin.get(day);
  const coinWeek = coin.get(week);
  const btcDay = btc.get(day);
  const btcWeek = btc.get(week);
  const coinMove = fourHourChange(coin, asOf);
  const btcMove = fourHourChange(btc, asOf);
  if (!current || !bitcoin || !coinDay || !coinWeek || !btcDay || !btcWeek) return null;
  if (coinMove === undefined || btcMove === undefined) return null;

  const gains = excessReturns(coin, rallies);
  if (gains.length < minSamples || gains.length < 0.8 * rallies.length) return null;
  const losses = excessReturns(coin, selloffs);
  return {
    asOf,
    medianExcess: median(gains.map(({ excess }) => excess)),
    medianBtcRally: median(gains.map(({ btcReturn }) => btcReturn)),
    wins: gains.filter(({ excess }) => excess > 0).length,
    trials: gains.length,
    relativeDay: 100 * (current / coinDay / (bitcoin / btcDay) - 1),
    relativeWeek: 100 * (current / coinWeek / (bitcoin / btcWeek) - 1),
    relativeFourHours: 100 * ((1 + coinMove / 100) / (1 + btcMove / 100) - 1),
    downsideExcess:
      losses.length >= minSamples && losses.length >= 0.8 * selloffs.length
        ? median(losses.map(({ excess }) => excess))
        : null,
    downsideTrials: losses.length,
  };
}

export function qualifiesForRallyScreen(r: BtcRallyStats) {
  return r.medianExcess > 0 && r.wins > r.trials / 2 && r.relativeDay > 0 && r.relativeWeek > 0;
}
