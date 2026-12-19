import { read } from '../../api/read-model';
import {
  readRtmCandles,
  readRtmHourlyCandles,
  readRtmPriceHistory,
  readRtmProfiles,
} from '../../api/contracts';
import { MIN, type Asset, type Quote } from '../../domain';
import {
  basePosition,
  detectBases,
  manualZone,
  marketIndexSeries,
  nextBases,
  replayConfluence,
  type Base,
  type RtmSide,
  type Zone
} from '../../rtm';
import {
  DAY,
  WEEK,
  indexIds,
  type IndexId,
  type MarketCaps,
} from '../../rtm-types';
import { scenarioBand } from './scenario-band';
import { detectCoinBases, nearestCoinBase, rankCoinBases } from './coin-bases';
import { buildRtmComparison } from './comparison';
import { buildRtmTimeframes } from './timeframes';
import { confluenceInput } from './confluence-data';
import { loadConfluenceModel } from './load-confluence-model';
import { predictConfluence, type ConfluenceTestMetrics } from './confluence-model';
import { loadRetestModel } from './load-retest-model';
import { retestInput } from './retest-data';
import { predictRetest } from './retest-model';

const targetKeys = ['total', 'total2', 'total3'] as const;
const indexNames: Record<IndexId, string> = {
  TOTAL: 'Whole market',
  TOTAL2: 'Market ex-Bitcoin',
  TOTAL3: 'Market ex-Bitcoin and Ethereum',
};

