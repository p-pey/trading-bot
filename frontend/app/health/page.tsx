import { loadHealth } from '../../src/features/health/load';
import { utc, utcClock } from '../ui/format';
import { EmptyState, Metric, PageIntro, Status } from '../ui/primitives';

export default async function Health() {
  const now = Date.now();
  const { rows, heartbeat, gaps, collecting, healthy } = await loadHealth(now);
  return (
    <>
      <PageIntro label="Monitoring" title="Feed health">
        Check the scanner heartbeat, collector requests, and missed hourly decisions.
      </PageIntro>
      <section className="metrics health-metrics" aria-label="Feed summary">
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
      <div className="details-stack">
        <section className="surface data-panel">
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
        <section className="surface data-panel">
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
