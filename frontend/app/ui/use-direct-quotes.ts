'use client';

import { useEffect, useState } from 'react';
import type { Quote, Timed } from '../../src/domain';
import { krakenTickerRequest, krakenTickerUrl, parseKrakenTicker } from '../../src/kraken-ticker';
import type { QuoteFrame } from '../../src/live-quotes';

export function useDirectQuotes(symbols: string, initialDelay: number) {
  const [frame, setFrame] = useState<QuoteFrame>();

  useEffect(() => {
    if (!symbols) return;
    const pairs = new Map(symbols.split(',').map((id) => [id + '/USD', id]));
    const quotes = new Map<string, Timed<Quote>>();
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout>;
    let flush: ReturnType<typeof setTimeout> | undefined;
    let backoff = 5000;
    let lastQuote = 0;
    let stopped = false;

    function disconnect() {
      if (!socket) return;
      socket.onclose = null;
      socket.onmessage = null;
      socket.close();
      socket = undefined;
    }

    function reconnect() {
      if (stopped) return;
      clearTimeout(flush);
      flush = undefined;
      quotes.clear();
      setFrame({ at: Date.now(), status: 'offline', quotes: {} });
      retry = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 30_000);
    }

    function connect() {
      if (stopped) return;
      try {
        const connection = new WebSocket(krakenTickerUrl);
        socket = connection;
        lastQuote = Date.now();
        connection.onopen = () => {
          connection.send(krakenTickerRequest('subscribe', [...pairs.keys()]));
        };
        connection.onmessage = ({ data }) => {
          if (typeof data !== 'string') return;
          const at = Date.now();
          for (const { symbol, quote } of parseKrakenTicker(data)) {
            const id = pairs.get(symbol);
            if (!id) continue;
            quotes.set(id, { at, value: quote });
            lastQuote = at;
            backoff = 5000;
            flush ??= setTimeout(() => {
              flush = undefined;
              setFrame({ at: Date.now(), status: 'live', quotes: Object.fromEntries(quotes) });
            }, 125);
          }
        };
        connection.onclose = () => {
          if (socket !== connection) return;
          socket = undefined;
          reconnect();
        };
      } catch {
        reconnect();
      }
    }

    setFrame(undefined);
    retry = setTimeout(connect, initialDelay);
    const keepAlive = setInterval(() => {
      if (!socket) return;
      if (Date.now() - lastQuote >= 30_000) {
        disconnect();
        reconnect();
      } else if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ method: 'ping' }));
      }
    }, 10_000);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(flush);
      clearInterval(keepAlive);
      disconnect();
    };
  }, [symbols, initialDelay]);

  return symbols ? frame : undefined;
}
