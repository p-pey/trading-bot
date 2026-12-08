import { SaxesParser } from 'saxes';
import { setTimeout as delay } from 'node:timers/promises';
import { type Asset, type Story, type Position } from './domain.ts';
import type { Market } from './ports.ts';

import { feeds, excluded } from './config.ts';
const canonical = (id: string) => (id === 'XBT' ? 'BTC' : id === 'XDG' ? 'DOGE' : id);
const positive = (n: number) => Number.isFinite(n) && n > 0;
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
async function request(url: string, headers: Record<string, string> = {}) {
  const host = new URL(url).hostname;
  for (let attempt = 0; attempt < 2; attempt++) {
    const slot = Math.max(Date.now(), nextRequest.get(host) ?? 0);
    if (slot - Date.now() > 10000)
      throw Error('Provider cooling down until ' + new Date(slot).toISOString());
    nextRequest.set(host, slot + (host === 'api.kraken.com' ? 1000 : 0));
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
  async bars(a: Asset) {
    const raw = await spot('OHLC?interval=60&pair=' + encodeURIComponent(a.pair));
    return list(raw[a.pair] ?? Object.entries(raw).find(([k]) => k !== 'last')?.[1])
      .slice(0, -1)
      .slice(-100)
      .map((row) => {
        const [t, , h, l, c, , v] = list(row).map(Number);
        if (![t, h, l, c].every(positive) || !Number.isFinite(v) || v < 0 || c > h || c < l)
          throw Error('Invalid OHLC');
        return { t: t * 1000, h, l, c, v };
      });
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
