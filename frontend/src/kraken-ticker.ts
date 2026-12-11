import type { Quote } from './domain.ts';

export const krakenTickerUrl = 'wss://ws.kraken.com/v2';

export function krakenTickerRequest(method: 'subscribe' | 'unsubscribe', symbol: string[]) {
  return JSON.stringify({
    method,
    params: {
      channel: 'ticker',
      symbol,
      event_trigger: 'bbo',
      ...(method === 'subscribe' ? { snapshot: true } : {}),
    },
  });
}

export function parseKrakenTicker(raw: string): Array<{ symbol: string; quote: Quote }> {
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!message || typeof message !== 'object') return [];
  const { channel, type, data } = message as Record<string, unknown>;
  if (channel !== 'ticker' || (type !== 'snapshot' && type !== 'update') || !Array.isArray(data))
    return [];
  return data.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const { symbol, bid, ask } = item as Record<string, unknown>;
    if (
      typeof symbol !== 'string' ||
      !/^[A-Z0-9]+\/USD$/.test(symbol) ||
      typeof bid !== 'number' ||
      typeof ask !== 'number' ||
      !Number.isFinite(bid) ||
      !Number.isFinite(ask) ||
      bid <= 0 ||
      ask < bid
    )
      return [];
    return [{ symbol, quote: { bid, ask } }];
  });
}
