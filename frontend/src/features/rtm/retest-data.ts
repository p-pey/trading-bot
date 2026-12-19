import { DAY, type DailyPrice, type RtmVolumeProfile } from '../../rtm-types.ts';
import {
  coinRtmRules, consecutive, detectCoinBases, distanceInRanges, firstRetest, hasRange, median,
  nearestCoinBase, profileDistance, rankCoinBases, trueRange, type CoinBase, type RetestOutcome,
} from './coin-bases.ts';

export const retestFeatureVersion = 1;
export const retestHistory = 32;
export const candleFeatures = 6;
export const zoneFeatures = 11;
export const retestHorizon = coinRtmRules.touchDays + coinRtmRules.reactionDays;
export const minimumRetestWindows = 250;
export const minimumRetestOutcomeDates = 8;
const sides = ['demand', 'supply'] as const;

const clip = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export interface RetestInput {
  candles: number[][];
  zone: number[];
}

interface RetestExample extends RetestInput {
  cutoff: number;
  labelEnd: number;
  touch: number;
  reaction: number | null;
  selected: boolean;
}

export function summarizeRetestSplits(examples: RetestExample[]) {
  const distinctDates = (rows: RetestExample[]) => [...new Set(rows.map(({ cutoff }) => cutoff))];
  const dates = distinctDates(examples).sort((a, b) => a - b);
  const edges = [0, Math.floor(dates.length * 0.55), Math.floor(dates.length * 0.70), Math.floor(dates.length * 0.85), dates.length];
  const names = ['train', 'validation', 'calibration', 'test'] as const;

  return names.map((name, i) => {
    const splitDates = dates.slice(edges[i], edges[i + 1]);
    const firstCutoff = splitDates[0] ?? null;
    const lastCutoff = splitDates.at(-1) ?? null;
    const rows = firstCutoff === null || lastCutoff === null
      ? [] : examples.filter(({ cutoff }) => cutoff >= firstCutoff && cutoff <= lastCutoff);
    return {
      name, firstCutoff, lastCutoff, dates: splitDates.length,
      withTouch: distinctDates(rows.filter(({ touch }) => touch === 1)).length,
      withoutTouch: distinctDates(rows.filter(({ touch }) => touch === 0)).length,
      withReaction: distinctDates(rows.filter(({ reaction }) => reaction === 1)).length,
      withoutReaction: distinctDates(rows.filter(({ reaction }) => reaction === 0)).length,
      withAmbiguousReaction: distinctDates(rows.filter(({ touch, reaction }) => touch === 1 && reaction === null)).length,
    };
  });
}

export function retestInput(
  history: DailyPrice[],
  base: CoinBase,
  profile?: RtmVolumeProfile,
): RetestInput | undefined {
  const candles = history.slice(-retestHistory - 1);
  const current = candles.at(-1);
  if (!current || candles.length !== retestHistory + 1 || !consecutive(candles) ||
    !candles.every(hasRange) || base.confirmed > current.at) return;
  const recent = candles.slice(1);
  const scale = Math.max(0.001, median(recent.map((bar, i) => trueRange(bar, candles[i].close) / candles[i].close)));
  const volumeScale = median(recent.flatMap((bar) => bar.volume ?? []));
  const direction = base.side === 'demand' ? 1 : -1;
  const matchedProfile = profile?.endAt === base.confirmed ? profile : undefined;
  return {
    candles: recent.map((bar, i) => {
      const previous = candles[i].close;
      const relativeVolume = volumeScale > 0 && bar.volume !== undefined
        ? Math.log(Math.max(0.01, bar.volume / volumeScale)) : undefined;
      return [
        clip(direction * Math.log(bar.close / previous) / scale, -8, 8),
        clip(trueRange(bar, previous) / previous / scale, 0, 8),
        bar.open === undefined ? 0 : clip(direction * Math.log(bar.close / bar.open) / scale, -8, 8),
        Number(bar.open !== undefined),
        clip(relativeVolume ?? 0, -5, 5),
        Number(relativeVolume !== undefined),
      ];
    }),
    zone: [
      direction,
      clip(distanceInRanges(base, current.close), 0, 12),
      clip((base.high - base.low) / base.range, 0, 3),
      clip(base.strength, 0, 6),
      (current.at - base.confirmed) / (DAY * coinRtmRules.lookback),
      Number(base.brokeSwing),
      clip(Math.log(Math.max(0.01, base.relativeVolume ?? 1)), -5, 5),
      Number(base.relativeVolume !== undefined),
      matchedProfile ? clip(profileDistance(base, matchedProfile), 0, 8) : 0,
      matchedProfile ? clip(direction * (matchedProfile.pointOfControl - (base.low + base.high) / 2) / base.range, -12, 12) : 0,
      Number(matchedProfile !== undefined),
    ],
  };
}

