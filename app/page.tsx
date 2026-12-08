import { MIN, type Asset, type Quote, type Signal } from '../src/domain';
import { read } from './read';
import { DecisionClock } from './ui/decision-clock';
import { Radar } from './ui/radar';
import { MarketBoard, type MarketRow } from './ui/market-board';
import { Metric } from './ui/primitives';
import { utc, utcClock, utcDate } from './ui/format';

export default async function Markets({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const query = await searchParams;
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const now = Date.now();
  const data = read(
    (db) => {
      const assets = db.latest<Asset[]>('universe', 'all')?.value ?? [];
      return {
        rows: assets.map(({ id }, index): MarketRow => {
          const signal = db.latest<Signal>('signal', id)?.value;
          const quote = db.latest<Quote>('quote', id);
          return {
            id,
            rank: index + 1,
            price: quote && (quote.value.bid + quote.value.ask) / 2,
            state: signal ? (signal.expires <= now ? 'EXPIRED' : signal.direction) : 'PENDING',
            points: signal?.points,
            coverage: signal?.coverage,
            spread: signal?.spread,
            quoteAt: quote?.at,
            stale: !quote || now - quote.at >= 3 * MIN,
          };
        }),
        run: db.latest('run', 'all')?.at,
        mood: db.latest<string>('mood', 'btc'),
        heartbeat: db.latest('lease', 'worker')?.at,
      };
    },
    { rows: [], run: undefined, mood: undefined, heartbeat: undefined },
  );
  const bullish = data.rows.filter(({ state }) => state === 'BULLISH').length;
  const bearish = data.rows.filter(({ state }) => state === 'BEARISH').length;
  const collecting = Boolean(data.heartbeat && now - data.heartbeat < 30_000);

  return (
    <>
      <section className="glass market-hero enter" aria-labelledby="market-title">
        <Radar collecting={collecting} />
        <div className="hero-content">
          <span className="hero-tag">
            <span className="pulse-dot" data-live={collecting} />
            {collecting ? 'Scanner online' : 'Scanner offline or starting'}
          </span>
          <h1 id="market-title">Market overview</h1>
          <p>
            Hourly crypto signals and four-hour outlooks
            <br className="hero-break" /> across USD spot markets.
          </p>
          <DecisionClock initialNow={now} />
        </div>
      </section>

      <section className="metrics enter" aria-label="Market summary">
        <Metric
          icon="layers"
          label="Tracked markets"
          value={
            <>
              {data.rows.length}
              <span className="metric-unit"> / 100</span>
            </>
          }
          note="Ranked by 24h turnover"
        />
        <Metric
          icon="activity"
          label="Active signals"
          value={bullish + bearish}
          note={`${bullish} bullish · ${bearish} bearish`}
        />
        <Metric
          icon="clock"
          label="Last decision"
          value={
            data.run ? (
              <time dateTime={new Date(data.run).toISOString()}>{utcClock(data.run)}</time>
            ) : (
              '—'
            )
          }
          note={data.run ? utcDate(data.run) : 'Awaiting first decision'}
        />
        <Metric
          icon="radar"
          label="Bitcoin sentiment"
          value={data.mood?.value ?? '—'}
          note={
            data.mood ? (
              <a
                href="https://alternative.me/crypto/fear-and-greed-index/"
                title={utc(data.mood.at)}
              >
                Alternative.me
              </a>
            ) : (
              'Awaiting sentiment feed'
            )
          }
        />
      </section>

      <MarketBoard
        rows={data.rows}
        initialFilters={{
          q: first(query.q) ?? '',
          direction: first(query.direction) ?? '',
          sort: first(query.sort) === 'score' ? 'score' : 'volume',
        }}
      />
    </>
  );
}
