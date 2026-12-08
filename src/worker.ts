import 'reflect-metadata';
import { container, instanceCachingFactory } from 'tsyringe';
import { randomUUID } from 'node:crypto';
import { Store } from './storage.ts';
import { MARKET, REPOSITORY, type Market } from './ports.ts';
import { PublicMarket } from './providers.ts';
import { FixtureMarket } from './fixture.ts';
import { feeds } from './config.ts';
import { Scanner } from './scanner.ts';
import { MIN, HOUR, DECISION_DELAY } from './domain.ts';

const demo = process.env.SCANNER_DEMO === '1';
const db = new Store(),
  owner = randomUUID();
function heartbeat() {
  db.transaction(() => {
    const lease = db.latest<string>('lease', 'worker');
    if (lease && lease.value !== owner && Date.now() - lease.at < 30000)
      throw Error('Another worker holds the database lease');
    db.put('lease', 'worker', Date.now(), owner);
  });
}
heartbeat();
setInterval(heartbeat, 10000);
for (const event of ['SIGINT', 'SIGTERM'])
  process.on(event, () => {
    db.db
      .prepare("DELETE FROM observation WHERE kind='lease' AND value=?")
      .run(JSON.stringify(owner));
    db.db.close();
    process.exit(0);
  });
container.registerInstance(REPOSITORY, db);
container.registerInstance<Market>(MARKET, demo ? new FixtureMarket() : new PublicMarket());
container.register(Scanner, {
  useFactory: instanceCachingFactory((c) => new Scanner(c.resolve(REPOSITORY), c.resolve(MARKET))),
});
const scanner = container.resolve(Scanner);
const active = new Set<string>(),
  next = new Map<string, number>();
async function job(name: string, interval: number, task: () => Promise<void>) {
  if (active.has(name) || Date.now() < (next.get(name) || 0)) return;
  active.add(name);
  try {
    await task();
    db.put('health', name, Date.now(), { ok: true });
    next.set(name, Date.now() + interval);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    db.put('health', name, Date.now(), { ok: false, error });
    console.error(name, error);
    next.set(name, Date.now() + Math.min(interval, MIN));
  } finally {
    active.delete(name);
  }
}
let lastCandleHour = -1;
async function tick() {
  const now = Date.now(),
    hour = Math.floor(now / HOUR) * HOUR;
  const universe = db.latest('universe', 'all');
  if (
    !universe ||
    Math.floor((universe.at - 5 * MIN) / (24 * HOUR)) !== Math.floor((now - 5 * MIN) / (24 * HOUR))
  )
    void job('Universe', MIN, () => scanner.collectUniverse());
  void job('Bitcoin mood', 24 * HOUR, () => scanner.mood());
  for (const name of Object.keys(feeds)) void job(name, 5 * MIN, () => scanner.news(name));
  if (!scanner.assets().length) return;
  void job('Quotes', MIN - 3000, () => scanner.quotes());
  void job('Derivatives', 5 * MIN, () => scanner.positions());
  if (lastCandleHour !== hour)
    void job('Candles', 0, async () => {
      lastCandleHour = hour;
      await scanner.candles(demo ? 0 : 1000);
    });
  const lastScheduledCutoff = Math.floor((now - DECISION_DELAY) / HOUR) * HOUR + DECISION_DELAY;
  scanner.decide(lastScheduledCutoff);
}
if (demo) {
  await scanner.collectUniverse();
  await Promise.all([
    scanner.quotes(),
    scanner.positions(),
    scanner.candles(0),
    ...Object.keys(feeds).map((s) => scanner.news(s)),
  ]);
  scanner.decide(Date.now());
}
function prune() {
  db.db
    .prepare("DELETE FROM observation WHERE kind IN ('lease','health','feed','bars') AND at<?")
    .run(Date.now() - 7 * 24 * HOUR);
  db.db
    .prepare("DELETE FROM observation WHERE kind IN ('quote','position','story') AND at<?")
    .run(Date.now() - 90 * 24 * HOUR);
}
prune();
setInterval(prune, 24 * HOUR);
await tick();
setInterval(() => void tick(), 3000);
