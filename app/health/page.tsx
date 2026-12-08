import { HOUR } from '../../src/domain';
import type { DecisionGap } from '../../src/scanner';
import { read } from '../read';
import { utc, utcClock } from '../ui/format';
import { EmptyState, Metric, PageIntro, Status } from '../ui/primitives';

const collectors = [
  'Universe',
  'Quotes',
  'Candles',
  'Derivatives',
  'Bitcoin mood',
  'CoinDesk',
  'Cointelegraph',
];

export default function Health() {
  const now = Date.now();
  const { rows, heartbeat, gaps } = read(
    (db) => ({
      rows: collectors.map((id) => ({
        id,
        r: db.latest<{ ok: boolean; error?: string }>('health', id),
      })),
      heartbeat: db.latest('lease', 'worker')?.at,
      gaps: db.history<DecisionGap>('decision-gap', 'all', now - 7 * 24 * HOUR, now).reverse(),
    }),
    { rows: collectors.map((id) => ({ id, r: undefined })), heartbeat: undefined, gaps: [] },
  );
  const collecting = Boolean(heartbeat && now - heartbeat < 30_000);
  const healthy = rows.filter(({ r }) => r?.value.ok).length;

  return (
    <>
      <PageIntro label="Monitoring" title="Feed health">
        Check the scanner heartbeat, collector requests, and missed hourly decisions.
      </PageIntro>
      <section className="metrics health-metrics enter" aria-label="Feed summary">
        <Metric
          icon="server"
          label="Worker status"
          value={collecting ? 'Collecting' : 'Offline or starting'}
        />
        <Metric
          icon="clock"
          label="Last heartbeat"
          value={heartbeat ? utcClock(heartbeat) : '—'}
          note={utc(heartbeat)}
        />
        <Metric
          icon="activity"
          label="Operational feeds"
          value={
            <>
              {healthy}
              <span className="metric-unit"> / {rows.length}</span>
            </>
          }
        />
      </section>
      <div className="details-stack enter">
        <section className="glass data-panel">
          <div className="panel-heading">
            <div>
              <h2>Collectors</h2>
              <p>Last completed request for each feed.</p>
            </div>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Collector</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last attempt</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ id, r }) => (
                  <tr key={id}>
                    <th scope="row">{id}</th>
                    <td>
                      <Status state={r ? (r.value.ok ? 'OK' : 'ERROR') : 'PENDING'} />
                      {r?.value.error && <small className="collector-error">{r.value.error}</small>}
                    </td>
                    <td className="tabular">{utc(r?.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="glass data-panel">
          <div className="panel-heading">
            <div>
              <h2>Missed decision windows</h2>
              <p>Hourly cutoffs over the past seven days.</p>
            </div>
          </div>
          {gaps.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">First missed cutoff</th>
                    <th scope="col">Last missed cutoff</th>
                    <th scope="col">Hourly scans missed</th>
                  </tr>
                </thead>
                <tbody>
                  {gaps.map(({ at, value }) => (
                    <tr key={at}>
                      <th scope="row">{utc(value.firstCutoff)}</th>
                      <td>{utc(at)}</td>
                      <td className="tabular">{value.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon="check" title="No missed hourly scans recorded" />
          )}
        </section>
      </div>
    </>
  );
}
