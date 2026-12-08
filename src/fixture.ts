import type { Market } from './ports.ts';
import { HOUR, type Asset, type Bar } from './domain.ts';
export class FixtureMarket implements Market {
  async universe() {
    return ['BTC', 'ETH', 'SOL'].map((id, i) => ({
      id,
      pair: id + 'USD',
      turnover: 1e9 / (i + 1),
    }));
  }
  async bars(a: Asset): Promise<Bar[]> {
    const hour = Math.floor(Date.now() / HOUR) * HOUR;
    return Array.from({ length: 100 }, (_, i) => {
      const c = a.id === 'BTC' ? 200 + i : a.id === 'ETH' ? 300 - i : 200 + Math.sin(i);
      return {
        t: hour - (100 - i) * HOUR,
        c,
        h: c + (a.id === 'BTC' ? 0 : 1),
        l: c - (a.id === 'ETH' ? 0 : 1),
        v: 100,
      };
    });
  }
  async quotes() {
    return {
      BTCUSD: { bid: 299, ask: 299.02 },
      ETHUSD: { bid: 201, ask: 201.02 },
      SOLUSD: { bid: 199, ask: 199.01 },
    };
  }
  async positions() {
    return { BTC: { contract: 'fixture', oi: 200, funding: null } };
  }
  async headlines(source: string) {
    return [
      {
        title: 'Bitcoin listed on fixture exchange',
        source,
        url: 'https://example.org/fixture',
        published: Date.now() - HOUR,
      },
    ];
  }
  async mood() {
    return '50 / 100 · Fixture';
  }
}
