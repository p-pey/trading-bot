import { MIN, spreadPercent, type Quote, type Timed } from './domain.ts';
import { btcPrice } from './coin-details.ts';

export type QuoteStreamStatus = 'connecting' | 'live' | 'offline';

export interface QuoteFrame {
  at: number;
  status: QuoteStreamStatus;
  quotes: Partial<Record<string, Timed<Quote>>>;
}

export const quoteSocketPath = '/quotes';
const quoteLifetime = 3 * MIN;

export function marketQuote(
  id: string,
  saved: Timed<Quote> | undefined,
  savedBitcoin: Timed<Quote> | undefined,
  frame: QuoteFrame | undefined,
  initialNow: number,
) {
  const now = Math.max(initialNow, frame?.at ?? 0);
  const live = frame?.status === 'live' ? frame.quotes[id] : undefined;
  const quote = live && live.at > (saved?.at ?? 0) ? live : saved;
  const liveBitcoin = frame?.status === 'live' ? frame.quotes.BTC : undefined;
  const bitcoin =
    liveBitcoin && liveBitcoin.at > (savedBitcoin?.at ?? 0) ? liveBitcoin : savedBitcoin;
  const stale = !quote || now - quote.at >= quoteLifetime;
  const liveRatio =
    frame?.status === 'live' &&
    quote &&
    bitcoin &&
    !stale &&
    now - bitcoin.at < quoteLifetime &&
    (quote === live || bitcoin === liveBitcoin);
  return {
    price: quote && (quote.value.bid + quote.value.ask) / 2,
    priceInBtc: liveRatio
      ? btcPrice(quote, bitcoin, quoteLifetime)
      : quote === saved
        ? btcPrice(saved, savedBitcoin)
        : undefined,
    spread: spreadPercent(quote?.value),
    quoteAt: quote?.at,
    stale,
  };
}