export async function loadRtm(query: Record<string, string | string[] | undefined>) {
  const param = (key: string) => {
    const value = query[key];
    return typeof value === 'string' ? value.trim() : '';
  };
  const side: RtmSide = param('side') === 'supply' ? 'supply' : 'demand';
  const rawTargets = targetKeys.map(param);
  const levels = rawTargets.map((text) => Number(text) * 1e9);
  const manual = rawTargets.some(Boolean);
  const badTargets =
    manual &&
    (levels.some((level) => !Number.isFinite(level) || level <= 0) ||
      levels[0] <= levels[1] ||
      levels[1] <= levels[2]);
  const inputPrice = param('coinBase');
  const requestedCoin = param('coin').toUpperCase();
  const validCoinId = /^[A-Z0-9]{1,32}$/.test(requestedCoin);
  const coinBase = Number(inputPrice);
  const badCoinPrice = Boolean(inputPrice) && (!Number.isFinite(coinBase) || coinBase <= 0);
  const now = Date.now();
  const data = await read('rtm', (db) => {
    const assets = db.latest<Asset[]>('universe', 'all', now)?.value ?? [];
    const chosen =
      assets.find(({ id }) => id === requestedCoin) ??
      assets.find(({ id }) => id === 'XRP') ??
      assets.find(({ id }) => id !== 'BTC') ??
      assets[0];
    const dailyObservation = chosen ? db.latest('rtm-daily', chosen.id, now) : undefined;
    const prices = chosen ? readRtmCandles(dailyObservation?.value, now) : [];
    const weekly = chosen
      ? readRtmCandles(db.latest('rtm-weekly', chosen.id, now)?.value, now)
      : [];
    const history = chosen
      ? readRtmPriceHistory(db.latest('rtm-history', chosen.id, now)?.value, now)
      : undefined;
    const hourlyObservation = chosen ? db.latest('rtm-hourly', chosen.id, now) : undefined;
    const hourly = chosen ? readRtmHourlyCandles(hourlyObservation?.value, now) : [];
    const quote = chosen ? db.latest<Quote>('quote', chosen.id, now) : undefined;
    const hasRecentQuote = quote && now - quote.at < 3 * MIN;
    return {
      assets,
      chosen,
      demo: db.demo,
      profiles: chosen ? readRtmProfiles(db.latest('rtm-volume-profile', chosen.id, now)?.value, chosen.pair, now) : undefined,
      forecast: chosen?.id ? db.priceForecast(chosen.id) : undefined,
      prices,
      pricesAt: dailyObservation?.at,
      weekly,
      history,
      hourly,
      hourlyAt: hourlyObservation?.at,
      price: hasRecentQuote ? (quote.value.bid + quote.value.ask) / 2 : prices.at(-1)?.close,
      priceAt: hasRecentQuote ? quote.at : prices.at(-1)?.at,
      priceSource: hasRecentQuote ? 'Latest quote' : 'Last daily close',
      caps: db.latest<MarketCaps>('rtm-caps', 'all', now)?.value,
    };
  }, null, validCoinId ? requestedCoin : undefined, now);
  const caps = data?.caps;
  const unknownCoin = Boolean(requestedCoin && (!validCoinId || (data && requestedCoin !== data.chosen?.id)));
  const manualCoin = Boolean(inputPrice && !badCoinPrice && !unknownCoin);
  const hasXrp = data?.assets.some(({ id }) => id === 'XRP');
  const prices = data?.prices ?? [];
  const coinPrice = data?.price;
  const coinBases = detectBases(prices, now);
  const demand = coinPrice ? nextBases(coinBases, coinPrice, 'demand')[0] : undefined;
  const supply = coinPrice ? nextBases(coinBases, coinPrice, 'supply')[0] : undefined;
  const weekly = detectBases(data?.weekly ?? [], now, WEEK);
  const weeklyDemand = coinPrice ? nextBases(weekly, coinPrice, 'demand')[0] : undefined;
  const weeklySupply = coinPrice ? nextBases(weekly, coinPrice, 'supply')[0] : undefined;
  const dailyBase = side === 'demand' ? demand : supply;
  const weeklyBase = side === 'demand' ? weeklyDemand : weeklySupply;
  const closed = prices.at(-1);
  const profileHistory = data?.profiles;
  const structured = closed ? detectCoinBases(prices, closed.at) : [];
  const ranked = closed ? rankCoinBases(structured, closed.close, side, profileHistory) : [];
  const nearest = closed ? nearestCoinBase(ranked, closed.close) : undefined;
  const model = closed && now - closed.at < 2 * DAY && !data?.demo && !manualCoin && !badCoinPrice && !unknownCoin
    ? await loadRetestModel() : undefined;
  let confluence: {
    cutoff: number;
    testDates: number;
    hasCoinBase: boolean;
    testMetrics: ConfluenceTestMetrics;
    prediction: NonNullable<ReturnType<typeof predictConfluence>>;
  } | undefined;
  const latestMarketClose = caps?.daily.at(-1);
  const confluenceModel = latestMarketClose && now - latestMarketClose.at < 2 * DAY &&
    caps?.source === 'TradingView CSV' && data?.chosen && !data.demo && !manual && !manualCoin &&
    !badCoinPrice && !unknownCoin
    ? await loadConfluenceModel() : undefined;
  if (latestMarketClose && confluenceModel && data?.chosen && caps?.source === 'TradingView CSV' &&
    confluenceModel.coin === data.chosen.id && confluenceModel.pair === data.chosen.pair &&
    latestMarketClose.at > confluenceModel.testThrough) {
    const marketHistory = caps.daily.filter(({ at }) => at <= latestMarketClose.at).slice(-61);
    const zones = {} as Record<IndexId, Base>;
    let haveMarketZones = true;
    for (const id of indexIds) {
      const bases = detectBases(marketIndexSeries(caps.daily, id), latestMarketClose.at);
      const zone = nextBases(bases, latestMarketClose[id], side)
        .find((base) => basePosition(base, latestMarketClose[id], side) === 'Approaching');
      if (!zone) {
        haveMarketZones = false;
        break;
      }
      zones[id] = zone;
    }
    if (haveMarketZones) {
      const closedCoin = prices.filter(({ at }) => at <= latestMarketClose.at).at(-1);
      const coinBases = closedCoin?.at === latestMarketClose.at
        ? detectBases(prices, latestMarketClose.at)
        : [];
      const coinBase = closedCoin?.at === latestMarketClose.at
        ? nextBases(coinBases, closedCoin.close, side)
          .find((base) => basePosition(base, closedCoin.close, side) === 'Approaching')
        : undefined;
      const input = confluenceInput(marketHistory, prices, side, zones, coinBase);
      const prediction = input && predictConfluence(confluenceModel, input);
      if (prediction) {
        confluence = {
          cutoff: latestMarketClose.at,
          testDates: confluenceModel.testDates,
          hasCoinBase: Boolean(coinBase),
          testMetrics: confluenceModel.testMetrics,
          prediction,
        };
      }
    }
  }
  let neural;
  if (closed && model && model.coin === data?.chosen?.id && model.pair === data.chosen.pair && closed.at > model.testThrough) {
    const modelBases = model.withProfile ? structured.filter((base) => profileHistory?.has(base.confirmed)) : structured;
    const candidates = rankCoinBases(modelBases, closed.close, side, model.withProfile ? profileHistory : undefined).slice(0, 4);
    const scored = candidates.flatMap((base) => {
      const input = retestInput(prices, base, model.withProfile ? profileHistory?.get(base.confirmed) : undefined);
      return input ? [{ base, prediction: predictRetest(model, input) }] : [];
    });
    const selected = model.rankValidated ? scored.toSorted((a, b) => b.prediction.joint - a.prediction.joint)[0] : scored[0];
    if (selected && coinPrice && basePosition(selected.base, coinPrice, side) === 'Approaching') {
      neural = { ...selected, cutoff: closed.at, testDates: model.testDates, ranked: model.rankValidated };
    }
  }
  const rankedBase = neural?.base ?? ranked.find((base) => coinPrice && basePosition(base, coinPrice, side) === 'Approaching');
  const profile = rankedBase && profileHistory?.get(rankedBase.confirmed);
  const coinZone = manualCoin ? manualZone(coinBase) : (rankedBase ?? dailyBase ?? weeklyBase);
  const coinZoneSource = manualCoin ? 'Manual' : neural?.ranked ? 'Daily neural ranking' : rankedBase ? 'Daily ranked' : dailyBase ? 'Daily' : 'Weekly';
  const rows = caps
    ? indexIds.map((id, i) => {
      const price = caps.current[id];
      const bases = detectBases(marketIndexSeries(caps.daily, id), caps.current.at);
      const nearest = nextBases(bases, price, side);
      const zone = manual ? (badTargets ? undefined : manualZone(levels[i])) : nearest[0];
      const strongest = nearest.toSorted((a, b) => b.strength - a.strength)[0];
      return { id, price, zone, nearest: nearest[0], strongest };
    })
    : [];
  const allZones = rows.length === 3 && rows.every(({ zone }) => zone);
  const targetZones = allZones
    ? (Object.fromEntries(rows.map(({ id, zone }) => [id, zone!])) as Record<IndexId, Zone>)
    : null;
  const path =
    targetZones && caps && !badTargets && !badCoinPrice && !unknownCoin
      ? replayConfluence(caps.daily, caps.current, targetZones, side, prices, coinPrice, coinZone)
      : null;
  const bands = rows.map(({ id, price, zone }) => scenarioBand(`${indexNames[id]} (${id})`, price, zone));
  if (data?.chosen && !unknownCoin && !badCoinPrice) {
    bands.push(
      scenarioBand(`${data.chosen.id} selected base`, coinPrice, coinZone),
      scenarioBand(`${data.chosen.id} historical range`, coinPrice, path?.projected),
    );
  }
  const scenarioBands = bands.filter((band) => band !== undefined);
  const fresh =
    caps && now - caps.current.at <= (caps.source === 'TradingView CSV' ? 2 * DAY : 45 * MIN);
  const historicalDaily = data?.history?.daily ?? [];
  const hasHistoricalDaily = historicalDaily.length > 0;
  const extendedPrices = hasHistoricalDaily ? historicalDaily : prices;
  const pair = data?.chosen ? `${data.chosen.id}/USD` : 'USD pair';
  const historicalSource = data?.history
    ? `${data.history.source}${data.history.product ? ` · ${data.history.product}` : ''}`
    : 'Historical exchange history';
  const krakenSource = data?.chosen ? `Kraken OHLC · ${pair}` : 'Awaiting selected-coin market data';
  const extendedSource = data?.demo
    ? 'Synthetic demo history'
    : !data?.chosen
      ? 'Awaiting selected-coin market data'
      : hasHistoricalDaily
        ? historicalSource
        : prices.length ? krakenSource : 'No daily candles collected';
  const weeklySource = data?.demo
    ? 'Synthetic demo history'
    : hasHistoricalDaily
      ? `Derived from ${extendedSource}`
      : data?.weekly.length
        ? krakenSource
        : prices.length ? `Derived from ${krakenSource}` : 'No weekly candles collected';
  const hourlySource = data?.demo
    ? 'Synthetic demo history'
    : data?.hourly.length ? krakenSource : 'No hourly candles collected';
  const timeframes = buildRtmTimeframes({
    hourly: data?.hourly ?? [],
    daily: extendedPrices,
    weeklyFallback: hasHistoricalDaily ? [] : (data?.weekly ?? []),
    dailySource: extendedSource,
    weeklySource,
    hourlySource,
    now,
  });
  const hasKrakenHistory = Boolean(prices.length || data?.weekly.length || data?.hourly.length);
  const comparisonSource = data?.demo
    ? 'synthetic demo history'
    : hasHistoricalDaily
      ? historicalSource
      : prices.length ? `Kraken · ${pair}` : 'unavailable — no daily candles';
  const timeframeNote = data?.demo
    ? 'Demo mode uses synthetic prices for display only. It is not a live Coinbase or Kraken feed and should not be used for market conclusions.'
    : !data?.chosen
      ? 'No selected-coin market snapshot is available from the Go collector. No price history is shown; start the backend before expecting market candles.'
      : !data.history
        ? hasKrakenHistory
          ? 'Long-range Coinbase daily history has not been collected yet. Only the Kraken candles currently returned by the scanner are shown; no missing data is filled. Current quote and RTM zone detection remain Kraken-based.'
          : 'Coinbase long-range history and Kraken candles have not been collected for this coin yet. No price is shown until the collector returns closed candles.'
        : data.history.status === 'unsupported'
          ? hasHistoricalDaily
            ? `Coinbase no longer lists a matching ${data.chosen.id}-USD product. Its previously collected candles are retained but are not refreshing; the current quote and RTM zone detection remain Kraken-based.`
            : hasKrakenHistory
              ? `Coinbase has no matching ${data.chosen.id}-USD product. No Coinbase daily history is available; any collected daily, weekly or hourly candles shown are from Kraken only. No missing candles are filled.`
              : `Coinbase has no matching ${data.chosen.id}-USD product, and no Kraken candles have been collected for this coin. No price history is shown until a source returns closed candles.`
          : data.history.status === 'backfilling'
            ? hasHistoricalDaily
              ? `${data.history.product ?? 'Coinbase USD product'} daily history is still being backfilled in 300-candle pages. The displayed daily history uses Coinbase; coverage grows as the collector runs. Current quote and RTM zone detection remain Kraken-based.`
              : `${data.history.product ?? 'Coinbase USD product'} daily history is still being backfilled in 300-candle pages, but no Coinbase daily candles have been collected yet. ${hasKrakenHistory ? 'Any candles currently shown come only from Kraken.' : 'No Kraken candles have been collected either, so no price is shown yet.'}`
            : data.history.dailyComplete
              ? hasHistoricalDaily
                ? `Daily, weekly, monthly and yearly views use ${data.history.product ?? 'Coinbase USD history'}; the collector has reached its 12-year lookback limit. Hourly history, current quote and RTM zone detection remain Kraken-based. Coinbase may omit intervals with no trades.`
                : `Coinbase history reached its 12-year lookback limit but returned no daily candles. ${hasKrakenHistory ? 'Any displayed candles come only from Kraken.' : 'No Kraken candles are available either.'}`
              : hasHistoricalDaily
                ? `Daily, weekly, monthly and yearly views use ${data.history.product ?? 'Coinbase USD history'} while backfill continues. Hourly history, current quote and RTM zone detection remain Kraken-based. Coinbase may omit intervals with no trades.`
                : hasKrakenHistory
                  ? 'No Coinbase daily candles are available yet. Any daily, weekly or hourly history shown is Kraken-only; no missing candles are filled. Current quote and RTM zone detection remain Kraken-based.'
                  : 'No Coinbase or Kraken candles are available yet. No price history is shown until a collector returns closed candles.';
  const comparison = buildRtmComparison(caps, extendedPrices);
  return { asOf: now, side, rawTargets, manual, badTargets, inputPrice, badCoinPrice, data, caps, unknownCoin, hasXrp, prices, coinPrice, demand, supply, weeklyDemand, weeklySupply, coinZone, coinZoneSource, nearest, rankedBase, profile, neural, confluence, comparison, comparisonSource, timeframes, timeframeNote, rows, targetZones, path, scenarioBands, fresh };
}
