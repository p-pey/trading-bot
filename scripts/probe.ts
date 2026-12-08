import { PublicMarket } from '../src/providers.ts';
import { feeds } from '../src/config.ts';

const market = new PublicMarket();
async function probe(label: string, task: () => Promise<string>) {
  try {
    console.log(label, await task());
  } catch (error) {
    console.error(label, error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
await Promise.all([
  probe('Spot', async () => {
    const assets = await market.universe();
    if (!assets.length) throw Error('No eligible USD pairs');
    const quotes = await market.quotes();
    const bars = await market.bars(assets[0]);
    if (!bars.length || !quotes[assets[0].pair]) throw Error('Missing reference quote or candles');
    return [
      assets.length,
      'eligible assets;',
      assets[0].id,
      bars.length,
      'closed hourly bars',
    ].join(' ');
  }),
  probe(
    'Derivatives',
    async () => Object.keys(await market.positions()).length + ' mapped perpetuals',
  ),
  probe('Bitcoin sentiment', () => market.mood()),
  ...Object.keys(feeds).map((source) =>
    probe(source, async () => (await market.headlines(source)).length + ' headlines'),
  ),
]);
