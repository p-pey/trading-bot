import { currentConfluence, basePosition } from '../../rtm.ts';
import type { IndexId } from '../../rtm-types.ts';
import type { loadRtm } from './load';

export type RtmLoadedData = Awaited<ReturnType<typeof loadRtm>>;
export interface RtmScenarioSelection {
  coin: string;
  side: 'demand' | 'supply';
  total: string;
  total2: string;
  total3: string;
  coinBase: string;
}

const compactUsd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 2,
});
const indexNames: Record<IndexId, string> = {
  TOTAL: 'TOTAL (whole market)',
  TOTAL2: 'TOTAL2 (excluding BTC)',
  TOTAL3: 'TOTAL3 (excluding BTC and ETH)',
};

function coinUsd(value: number | null | undefined) {
  if (value == null) return 'unavailable';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: value < 1 ? 8 : 2,
  }).format(value);
}

function percent(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return 'unavailable';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function zoneEvidence(zone: { low: number; high: number } | undefined) {
  return zone ? { low: zone.low, high: zone.high } : null;
}

export function buildRtmExplanation(result: RtmLoadedData) {
  const { caps, rows, data, path, comparison, confluence, neural, targetZones, side } = result;
  const status = caps && targetZones
    ? currentConfluence(caps.daily, caps.current, targetZones, side)
    : 'Three valid index zones are not available.';
  const indices = rows.map(({ id, price, zone, nearest, strongest }) => ({
    id,
    label: indexNames[id],
    currentUsd: price,
    zone: zoneEvidence(zone),
    position: zone ? basePosition(zone, price, side) : 'Unavailable',
    moveToMidpointPct: zone ? 100 * ((zone.low + zone.high) / 2 / price - 1) : null,
    nearestBase: zoneEvidence(nearest),
    nearestPattern: nearest?.pattern ?? null,
    nearestTouches: nearest?.touches ?? null,
    strongestBase: zoneEvidence(strongest),
  }));
  const coin = {
    symbol: data?.chosen?.id ?? null,
    priceUsd: result.coinPrice ?? null,
    priceAt: data?.priceAt ?? null,
    priceSource: data?.priceSource ?? null,
    dailyDemand: zoneEvidence(result.demand),
    dailySupply: zoneEvidence(result.supply),
    weeklyDemand: zoneEvidence(result.weeklyDemand),
    weeklySupply: zoneEvidence(result.weeklySupply),
    selectedZone: zoneEvidence(result.coinZone),
    selectedZoneSource: result.coinZoneSource ?? null,
    position: result.coinZone && result.coinPrice
      ? basePosition(result.coinZone, result.coinPrice, side)
      : 'Unavailable',
  };
  const historicalReplay = path ? {
    testedWindows: path.tested,
    alignedWindows: path.matched,
    coinTargetTests: path.coinTests,
    coinTargetHits: path.hits,
    projectedHistoricalRangeUsd: path.projected
      ? { low: path.projected.low, median: path.projected.median, high: path.projected.high }
      : null,
    samples: path.projected?.samples ?? 0,
  } : null;
  const model = confluence ? {
    type: 'three-index temporal convolutional network',
    cutoff: confluence.cutoff,
    heldOutTestDates: confluence.testDates,
    alignedZonesWithinSevenDays: confluence.prediction.alignment,
    coinTargetTouchGivenAlignment: confluence.hasCoinBase
      ? confluence.prediction.coinTargetGivenAlignment
      : null,
    jointProbability: confluence.hasCoinBase ? confluence.prediction.joint : null,
    heldOutMetrics: confluence.testMetrics,
  } : null;
  const retestModel = neural ? {
    cutoff: neural.cutoff,
    heldOutTestDates: neural.testDates,
    touchWithinSevenDays: neural.prediction.touch,
    reactionWithinThreeDaysAfterTouch: neural.prediction.reactionGivenTouch,
    jointTouchAndReaction: neural.prediction.joint,
  } : null;
  const relativeReturns = comparison.changes.map(({ days, series }) => ({
    days,
    totalPct: series.TOTAL,
    total2Pct: series.TOTAL2,
    total3Pct: series.TOTAL3,
    coinPct: series.coin,
  }));
  const evidence = {
    asOf: caps?.current.at ?? null,
    lastClosedMarketDate: caps?.daily.at(-1)?.at ?? null,
    marketSource: caps?.source ?? null,
    direction: side,
    currentConfluence: status,
    indices,
    coin,
    historicalReplay,
    relativeReturns,
    validatedConfluenceModel: model,
    validatedCoinRetestModel: retestModel,
    interpretationRules: {
      indexComponents: 'TOTAL, TOTAL2, and TOTAL3 are nested market-cap indices. Their agreement describes one broad-market event, not three independent confirmations.',
      alignedArrival: 'All three selected zones must be touched within seven daily observations, with first-arrival times no more than two days apart.',
      invalidation: side === 'demand'
        ? 'A daily close below a demand zone low invalidates that index zone for the scenario.'
        : 'A daily close above a supply zone high invalidates that index zone for the scenario.',
      comparison: 'The chart indexes each series to its first shared daily close and compares percentage changes. Coin USD price and market capitalization have different units.',
      historicalRange: 'The replay range is a historical analogue summary, not a forward guarantee or a calibrated confidence interval.',
    },
  };

  const points = [
    `RTM direction: ${side}. The index values are ${caps?.source ?? 'unavailable'}; their zones are compared at one snapshot${caps?.daily.at(-1) ? `, using closed history through ${new Date(caps.daily.at(-1)!.at).toISOString().slice(0, 10)}` : ''}.`,
    ...indices.map((index) => {
      const zone = index.zone
        ? `${compactUsd.format(index.zone.low)}–${compactUsd.format(index.zone.high)}`
        : 'no eligible zone';
      const move = index.moveToMidpointPct === null ? '' : `; midpoint move ${percent(index.moveToMidpointPct)}`;
      return `${index.label}: ${compactUsd.format(index.currentUsd)}; zone ${zone}; ${index.position}${move}.`;
    }),
    `Cross-index rule: ${status}. A qualifying historical path must touch all three zones within seven days and within a two-day arrival spread; a close through the far edge invalidates that zone.`,
    `${coin.symbol ?? 'Coin'}: ${coinUsd(coin.priceUsd)} from ${coin.priceSource ?? 'unavailable'}; selected ${side} zone ${coin.selectedZone ? `${coinUsd(coin.selectedZone.low)}–${coinUsd(coin.selectedZone.high)}` : 'unavailable'} (${coin.selectedZoneSource ?? 'no source'}).`,
    historicalReplay
      ? `Historical replay: ${historicalReplay.alignedWindows} aligned of ${historicalReplay.testedWindows} tested windows; coin target touched ${historicalReplay.coinTargetHits} of ${historicalReplay.coinTargetTests} comparable paths${historicalReplay.projectedHistoricalRangeUsd ? `; historical analogue range ${coinUsd(historicalReplay.projectedHistoricalRangeUsd.low)}–${coinUsd(historicalReplay.projectedHistoricalRangeUsd.high)}` : ''}.`
      : 'Historical replay is unavailable for the current scenario.',
    `Shared-chart returns: ${relativeReturns.map((row) => `${row.days}D TOTAL ${percent(row.totalPct)}, TOTAL2 ${percent(row.total2Pct)}, TOTAL3 ${percent(row.total3Pct)}, ${coin.symbol ?? 'coin'} ${percent(row.coinPct)}`).join('; ') || 'unavailable'}.`,
    confluence
      ? `Validated three-index neural model: ${percent(100 * confluence.prediction.alignment)} probability of aligned arrivals within seven days, tested on ${confluence.testDates} held-out dates${confluence.hasCoinBase ? `; conditional coin-base touch ${percent(100 * confluence.prediction.coinTargetGivenAlignment)}, joint probability ${percent(100 * confluence.prediction.joint)}` : '; coin target probability withheld because no eligible coin base exists'}.`
      : 'No promoted three-index model is active; probability estimates are withheld.',
    confluence
      ? `Held-out Brier scores (lower is better): network alignment ${confluence.testMetrics.network.alignment.brier.toFixed(3)} vs base ${confluence.testMetrics.baseRate.alignment.brier.toFixed(3)} and linear ${confluence.testMetrics.linear.alignment.brier.toFixed(3)}; network conditional coin target ${confluence.testMetrics.network.coinTargetGivenAlignment.brier.toFixed(3)} vs base ${confluence.testMetrics.baseRate.coinTargetGivenAlignment.brier.toFixed(3)} and linear ${confluence.testMetrics.linear.coinTargetGivenAlignment.brier.toFixed(3)}; network joint ${confluence.testMetrics.network.joint.brier.toFixed(3)} vs base ${confluence.testMetrics.baseRate.joint.brier.toFixed(3)} and linear ${confluence.testMetrics.linear.joint.brier.toFixed(3)}.`
      : 'No held-out model metrics are available.',
    'These are conditional historical measurements, not a buy/sell recommendation. The coin price and index capitalization are different units; percentage moves are compared rather than raw values.',
  ];
  const selection: RtmScenarioSelection = {
    coin: data?.chosen?.id ?? '',
    side,
    total: result.rawTargets[0],
    total2: result.rawTargets[1],
    total3: result.rawTargets[2],
    coinBase: result.inputPrice,
  };
  return { evidence, points, selection };
}
