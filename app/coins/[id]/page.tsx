import Link from 'next/link';
import { notFound } from 'next/navigation';
import { HOUR, type Asset, type Quote } from '../../../src/domain';
import { outcome, type Issued } from '../../../src/outcomes';
import { read } from '../../read';
import { num, signed, usd, utc } from '../../ui/format';
import { Icon } from '../../ui/glyph';
import { PriceChart } from '../../ui/price-chart';
import { CoinMark, EmptyState, Metric, Status, coinName } from '../../ui/primitives';

const componentLabels: Record<string, string> = {
  technical: 'Technical trend',
  moneyFlow: 'Spot money flow',
  positioning: 'Perpetual positioning',
  events: 'News events',
  sentiment: 'Headline tone',
};

export default async function Coin({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const now = Date.now();
  const data = read((db) => {
    const history = db.history<Issued>('signal', id, now - 7 * 24 * HOUR, now).reverse();
    return {
      exists:
        history.length > 0 || db.latest<Asset[]>('universe', 'all')?.value.some((a) => a.id === id),
      s: history[0]?.value,
      quote: db.latest<Quote>('quote', id),
      history: history.slice(0, 24).map(({ value: s }) => ({ s, change: outcome(db, id, s, now) })),
    };
  }, null);
  if (!data?.exists) notFound();

  const { s, quote } = data;
  return (
    <>
      <div className="page-intro enter">
        <Link href="/" className="back-link">
          <Icon name="back" /> All markets
        </Link>
        <div className="coin-heading">
          <CoinMark id={id} />
          <h1>
            {id}
            <span> / USD</span>
          </h1>
        </div>
        <div className="page-intro-copy coin-context">
          {coinName(id) && <span>{coinName(id)}</span>}
          <Status state={s && now < s.expires ? s.direction : s ? 'EXPIRED' : 'PENDING'} />
          {s && (
            <span>
              {now >= s.expires ? 'Expired' : 'Expires'} {utc(s.expires)}
              {now >= s.expires && <> · Issued as {s.direction.toLowerCase()}</>}
            </span>
          )}
        </div>
      </div>
      <section className="metrics detail-metrics enter" aria-label="Asset summary">
        <Metric
          icon="chart"
          label="Latest midprice"
          value={usd(quote && (quote.value.bid + quote.value.ask) / 2)}
          note={utc(quote?.at)}
        />
        <Metric
          icon="activity"
          label="Signal score"
          value={signed(s?.points)}
          note={s ? utc(s.cutoff) : 'Awaiting first decision'}
        />
        <Metric icon="layers" label="Evidence coverage" value={s ? s.coverage + '%' : '—'} />
        <Metric
          icon="radar"
          label="Average true range"
          value={usd(s?.atr, 6)}
          note="14 hourly candles"
        />
      </section>
      {s ? (
        <div className="details-stack enter">
          {s.reasons.length > 0 && (
            <section className="glass notice-panel" aria-label="Decision limitations">
              <Icon name="alert" />
              <ul>
                {s.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </section>
          )}
          <section className="glass data-panel">
            <div className="panel-heading">
              <div>
                <h2>Hourly closing prices</h2>
                <p>Price history used for the latest decision.</p>
              </div>
            </div>
            {s.closes.length > 1 ? (
              <PriceChart closes={s.closes} />
            ) : (
              <EmptyState icon="chart" title="Awaiting closing prices" />
            )}
          </section>
          <div className="details-grid">
            <section className="glass data-panel">
              <div className="panel-heading">
                <div>
                  <h2>Decision evidence</h2>
                  <p>Score contribution by component.</p>
                </div>
              </div>
              <dl className="evidence-list">
                {Object.entries(s.components).map(([key, value]) => (
                  <div key={key}>
                    <dt>{componentLabels[key] ?? key}</dt>
                    <dd>{value === null ? 'Unavailable' : signed(value) + ' pts'}</dd>
                  </div>
                ))}
              </dl>
              <div className="panel-footer">
                Perpetual contract · {s.position?.contract ?? 'Unavailable'}
                <br />
                Open interest {num(s.position?.oi)} · Funding {num(s.position?.funding, 8)}{' '}
                (provider units)
              </div>
            </section>
            <section className="glass data-panel">
              <div className="panel-heading">
                <div>
                  <h2>Matched headlines</h2>
                  <p>News included in the decision evidence.</p>
                </div>
              </div>
              {s.headlines.length ? (
                <ul className="headline-list">
                  {s.headlines.map((headline) => (
                    <li key={headline.url}>
                      <a href={headline.url}>
                        {headline.title}
                        <Icon name="external" />
                      </a>
                      <small>
                        {headline.source} · {utc(headline.published)}
                      </small>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState icon="search" title="No matched headlines" />
              )}
            </section>
          </div>
          <section className="glass data-panel">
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
        </div>
      ) : (
        <section className="glass data-panel enter">
          <EmptyState icon="clock" title="Waiting for the first hourly decision" />
        </section>
      )}
    </>
  );
}
