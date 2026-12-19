import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  HOUR,
  averageTrueRange
} from '../../../src/domain';
import { loadCoin } from '../../../src/features/coin/load';
import { CoinRallyComparison } from '../../ui/btc-rally-screen';
import {
  CoinOutlook,
  CoinPriceRanges,
  CoinProject,
  CoinThreads,
  HeadlineList,
} from '../../ui/coin-research';
import { CoinFavorite } from '../../ui/favorites';
import { num, signed, usd, utc } from '../../ui/format';
import { Icon } from '../../ui/glyph';
import { LiveMidprice } from '../../ui/live-prices';
import { PriceChart } from '../../ui/price-chart';
import { PriceForecastPanel } from '../../ui/price-forecast-panel';
import { CoinMark, EmptyState, Metric, PriceChange, Status, coinName } from '../../ui/primitives';

const componentLabels: Record<string, string> = {
  technical: 'Technical trend',
  moneyFlow: 'Spot money flow',
  positioning: 'Perpetual positioning',
  events: 'News events',
  sentiment: 'Headline tone',
};

export default async function Coin({ params }: { params: Promise<{ id: string; }>; }) {
  const { id } = await params;
  const now = Date.now();
  const data = await loadCoin(id, now);
  if (!data) notFound();

  const { s, quote, bitcoin, bars, position, missedAt, profile, news } = data;
  const name = profile?.name ?? coinName(id) ?? id;
  const closes = bars?.length ? bars.map((bar) => bar.c) : (s?.closes ?? []);
  const lastBar = bars?.at(-1);
  const atr = bars?.length ? averageTrueRange(bars) : s?.atr;
  const state = missedAt ? 'MISSED' : s ? (now < s.expires ? s.direction : 'EXPIRED') : 'PENDING';
  const decisionNote = missedAt ? `Missed scan at ${utc(missedAt)}` : 'Awaiting first decision';
  return (
    <>
      <div className="page-intro">
        <Link href="/" className="back-link">
          <Icon name="back" /> All markets
        </Link>
        <div className="coin-heading">
          <CoinMark id={id} logo={profile?.logo} />
          <h1>
            {id}
            <span> / USD</span>
          </h1>
          <CoinFavorite id={id} />
        </div>
        <div className="page-intro-copy coin-context">
          {name !== id && <span>{name}</span>}
          <Status state={state} />
          {s && (
            <span>
              {now >= s.expires ? 'Expired' : 'Expires'} {utc(s.expires)}
              {now >= s.expires && <> · Issued as {s.direction.toLowerCase()}</>}
            </span>
          )}
        </div>
        <div className="coin-changes" aria-label="USD price change from closed candles">
          <span>
            1h change <PriceChange value={data.changes?.change1h} asOf={data.changes?.asOf} />
          </span>
          <span>
            24h change <PriceChange value={data.changes?.change24h} asOf={data.changes?.asOf} />
          </span>
          <Link className="secondary-button" href={'/rtm?coin=' + encodeURIComponent(id)}>
            RTM market bases
          </Link>
        </div>
      </div>
      <section className="metrics detail-metrics" aria-label="Asset summary">
        <LiveMidprice id={id} quote={quote} bitcoin={bitcoin} now={now} />
        <Metric
          icon="activity"
          label="Directional score"
          value={signed(s?.points)}
          note={s ? utc(s.cutoff) : decisionNote}
        />
        <Metric icon="layers" label="Evidence coverage" value={s ? s.coverage + '%' : '—'} />
        <Metric
          icon="radar"
          label="Average true range"
          value={usd(atr, 6)}
          note={atr == null ? 'Needs 14 hourly ranges plus the prior close' : '14 hourly candles'}
        />
      </section>
      <div className="details-stack">
        {!!s?.reasons.length && (
          <section className="surface notice-panel" aria-label="Decision limitations">
            <Icon name="alert" />
            <ul>
              {s.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </section>
        )}
        <div className="details-grid">
          <CoinPriceRanges ranges={data.ranges} />
          {data.forecast ? (
            <PriceForecastPanel symbol={id} forecast={data.forecast} />
          ) : (
            <CoinOutlook signal={s} state={state} />
          )}
        </div>
        <section className="surface data-panel">
          <div className="panel-heading">
            <div>
              <h2>Hourly closing prices</h2>
              {lastBar ? (
                <p>Latest close at {utc(lastBar.t + HOUR)}</p>
              ) : (
                !!s?.closes.length && <p>Price history from the recorded decision.</p>
              )}
            </div>
          </div>
          {closes.length > 1 ? (
            <PriceChart closes={closes} />
          ) : (
            <EmptyState
              icon="chart"
              title={closes.length ? `Latest close ${usd(closes[0])}` : 'Awaiting closing prices'}
            />
          )}
        </section>
        {id !== 'BTC' && <CoinRallyComparison id={id} stats={data.rallies} expansion={data.expansion} />}
        <div className="details-grid coin-project-grid">
          <CoinProject name={name} profile={profile} />
          <CoinThreads name={name} id={id} reddit={profile?.reddit} forum={profile?.forum} />
        </div>
        <div className="details-grid">
          <section className="surface data-panel">
            <div className="panel-heading">
              <div>
                <h2>Decision evidence</h2>
                <p>Score contribution by component.</p>
              </div>
            </div>
            {s ? (
              <dl className="evidence-list">
                {Object.entries(s.components).map(([key, value]) => (
                  <div key={key}>
                    <dt>{componentLabels[key] ?? key}</dt>
                    <dd>{value === null ? 'Unavailable' : signed(value) + ' pts'}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <EmptyState icon="clock" title="Waiting for the next hourly decision" />
            )}
            <div className="panel-footer">
              {position ? (
                <>
                  Latest perpetual snapshot · {position.value.contract} · {utc(position.at)}
                  <br />
                  Open interest {num(position.value.oi)} · Funding {num(position.value.funding, 8)}{' '}
                  (provider units)
                </>
              ) : (
                'Perpetual data unavailable for this market'
              )}
            </div>
            {s && (
              <details className="decision-headlines">
                <summary>Headlines used in the decision ({s.headlines.length})</summary>
                {s.headlines.length ? (
                  <HeadlineList stories={s.headlines} />
                ) : (
                  <div className="panel-footer">
                    {s.components.events === null
                      ? 'News feed unavailable at cutoff'
                      : 'No matched headlines'}
                  </div>
                )}
              </details>
            )}
          </section>
          <section className="surface data-panel">
            <div className="panel-heading">
              <div>
                <h2>Latest news</h2>
                <p>Headlines about {name} collected over the past seven days.</p>
              </div>
            </div>
            {news.length ? (
              <HeadlineList stories={news} />
            ) : (
              <EmptyState icon="search" title="No recent headlines found" />
            )}
          </section>
        </div>
        {data.history.length > 0 && (
          <section className="surface data-panel">
            <div className="panel-heading">
              <div>
                <h2>Recent decisions</h2>
                <p>Four-hour observed midpoint changes.</p>
              </div>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Decision UTC</th>
                    <th scope="col">Signal</th>
                    <th scope="col">Four-hour change</th>
                  </tr>
                </thead>
                <tbody>
                  {data.history.map(({ s: decision, change }) => (
                    <tr key={decision.cutoff}>
                      <th scope="row">{utc(decision.cutoff)}</th>
                      <td>
                        <Status state={decision.direction} />
                      </td>
                      <td className="tabular">{change === null ? '—' : signed(change) + '%'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </>
  );
}