interface RetestSummary {
  observations: number;
  touched: number;
  reaction: number;
  ambiguous: number;
}

function summary(): RetestSummary {
  return { observations: 0, touched: 0, reaction: 0, ambiguous: 0 };
}

function count(result: RetestSummary, outcome: RetestOutcome) {
  result.observations++;
  if (outcome !== 'untouched') result.touched++;
  if (outcome === 'reaction') result.reaction++;
  if (outcome === 'ambiguous') result.ambiguous++;
}

export function prepareRetests(prices: DailyPrice[], profiles: ReadonlyMap<number, RtmVolumeProfile>, withProfile: boolean) {
  const comparison = { nearest: summary(), ranked: summary(), withProfile: summary(), profileBaseline: summary(), windows: 0 };
  const examples: RetestExample[] = [];
  for (let i = retestHistory; i + retestHorizon < prices.length; i++) {
    const at = prices[i].at;
    // Both sides share a date. Calendar alignment keeps future windows disjoint.
    if (at % (retestHorizon * DAY)) continue;
    const history = prices.slice(Math.max(0, i - coinRtmRules.lookback + 1), i + 1);
    const future = prices.slice(i + 1, i + 1 + retestHorizon);
    if (!consecutive([prices[i], ...future]) || !future.every(hasRange)) continue;
    const bases = detectCoinBases(history, at);
    let hasEvaluation = false;
    for (const side of sides) {
      const price = prices[i].close;
      const ranked = rankCoinBases(bases, price, side);
      if (!ranked.length) continue;
      const best = ranked[0];
      const nearest = nearestCoinBase(ranked, price);
      const withEvidence = ranked.filter((base) => profiles.has(base.confirmed));
      const profileRanked = rankCoinBases(withEvidence, price, side, profiles);
      const bestWithProfile = profileRanked[0];
      const candidates = withProfile ? profileRanked.slice(0, 4) : ranked.slice(0, 4);
      const evaluation = new Set([...candidates, nearest, best, withEvidence[0], bestWithProfile]);
      for (const base of evaluation) {
        if (!base) continue;
        const outcome = firstRetest(base, future);
        if (outcome === undefined) continue;
        if (base === nearest) count(comparison.nearest, outcome);
        if (base === best) count(comparison.ranked, outcome);
        if (base === bestWithProfile) count(comparison.withProfile, outcome);
        if (base === withEvidence[0]) count(comparison.profileBaseline, outcome);
        hasEvaluation = true;
        if (!candidates.includes(base)) continue;
        const input = retestInput(history, base, withProfile ? profiles.get(base.confirmed) : undefined);
        if (input) examples.push({
          ...input, cutoff: at, labelEnd: future.at(-1)!.at,
          selected: base === candidates[0],
          touch: Number(outcome !== 'untouched'),
          reaction: outcome === 'untouched' || outcome === 'ambiguous' ? null : Number(outcome === 'reaction'),
        });
      }
    }
    if (hasEvaluation) comparison.windows++;
  }
  return { examples, comparison };
}
