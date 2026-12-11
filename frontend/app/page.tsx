import { loadMarkets } from '../src/features/markets/load';
import { BtcRallyScreen } from './ui/btc-rally-screen';
import { DecisionClock } from './ui/decision-clock';
import { utc, utcClock, utcDate } from './ui/format';
import { MarketBoard } from './ui/market-board';
import { Metric } from './ui/primitives';

export default async function Markets({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined; }>;
}) {
  const query = await searchParams;
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const now = Date.now();
  const { data, bullish, bearish, collecting } = await loadMarkets(now);
  return (
    <>
      <header className="page-intro market-intro">
        <div>
          <h1>Market overview</h1>
          <p className="market-worker-status">
            <span className="pulse-dot" data-live={collecting} />
            {collecting ? 'Scanner online' : 'Scanner offline or starting'}
          </p>
        </div>
        <div className="market-intro-actions">
          <a className="secondary-button" href="/rtm">
            RTM market bases
          </a>
          <a className="secondary-button" href="#btc-rallies">
            BTC rally screen
          </a>
          <DecisionClock initialNow={now} />
        </div>
      </header>

      <section className="metrics" aria-label="Market summary">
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
          note={
            data.missedAt
              ? `Missed scan at ${utc(data.missedAt)}`
              : data.run
                ? utcDate(data.run)
                : 'Awaiting first decision'
          }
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
        bitcoin={data.bitcoin}
        now={now}
        initialFilters={{
          q: first(query.q) ?? '',
          direction: first(query.direction) ?? '',
          sort: ['score', 'change1h', 'change24h'].includes(first(query.sort) ?? '')
            ? first(query.sort)!
            : 'volume',
          favorites: first(query.favorites) === '1',
        }}
      />
      <BtcRallyScreen
        rows={data.rallies}
        total={data.rows.filter(({ id }) => id !== 'BTC').length}
        expansion={data.expansion}
      />
    </>
  );
}
