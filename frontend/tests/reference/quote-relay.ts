import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { quoteSocketPath, type QuoteFrame, type QuoteStreamStatus } from '../../src/live-quotes.ts';
import type { Quote, Timed } from '../../src/domain.ts';

const publishInterval = 250;
const heartbeatInterval = 10_000;

export async function startQuoteRelay(port: number, webPort: number) {
  const origins = new Set([`http://127.0.0.1:${webPort}`, `http://localhost:${webPort}`]);
  // Browsers send Origin even for a loopback connection. Local scripts can connect without it.
  const server = new WebSocketServer({
    host: '127.0.0.1',
    port,
    path: quoteSocketPath,
    maxPayload: 1024,
    verifyClient: ({ origin }: { origin?: string }) => !origin || origins.has(origin),
  });
  await once(server, 'listening');
  const quotes = new Map<string, Timed<Quote>>();
  let status: QuoteStreamStatus = 'connecting';
  let pending = false;
  let lastSent = Date.now();

  function snapshot(at: number) {
    const frame: QuoteFrame = { at, status, quotes: Object.fromEntries(quotes) };
    return JSON.stringify(frame);
  }
  server.on('connection', (client) => {
    client.on('error', () => client.terminate());
    client.on('message', () => client.close(1008, 'Read-only price stream'));
    client.send(snapshot(Date.now()));
  });
  const timer = setInterval(() => {
    const now = Date.now();
    if (!pending && now - lastSent < heartbeatInterval) return;
    pending = false;
    lastSent = now;
    if (!server.clients.size) return;
    const payload = snapshot(now);
    for (const client of server.clients) {
      if (client.bufferedAmount > 128 * 1024) client.terminate();
      else if (client.readyState === WebSocket.OPEN) client.send(payload);
    }
  }, publishInterval);

  return {
    port: (server.address() as { port: number }).port,
    observe(id: string, value: Quote, at: number) {
      if ((quotes.get(id)?.at ?? 0) > at) return;
      quotes.set(id, { at, value });
      pending = true;
    },
    retain(ids: Set<string>) {
      for (const id of quotes.keys()) {
        if (!ids.has(id)) pending = quotes.delete(id) || pending;
      }
    },
    setStatus(next: QuoteStreamStatus) {
      if (status === next) return;
      if (next !== 'live') quotes.clear();
      status = next;
      pending = true;
    },
    close() {
      clearInterval(timer);
      for (const client of server.clients) client.terminate();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
