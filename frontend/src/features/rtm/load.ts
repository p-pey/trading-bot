import { read } from '../../api/read-model';
import { MIN, type Asset, type Quote } from '../../domain';
import {
  countTrainingEpisodes,
  detectBases,
  manualZone,
  marketIndexSeries,
  nextBases,
  replayConfluence,
  type RtmSide,
  type Zone
} from '../../rtm';
import {
  DAY,
  WEEK,
  indexIds,
  type DailyPrice,
  type IndexId,
  type MarketCaps,
} from '../../rtm-types';
import { scenarioBand } from './scenario-band';

const targetKeys = ['total', 'total2', 'total3'] as const;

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
    const prices = chosen
      ? (db.latest<DailyPrice[]>('rtm-daily', chosen.id, now)?.value ?? [])
      : [];
    const weekly = chosen
      ? (db.latest<DailyPrice[]>('rtm-weekly', chosen.id, now)?.value ?? [])
      : [];
    const quote = chosen ? db.latest<Quote>('quote', chosen.id, now) : undefined;
    const hasRecentQuote = quote && now - quote.at < 3 * MIN;
    return {
      assets,
      chosen,
      forecast: chosen?.id ? db.priceForecast(chosen.id) : undefined,
      prices,
      weekly,
      price: hasRecentQuote ? (quote.value.bid + quote.value.ask) / 2 : prices.at(-1)?.close,
      quoteAt: hasRecentQuote ? quote.at : prices.at(-1)?.at,
      caps: db.latest<MarketCaps>('rtm-caps', 'all', now)?.value,
    };
  }, null, requestedCoin || undefined, now);
  const caps = data?.caps;
  const unknownCoin = Boolean(requestedCoin && requestedCoin !== data?.chosen?.id);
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
  const coinZone = manualCoin ? manualZone(coinBase) : (dailyBase ?? weeklyBase);
  const coinZoneSource = manualCoin ? 'Manual' : dailyBase ? 'Daily' : 'Weekly';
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
  const bands = rows.map(({ id, price, zone }) => scenarioBand(id, price, zone));
  if (data?.chosen && !unknownCoin && !badCoinPrice) {
    bands.push(
      scenarioBand(`${data.chosen.id} scenario`, coinPrice, coinZone),
      scenarioBand(`${data.chosen.id} historical`, coinPrice, path?.projected),
    );
  }
  const scenarioBands = bands.filter((band) => band !== undefined);
  const fresh =
    caps && now - caps.current.at <= (caps.source === 'TradingView CSV' ? 2 * DAY : 45 * MIN);
  const readiness = caps ? countTrainingEpisodes(caps.daily) : 0;

  return { side, rawTargets, manual, badTargets, inputPrice, badCoinPrice, data, caps, unknownCoin, hasXrp, prices, coinPrice, demand, supply, weeklyDemand, weeklySupply, coinZone, coinZoneSource, rows, targetZones, path, scenarioBands, fresh, readiness };
}
