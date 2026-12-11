import { SaxesParser } from 'saxes';
import { setTimeout as delay } from 'node:timers/promises';
import type { ProjectProfile, ProjectSource } from '../../src/coin-details.ts';
import { parseCoinBossCaps, readTradingViewCaps } from './rtm-data.ts';
import { DAY } from '../../src/rtm-types.ts';
import { type Asset, type Story, type Position } from '../../src/domain.ts';
import type { Market } from '../../src/ports.ts';

import { feeds, excluded } from '../../src/config.ts';
const canonical = (id: string) => (id === 'XBT' ? 'BTC' : id === 'XDG' ? 'DOGE' : id);
const positive = (n: number) => Number.isFinite(n) && n > 0;
const paprikaApi = 'https://api.coinpaprika.com/v1/';
const geckoApi = 'https://api.coingecko.com/api/v3/';
type Obj = Record<string, unknown>;
function object(v: unknown): Obj {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('Unexpected provider payload');
  return v as Obj;
}
function list(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw Error('Expected list');
  return v;
}
function indexed(v: unknown, i: number) {
  return Number(list(v)[i]);
}
const nextRequest = new Map<string, number>();
const hostSpacing: Record<string, number> = {
  'api.kraken.com': 1000,
  'api.coinpaprika.com': 250,
  'api.coingecko.com': 12500,
};
async function request(url: string, headers: Record<string, string> = {}) {
  const host = new URL(url).hostname;
  const spacing = hostSpacing[host] ?? 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const slot = Math.max(Date.now(), nextRequest.get(host) ?? 0);
    if (slot - Date.now() > Math.max(10000, spacing))
      throw Error('Provider cooling down until ' + new Date(slot).toISOString());
    nextRequest.set(host, slot + spacing);
    if (slot > Date.now()) await delay(slot - Date.now());
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
    if (response.ok || response.status === 304) return response;
    const hint = response.headers.get('retry-after');
    await response.body?.cancel();
    if (![429, 502, 503, 504].includes(response.status)) throw Error('HTTP ' + response.status);
    const hinted =
      hint === null
        ? 1000
        : /^\d+$/.test(hint)
          ? 1000 * Number(hint)
          : Date.parse(hint) - Date.now();
    const backoff = Math.max(1000, Number.isFinite(hinted) ? hinted : 1000) + Math.random() * 300;
    nextRequest.set(host, Math.max(nextRequest.get(host) ?? 0, Date.now() + backoff));
    if (attempt === 1) throw Error('HTTP ' + response.status);
  }
  throw Error('Request attempts exhausted');
}
async function spot(path: string) {
  const payload = object(await (await request('https://api.kraken.com/0/public/' + path)).json());
  if (list(payload.error).length) throw Error(String(payload.error));
  return object(payload.result);
}
export function parseSpotBars(raw: Obj, pair: string, limit: number) {
  const results = Object.entries(raw).filter(([key]) => key !== 'last');
  const rows = raw[pair] ?? (results.length === 1 ? results[0][1] : undefined);
  return list(rows)
    .slice(0, -1)
    .slice(-limit)
    .map((row) => {
      const [t, , h, l, c, , v] = list(row).map(Number);
      if (
        !Number.isSafeInteger(t) ||
        t <= 0 ||
        t % 3600 !== 0 ||
        ![h, l, c].every(positive) ||
        !Number.isFinite(v) ||
        v < 0 ||
        c > h ||
        c < l
      )
        throw Error('Invalid OHLC');
      return { t: t * 1000, h, l, c, v };
    });
}

export function parseProjectIds(raw: unknown) {
  const ids = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const row of list(raw)) {
    const market = object(row);
    if (market.category !== 'Spot' || market.quote_currency_id !== 'usd-us-dollars') continue;
    const symbol = /^([A-Z0-9]+)\/USD$/.exec(String(market.pair))?.[1];
    const id = market.base_currency_id;
    if (!symbol || typeof id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(id)) continue;
    const key = canonical(symbol);
    if (ids.has(key) && ids.get(key) !== id) ambiguous.add(key);
    ids.set(key, id);
  }
  for (const key of ambiguous) ids.delete(key);
  if (!ids.size) throw Error('No matching Kraken USD markets');
  return ids;
}

export function parseGeckoProjectIds(raw: unknown) {
  const tickers = list(object(raw).tickers);
  const ids = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const row of tickers) {
    const ticker = object(row);
    if (ticker.target !== 'USD' || object(ticker.market).identifier !== 'kraken') continue;
    const { base, coin_id: id } = ticker;
    if (
      typeof base !== 'string' ||
      !/^[A-Z0-9]+$/.test(base) ||
      typeof id !== 'string' ||
      !/^[a-z0-9][a-z0-9-]*$/.test(id)
    )
      continue;
    const symbol = canonical(base);
    if (ids.has(symbol) && ids.get(symbol) !== id) ambiguous.add(symbol);
    ids.set(symbol, id);
  }
  for (const symbol of ambiguous) ids.delete(symbol);
  return { ids, hasMore: tickers.length === 100 };
}

