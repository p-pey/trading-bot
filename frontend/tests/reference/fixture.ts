import type { Market } from '../../src/ports.ts';
import { HOUR, type Asset, type Bar } from '../../src/domain.ts';
import type { ProjectProfile, ProjectSource } from '../../src/coin-details.ts';
import { DAY, WEEK, type MarketCaps } from '../../src/rtm-types.ts';

const wave = [
  1.08, 1.05, 1.02, 1, 1.004, 1.055, 1.1, 1.13, 1.12, 1.1, 1.1, 1.06, 1.02, 1.007, 1.004, 0.98,
  0.955, 0.96, 1.02, 1.06,
];

function demoDays(interval = DAY) {
  const end = Math.floor(Date.now() / interval) * interval;
  return Array.from({ length: 160 }, (_, i) => ({
    at: end - (159 - i) * interval,
    move: wave[i % wave.length] + 0.015 * Math.sin(i / 9),
  }));
}

const profiles: Record<string, ProjectProfile> = {
  BTC: {
    name: 'Bitcoin',
    logo: 'https://static.coinpaprika.com/coin/btc-bitcoin/logo.png',
    type: 'coin',
    description:
      'Bitcoin is a peer-to-peer payment network secured by proof of work. BTC is its native currency.',
    website: 'https://bitcoin.org/',
    sourceCode: 'https://github.com/bitcoin/bitcoin',
  },
  ETH: {
    name: 'Ethereum',
    logo: 'https://static.coinpaprika.com/coin/eth-ethereum/logo.png',
    type: 'coin',
    description:
      'Ethereum is a blockchain for smart contracts. Ether pays for activity on the network and can be staked to help secure it.',
    website: 'https://ethereum.org/',
  },
  SOL: {
    name: 'Solana',
    logo: 'https://static.coinpaprika.com/coin/sol-solana/logo.png',
    type: 'coin',
    description:
      'Solana is a blockchain for applications. SOL is used to pay transaction fees and can be staked to help secure the network.',
    website: 'https://solana.com/',
  },
};
export class FixtureMarket implements Market {
  async universe() {
    return ['BTC', 'ETH', 'SOL'].map((id, i) => ({
      id,
      pair: id + 'USD',
      turnover: 1e9 / (i + 1),
    }));
  }
  async bars(a: Asset, limit = 100): Promise<Bar[]> {
    const hour = Math.floor(Date.now() / HOUR) * HOUR;
    return Array.from({ length: limit }, (_, i) => {
      const index = i + 100 - limit;
      const c =
        a.id === 'BTC'
          ? 200 + Math.max(-180, index)
          : a.id === 'ETH'
            ? 300 - index
            : 200 + Math.sin(index);
      return {
        t: hour - (limit - i) * HOUR,
        c,
        h: c + (a.id === 'BTC' ? 0 : 1),
        l: c - (a.id === 'ETH' ? 0 : 1),
        v: 100,
      };
    });
  }
  async dailyPrices(a: Asset) {
    return this.closedPrices(a, DAY);
  }
  async weeklyPrices(a: Asset) {
    return this.closedPrices(a, WEEK);
  }
  private closedPrices(a: Asset, interval: number) {
    const base = a.id === 'BTC' ? 294 : a.id === 'ETH' ? 200 : 198;
    return demoDays(interval).map(({ at, move }) => ({
      at,
      close: base * move,
      low: base * move * 0.998,
      high: base * move * 1.002,
    }));
  }
  async marketCaps(): Promise<MarketCaps> {
    const daily = demoDays().map(({ at, move }) => ({
      at,
      TOTAL: 1.6e12 * move,
      TOTAL2: 8.3e11 * move,
      TOTAL3: 5.3e11 * move,
      total3WithoutStablecoins: 3.8e11 * move,
    }));
    return { source: 'Demo', current: { ...daily.at(-1)!, at: Date.now() }, daily };
  }
  async *projectIds(_source: ProjectSource) {
    yield new Map(Object.keys(profiles).map((id) => [id, id]));
  }
  async project(_source: ProjectSource, _id: string, symbol: string) {
    return profiles[symbol];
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
