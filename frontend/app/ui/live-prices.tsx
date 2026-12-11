'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Quote, Timed } from '../../src/domain';
import { marketQuote, quoteSocketPath, type QuoteFrame } from '../../src/live-quotes';
import { btc, usd, utc } from './format';
import { Metric } from './primitives';
import { useDirectQuotes } from './use-direct-quotes';

const QuoteContext = createContext<{ frame?: QuoteFrame; enabled: boolean }>({ enabled: false });

function useRelayQuotes(port?: string) {
  const [frame, setFrame] = useState<QuoteFrame>();

  useEffect(() => {
    if (!port) return;
    const url = new URL(quoteSocketPath, window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.port = port;
    let active = true;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout>;
    let retryDelay = 1000;
    let lastFrame = 0;

    function reconnect() {
      if (!active) return;
      setFrame({ at: Date.now(), status: 'offline', quotes: {} });
      retry = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 15_000);
    }

    function disconnect(connection: WebSocket) {
      connection.onclose = null;
      connection.onmessage = null;
      connection.close();
      socket = undefined;
    }

    function connect() {
      try {
        const connection = new WebSocket(url);
        socket = connection;
        lastFrame = Date.now();
        connection.onmessage = ({ data }) => {
          if (typeof data !== 'string') return;
          let next: QuoteFrame;
          try {
            next = JSON.parse(data) as QuoteFrame;
          } catch {
            return;
          }
          if (
            !Number.isFinite(next?.at) ||
            !next.quotes ||
            !['connecting', 'live', 'offline'].includes(next.status)
          )
            return;
          lastFrame = Date.now();
          retryDelay = 1000;
          setFrame(next);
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

    connect();
    const watchdog = setInterval(() => {
      if (socket && Date.now() - lastFrame >= 25_000) {
        disconnect(socket);
        reconnect();
      }
    }, 5000);
    return () => {
      active = false;
      clearInterval(watchdog);
      clearTimeout(retry);
      if (socket) disconnect(socket);
    };
  }, [port]);

  return frame;
}

export function LivePrices({
  port,
  symbols,
  children,
}: {
  port?: string;
  symbols: string;
  children: ReactNode;
}) {
  const relay = useRelayQuotes(port);
  const direct = useDirectQuotes(relay?.status === 'live' ? '' : symbols, port ? 1500 : 0);
  const frame = relay?.status === 'live' ? relay : (direct ?? relay);
  return (
    <QuoteContext.Provider value={{ frame, enabled: Boolean(port || symbols) }}>
      {children}
    </QuoteContext.Provider>
  );
}

export function useQuoteFrame() {
  return useContext(QuoteContext).frame;
}

export function LivePriceStatus() {
  const { frame, enabled } = useContext(QuoteContext);
  const status = frame?.status ?? (enabled ? 'connecting' : 'offline');
  return (
    <span className="live-price-status" data-status={status} role="status">
      {status === 'live'
        ? 'Live quotes'
        : status === 'connecting'
          ? 'Connecting quotes'
          : 'Saved quotes'}
    </span>
  );
}

export function FlashPrice({
  value,
  live,
  children,
}: {
  value?: number;
  live: boolean;
  children: string;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const previous = useRef({ value, text: children });

  useEffect(() => {
    const before = previous.current;
    previous.current = { value, text: children };
    if (
      !live ||
      value === undefined ||
      before.value === undefined ||
      before.text === children ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    const accent = value > before.value ? '--positive' : '--negative';
    const node = element.current;
    if (!node) return;
    const color = getComputedStyle(node).color;
    const animation = node.animate(
      [
        {
          color: `var(${accent})`,
          backgroundColor: `color-mix(in srgb, var(${accent}) 14%, transparent)`,
        },
        { color, backgroundColor: 'transparent' },
      ],
      { duration: 750, easing: 'ease-out' },
    );
    return () => animation.cancel();
  }, [children, value, live]);

  return (
    <span ref={element} className="flash-price">
      {children}
    </span>
  );
}

export function LiveMidprice({
  id,
  quote,
  bitcoin,
  now,
}: {
  id: string;
  quote?: Timed<Quote>;
  bitcoin?: Timed<Quote>;
  now: number;
}) {
  const frame = useQuoteFrame();
  const live = frame?.status === 'live';
  const values = marketQuote(id, quote, bitcoin, frame, now);
  return (
    <Metric
      icon="chart"
      label="Latest midprice"
      value={
        <FlashPrice value={values.price} live={live}>
          {usd(values.price)}
        </FlashPrice>
      }
      note={
        <>
          <span className="coin-btc-price tabular" title="Derived from USD midprices">
            {id}/BTC ·{' '}
            <FlashPrice value={values.priceInBtc} live={live}>
              {btc(values.priceInBtc)}
            </FlashPrice>
          </span>
          <br />
          {utc(values.quoteAt, true)}
          {values.stale && values.quoteAt && <> · Stale quote</>}
          <div className="coin-stream-status">
            <LivePriceStatus />
          </div>
        </>
      }
    />
  );
}