function projectLink(value: unknown, hosts?: string[]) {
  const candidates = Array.isArray(value) ? value : [value];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const url = URL.parse(candidate);
    if (
      url?.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (!hosts || hosts.includes(url.hostname))
    )
      return url.href;
  }
}

export function parseProject(raw: unknown, id: string, symbol: string): ProjectProfile {
  const coin = object(raw);
  if (
    coin.id !== id ||
    canonical(String(coin.symbol)) !== symbol ||
    typeof coin.name !== 'string' ||
    !coin.name.trim() ||
    (coin.type !== 'coin' && coin.type !== 'token')
  )
    throw Error('CoinPaprika project does not match the Kraken market');
  const links = coin.links ? object(coin.links) : {};
  const whitepaper = coin.whitepaper ? object(coin.whitepaper) : {};
  return {
    name: coin.name.trim(),
    logo: projectLink(coin.logo, ['static.coinpaprika.com']) ?? null,
    description:
      typeof coin.description === 'string' ? coin.description.trim() || undefined : undefined,
    type: coin.type,
    website: projectLink(links.website),
    sourceCode: projectLink(links.source_code),
    whitepaper: projectLink(whitepaper.link),
    reddit: projectLink(links.reddit, ['www.reddit.com', 'reddit.com']),
    source: {
      name: 'CoinPaprika',
      url: 'https://coinpaprika.com/coin/' + encodeURIComponent(id) + '/',
    },
  };
}

export function parseGeckoProject(raw: unknown, id: string, symbol: string): ProjectProfile {
  const coin = object(raw);
  if (
    coin.id !== id ||
    canonical(String(coin.symbol).toUpperCase()) !== symbol ||
    typeof coin.name !== 'string' ||
    !coin.name.trim()
  )
    throw Error('CoinGecko project does not match the Kraken market');
  const description = coin.description ? object(coin.description).en : undefined;
  const links = coin.links ? object(coin.links) : {};
  const repos = links.repos_url ? object(links.repos_url) : {};
  const image = coin.image ? object(coin.image) : {};
  return {
    name: coin.name.trim(),
    logo:
      projectLink(
        [image.small, image.thumb],
        ['coin-images.coingecko.com', 'assets.coingecko.com'],
      ) ?? null,
    description:
      typeof description === 'string'
        ? description.replace(/<[^>]*>/g, '').trim() || undefined
        : undefined,
    type:
      coin.asset_platform_id === null
        ? 'coin'
        : typeof coin.asset_platform_id === 'string'
          ? 'token'
          : undefined,
    website: projectLink(links.homepage),
    sourceCode: projectLink(repos.github),
    whitepaper: projectLink(links.whitepaper),
    forum: projectLink(links.official_forum_url),
    reddit: projectLink(links.subreddit_url, ['www.reddit.com', 'reddit.com']),
    source: {
      name: 'CoinGecko',
      url: 'https://www.coingecko.com/en/coins/' + encodeURIComponent(id),
    },
  };
}

