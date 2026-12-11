export const HOUR = 3600000;
export const MIN = 60000;
export const DECISION_DELAY = 5 * MIN;
export const DECISION_WINDOW = 3 * MIN;
export const VERSION = '1.0';

export function decisionWasMissed(cutoff: number, issued: number) {
  return issued - cutoff >= DECISION_WINDOW;
}

export interface Asset {
  id: string;
  pair: string;
  turnover: number;
}
export interface Quote {
  bid: number;
  ask: number;
}

export function spreadPercent(quote?: Quote) {
  return quote && quote.bid > 0 && quote.ask >= quote.bid
    ? (200 * (quote.ask - quote.bid)) / (quote.ask + quote.bid)
    : null;
}

export interface Bar {
  t: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export function averageTrueRange(bars: Bar[]) {
  const recent = bars.slice(-15);
  if (recent.length < 15 || recent.some((bar, i) => i > 0 && bar.t !== recent[i - 1].t + HOUR))
    return null;
  return (
    recent.slice(1).reduce((total, bar, i) => {
      const previousClose = recent[i].c;
      const range = Math.max(
        bar.h - bar.l,
        Math.abs(bar.h - previousClose),
        Math.abs(bar.l - previousClose),
      );
      return total + range;
    }, 0) / 14
  );
}

export interface Position {
  contract: string;
  oi: number;
  funding: number | null;
}
export interface Story {
  title: string;
  url: string;
  source: string;
  published: number;
}
export interface Timed<T> {
  at: number;
  value: T;
}
export interface Evidence {
  id: string;
  hour: number;
  cutoff: number;
  bars: Bar[];
  quote?: Timed<Quote>;
  position?: Timed<Position>;
  previous?: Timed<Position>;
  newsReady: boolean;
  stories: Story[];
}
const aliases: Record<string, string[]> = {
  BTC: ['bitcoin'],
  ETH: ['ethereum', 'ether'],
  SOL: ['solana'],
  XRP: ['ripple'],
  DOGE: ['dogecoin'],
  ADA: ['cardano'],
  DOT: ['polkadot'],
  LINK: ['chainlink'],
  AVAX: ['avalanche'],
  LTC: ['litecoin'],
  XMR: ['monero'],
  BCH: ['bitcoin cash'],
};
export function matches(title: string, id: string, projectName?: string) {
  const words =
    title
      .toLowerCase()
      .replace(/bitcoin cash/g, id === 'BCH' ? 'bitcoin cash' : ' ')
      .match(/[a-z0-9]+/g) || [];
  const phrase = ' ' + words.join(' ') + ' ';
  const alias = (aliases[id] || []).some((a) => phrase.includes(' ' + a + ' '));
  const projectWords = projectName?.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const projectMatch =
    !aliases[id] &&
    projectName &&
    projectName.toUpperCase() !== id &&
    (projectWords.length > 1 ||
      ((projectWords[0]?.length ?? 0) >= 5 && title.includes(projectName))) &&
    phrase.includes(' ' + projectWords.join(' ') + ' ');
  return (
    alias ||
    Boolean(projectMatch) ||
    title.split(/[^A-Za-z0-9$]+/).includes('$' + id) ||
    (!['ONE', 'LINK', 'DOT', 'NEAR', 'OP', 'ON', 'GAS', 'MOVE', 'A', 'T', 'ME', 'W', 'AI'].includes(
      id,
    ) &&
      title.split(/[^A-Za-z0-9]+/).includes(id))
  );
}
export function matchingStories(
  stories: Story[],
  id: string,
  start: number,
  end: number,
  projectName?: string,
) {
  const titles = new Set<string>();
  const urls = new Set<string>();
  return stories.filter((s) => {
    if (s.published <= start || s.published > end || !matches(s.title, id, projectName))
      return false;
    const key = s.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (titles.has(key) || urls.has(s.url)) return false;
    titles.add(key);
    urls.add(s.url);
    return true;
  });
}
function ema(b: Bar[], period: number) {
  return b.slice(1).reduce((x, y) => x + (2 / (period + 1)) * (y.c - x), b[0].c);
}
const clip = (x: number) => Math.max(-1, Math.min(1, x));
function headlineEvidence(e: Evidence) {
  let event = 0,
    tone = 0,
    weights = 0;
  const headlines = matchingStories(e.stories, e.id, e.cutoff - 24 * HOUR, e.cutoff).map((s) => {
    const w = 2 ** (-(e.cutoff - s.published) / (6 * HOUR));
    const uncertain = /\b(rumou?r\w*|might|could|unconfirmed|denies|not|no|may)\b|\?/i.test(
      s.title,
    );
    const negative = /\b(delists?|delisting|exploit|hacked|hack)\b/i.test(s.title);
    const positive = /\b(lists|listed|listing)\b/i.test(s.title);
    const polarity = uncertain ? 0 : Number(positive) - Number(negative);
    const sentiment =
      uncertain || polarity
        ? 0
        : Number(/\b(rall\w*|surges?|gains?|bullish)\b/i.test(s.title)) -
          Number(/\b(falls?|drops?|bearish|slumps?)\b/i.test(s.title));
    event += polarity * w;
    if (!polarity && !uncertain) {
      tone += sentiment * w;
      weights += w;
    }
    return { ...s, polarity, sentiment };
  });
  return { event, tone, weights, headlines };
}
export function score(e: Evidence) {
  const bars = e.bars.slice(-100),
    last = bars.at(-1);
  const ready =
    bars.length === 100 &&
    last?.t === e.hour - HOUR &&
    bars.every((b, i) => !i || b.t === bars[i - 1].t + HOUR);
  const trend = ready
    ? (Math.sign(ema(bars, 20) - ema(bars, 50)) + Math.sign(last!.c - bars.at(-7)!.c)) / 2
    : null;
  const recent = bars.slice(-20),
    vol = recent.reduce((a, b) => a + b.v, 0);
  const flow =
    ready && vol
      ? clip(
          recent.reduce(
            (s, b) => s + (b.h === b.l ? 0 : (2 * b.c - b.h - b.l) / (b.h - b.l)) * b.v,
            0,
          ) /
            vol /
            0.25,
        )
      : null;
  const { position: p, previous: prev } = e;
  const oi =
    ready &&
    p &&
    prev &&
    p.value.contract === prev.value.contract &&
    e.cutoff - p.at <= 15 * MIN &&
    Math.abs(p.at - prev.at - HOUR) <= 10 * MIN
      ? p.value.oi > prev.value.oi
        ? Math.sign(last!.c - bars.at(-2)!.c)
        : 0
      : null;
  const { event, tone, weights, headlines } = headlineEvidence(e);
  const components = {
    technical: trend === null ? null : 45 * trend,
    moneyFlow: flow === null ? null : 15 * flow,
    positioning: oi === null ? null : 10 * oi,
    events: e.newsReady ? 20 * clip(event) : null,
    sentiment: e.newsReady ? (weights ? (10 * tone) / weights : 0) : null,
  };
  const max = { technical: 45, moneyFlow: 15, positioning: 10, events: 20, sentiment: 10 };
  const coverage = (Object.keys(max) as (keyof typeof max)[]).reduce(
    (s, k) => s + (components[k] === null ? 0 : max[k]),
    0,
  );
  const points = Object.values(components).reduce<number>((s, n) => s + (n ?? 0), 0);
  const q = e.quote?.value;
  const spread = spreadPercent(q);
  const reasons: string[] = [];
  if (!ready) reasons.push('Need 100 consecutive closed hourly candles');
  if (!e.quote || e.cutoff - e.quote.at >= 3 * MIN || spread === null)
    reasons.push('Missing or stale quote');
  else if (spread > 0.5) reasons.push('Spread exceeds 0.5%');
  if (coverage < 70) reasons.push('Coverage below 70 points');
  const direction = reasons.length
    ? 'INSUFFICIENT DATA'
    : points >= 55
      ? 'BULLISH'
      : points <= -55
        ? 'BEARISH'
        : 'WATCH';
  const atr = ready ? averageTrueRange(bars) : null;
  return {
    version: VERSION,
    id: e.id,
    cutoff: e.cutoff,
    expires: e.cutoff + HOUR,
    direction,
    points,
    coverage,
    components,
    reasons,
    spread,
    atr,
    position: p?.value,
    headlines,
    closes: bars.map((b) => b.c),
    mid: q && spread !== null ? (q.bid + q.ask) / 2 : null,
  };
}
export type Signal = ReturnType<typeof score>;
