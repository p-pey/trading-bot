// Run explicitly when reviewing a rule change; never regenerate golden data in tests.
import { writeFileSync } from 'node:fs';
import { HOUR, MIN, score, type Evidence } from '../../src/domain.ts';
import { FixtureMarket } from '../reference/fixture.ts';
import { priceRanges } from '../../src/coin-details.ts';
import { bitcoinExpansion } from '../../src/btc-expansion.ts';
import { btcRallyBenchmark, compareBtcRallies } from '../../src/btc-rallies.ts';

const now = 1_800_000_000_000;
Date.now = () => now;
const hour = Math.floor(now / HOUR) * HOUR;
const cutoff = hour + 5 * MIN;
const fixture = new FixtureMarket();
const assets = await fixture.universe();
const cases = [];
for (const asset of assets) {
  const bars = await fixture.bars(asset, 100);
  const base: Evidence = { id: asset.id, hour, cutoff, bars, quote: { at: cutoff, value: { bid: 100, ask: 100.01 } }, newsReady: true, stories: [] };
  for (const [label, change] of Object.entries({
    complete: {},
    noNews: { newsReady: false },
    stale: { quote: { at: cutoff - 3 * MIN, value: { bid: 100, ask: 100.01 } } },
    spread: { quote: { at: cutoff, value: { bid: 100, ask: 102 } } },
    gap: { bars: bars.filter((_, i) => i !== 80) },
    news: { stories: [
      { title: `${asset.id} listed on exchange`, url: 'https://example.org/a', source: 'Test', published: cutoff - HOUR },
      { title: `${asset.id} could surge?`, url: 'https://example.org/b', source: 'Test', published: cutoff - HOUR },
      { title: `${asset.id} gains`, url: 'https://example.org/c', source: 'Test', published: cutoff - 2 * HOUR },
    ] },
    positioning: { position: { at: cutoff, value: { contract: 'PF', oi: 200, funding: null } }, previous: { at: cutoff - HOUR, value: { contract: 'PF', oi: 100, funding: null } } },
  })) {
    const evidence = { ...base, ...change };
    cases.push({ name: `${asset.id}/${label}`, evidence, expected: score(evidence) });
  }
}
const bitcoin = await fixture.bars(assets[0], 720);
const coin = bitcoin.map((bar, i) => ({ ...bar, c: bar.c * (1 + i / 1000), h: bar.h * (1 + i / 1000), l: bar.l * (1 + i / 1000) }));
writeFileSync(new URL('../../../backend/testdata/parity.json', import.meta.url), JSON.stringify({ cases, bitcoin, coin, ranges: priceRanges(bitcoin), expansion: bitcoinExpansion(bitcoin, hour), rallies: compareBtcRallies(coin, btcRallyBenchmark(bitcoin)!) }));