export function parseFeed(xml: string, source: string): Story[] {
  const parser = new SaxesParser(),
    stories: Story[] = [];
  let field = '',
    item: Record<string, string> | undefined;
  parser.on('doctype', () => {
    throw Error('Unsupported feed declaration');
  });
  parser.on('opentag', (tag) => {
    if (tag.name === 'item') item = {};
    field = tag.name;
  });
  const append = (s: string) => {
    if (item && ['title', 'link', 'pubDate'].includes(field)) item[field] = (item[field] || '') + s;
  };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', (tag) => {
    field = '';
    if (tag.name === 'item' && item) {
      const published = Date.parse(item.pubDate);
      if (item.title && /^https?:\/\//i.test(item.link) && Number.isFinite(published)) {
        const u = new URL(item.link);
        u.hash = '';
        for (const k of [...u.searchParams.keys()])
          if (k.startsWith('utm_')) u.searchParams.delete(k);
        stories.push({ title: item.title.trim(), url: u.href, source, published });
      }
      item = undefined;
    }
  });
  parser.write(xml).close();
  if (!stories.length) throw Error('No valid RSS items');
  return stories;
}
export class PublicMarket implements Market {
  private cached = new Map<string, { etag: string; modified: string; stories: Story[] }>();
  async universe() {
    const pairs = await spot('AssetPairs');
    await delay(1000);
    const tickers = await spot('Ticker');
    const assets: Asset[] = [];
    for (const [pair, v] of Object.entries(pairs)) {
      const p = object(v),
        [symbol, quote] = String(p.wsname).split('/'),
        id = canonical(symbol);
      if (
        quote !== 'USD' ||
        p.status !== 'online' ||
        !/^([A-Z0-9]+)$/.test(id) ||
        excluded.has(id) ||
        p.assetclass_base === 'tokenized_asset' ||
        !tickers[pair]
      )
        continue;
      const t = object(tickers[pair]),
        turnover = indexed(t.v, 1) * indexed(t.p, 1);
      if (positive(turnover)) assets.push({ id, pair, turnover });
    }
    const seen = new Set<string>();
    return assets
      .sort((a, b) => b.turnover - a.turnover)
      .filter((a) => !seen.has(a.id) && !!seen.add(a.id))
      .slice(0, 100);
  }
  async quotes() {
    const raw = await spot('Ticker');
    return Object.fromEntries(
      Object.entries(raw).flatMap(([k, v]) => {
        const t = object(v),
          bid = indexed(t.b, 0),
          ask = indexed(t.a, 0);
        return positive(bid) && positive(ask) && ask >= bid ? [[k, { bid, ask }]] : [];
      }),
    );
  }
  async bars(a: Asset, limit = 100) {
    const raw = await spot('OHLC?interval=60&pair=' + encodeURIComponent(a.pair));
    return parseSpotBars(raw, a.pair, limit);
  }
  async dailyPrices(a: Asset) {
    return this.closedPrices(a, 1440);
  }
  async weeklyPrices(a: Asset) {
    return this.closedPrices(a, 10080);
  }
  private async closedPrices(a: Asset, interval: 1440 | 10080) {
    const raw = await spot(`OHLC?interval=${interval}&pair=` + encodeURIComponent(a.pair));
    const bars = parseSpotBars(raw, a.pair, 720);
    const duration = interval * 60_000;
    if (!bars.length || bars.some(({ t }) => t % DAY !== 0 || t + duration > Date.now()))
      throw Error('Invalid Kraken candle timestamps');
    return bars.map(({ t, c, l, h }) => ({ at: t + duration, close: c, low: l, high: h }));
  }
  async marketCaps() {
    const directory = process.env.RTM_INDEX_DIR;
    if (directory) return readTradingViewCaps(directory, Date.now());
    const response = await request('https://www.coinboss.com/api/indicators/marketcap');
    return parseCoinBossCaps(await response.json(), Date.now());
  }
  async *projectIds(source: ProjectSource) {
    if (source === 'CoinPaprika') {
      const response = await request(paprikaApi + 'exchanges/kraken/markets');
      yield parseProjectIds(await response.json());
      return;
    }
    for (let page = 1; page <= 12; page++) {
      const response = await request(geckoApi + 'exchanges/kraken/tickers?page=' + page);
      const { ids, hasMore } = parseGeckoProjectIds(await response.json());
      yield ids;
      if (!hasMore) return;
    }
  }
  async project(source: ProjectSource, id: string, symbol: string) {
    const path = 'coins/' + encodeURIComponent(id);
    if (source === 'CoinPaprika') {
      const response = await request(paprikaApi + path);
      return parseProject(await response.json(), id, symbol);
    }
    const response = await request(
      geckoApi +
        path +
        '?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false',
    );
    return parseGeckoProject(await response.json(), id, symbol);
  }
  async positions() {
    const raw = object(
      await (await request('https://futures.kraken.com/derivatives/api/v3/tickers')).json(),
    );
    const result: Record<string, Position> = {};
    for (const row of list(raw.tickers)) {
      const p = object(row),
        symbol = String(p.symbol),
        m = /^PF_([A-Z0-9]+)USD$/.exec(symbol.toUpperCase());
      if (!m || p.suspended || p.openInterest == null) continue;
      const oi = Number(p.openInterest),
        rate = Number(p.fundingRate);
      if (Number.isFinite(oi) && oi >= 0)
        result[canonical(m[1])] = {
          contract: symbol,
          oi,
          funding: p.fundingRate != null && Number.isFinite(rate) ? rate : null,
        };
    }
    return result;
  }
  async headlines(source: string) {
    const old = this.cached.get(source),
      headers: Record<string, string> = {};
    if (old?.etag) headers['If-None-Match'] = old.etag;
    if (old?.modified) headers['If-Modified-Since'] = old.modified;
    const r = await request(feeds[source], headers);
    if (r.status === 304 && old) return old.stories;
    const xml = await r.text();
    if (xml.length > 4000000) throw Error('Oversize feed');
    const stories = parseFeed(xml, source);
    this.cached.set(source, {
      etag: r.headers.get('etag') || '',
      modified: r.headers.get('last-modified') || '',
      stories,
    });
    return stories;
  }
  async mood() {
    const raw = object(await (await request('https://api.alternative.me/fng/?limit=1')).json()),
      v = object(list(raw.data)[0]);
    if (!Number.isFinite(Number(v.value))) throw Error('Invalid index');
    return String(v.value) + ' / 100 · ' + String(v.value_classification);
  }
}
