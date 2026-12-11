import { WebSocket } from 'ws';
import type { Asset, Quote } from '../../src/domain.ts';
import { krakenTickerRequest, krakenTickerUrl, parseKrakenTicker } from '../../src/kraken-ticker.ts';
import type { QuoteStreamStatus } from '../../src/live-quotes.ts';

const minRetry = 5000;

export class KrakenTickerStream {
  private socket?: WebSocket;
  private retry?: ReturnType<typeof setTimeout>;
  private pairs = new Map<string, string>();
  private retryDelay = minRetry;
  private onQuote: (id: string, value: Quote, at: number) => void;
  private onStatus: (status: QuoteStreamStatus, error?: string) => void;
  private url: string;

  constructor(
    onQuote: (id: string, value: Quote, at: number) => void,
    onStatus: (status: QuoteStreamStatus, error?: string) => void,
    url = krakenTickerUrl,
  ) {
    this.onQuote = onQuote;
    this.onStatus = onStatus;
    this.url = url;
  }

  setAssets(assets: Asset[]) {
    const next = new Map([
      ['BTC/USD', 'BTC'],
      ...assets.map(({ id }) => [id + '/USD', id] as const),
    ]);
    const added = [...next.keys()].filter((symbol) => !this.pairs.has(symbol));
    const removed = [...this.pairs.keys()].filter((symbol) => !next.has(symbol));
    this.pairs = next;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.sendSubscriptions(this.socket, 'unsubscribe', removed);
      this.sendSubscriptions(this.socket, 'subscribe', added);
    } else if (!this.socket && !this.retry) {
      this.connect();
    }
  }

  private sendSubscriptions(
    socket: WebSocket,
    method: 'subscribe' | 'unsubscribe',
    symbol: string[],
  ) {
    if (!symbol.length) return;
    socket.send(krakenTickerRequest(method, symbol));
  }

  private connect() {
    this.onStatus('connecting');
    const socket = new WebSocket(this.url, {
      handshakeTimeout: 10_000,
      maxPayload: 256 * 1024,
      perMessageDeflate: false,
    });
    this.socket = socket;
    let lastTicker = Date.now();
    let receivedQuote = false;
    let failure = 'Kraken WebSocket disconnected';
    const watchdog = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastTicker >= 30_000) {
        failure = 'Kraken WebSocket stopped sending quotes';
        socket.terminate();
      } else {
        socket.send(JSON.stringify({ method: 'ping' }));
      }
    }, 10_000);
    socket.on('open', () => this.sendSubscriptions(socket, 'subscribe', [...this.pairs.keys()]));
    socket.on('message', (raw, binary) => {
      if (binary) return;
      const at = Date.now();
      for (const { symbol, quote } of parseKrakenTicker(raw.toString())) {
        const id = this.pairs.get(symbol);
        if (!id) continue;
        if (!receivedQuote) {
          receivedQuote = true;
          this.retryDelay = minRetry;
          this.onStatus('live');
        }
        lastTicker = at;
        this.onQuote(id, quote, at);
      }
    });
    socket.on('error', (error) => {
      failure = error.message;
    });
    socket.on('close', () => {
      clearInterval(watchdog);
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.onStatus('offline', failure);
      this.retry = setTimeout(() => {
        this.retry = undefined;
        this.connect();
      }, this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, 60_000);
    });
  }

  close() {
    clearTimeout(this.retry);
    this.retry = undefined;
    const socket = this.socket;
    this.socket = undefined;
    socket?.terminate();
  }
}
