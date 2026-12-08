import { HOUR } from '../../src/domain';
import type { DecisionGap } from '../../src/scanner';
import { read, utc } from '../read';
export default function Health() {
  const now = Date.now();
  const { rows, heartbeat, gaps } = read(
    (db) => ({
      rows: [
        'Universe',
        'Quotes',
        'Candles',
        'Derivatives',
        'Bitcoin mood',
        'CoinDesk',
        'Cointelegraph',
      ].map((id) => ({ id, r: db.latest<{ ok: boolean; error?: string }>('health', id) })),
      heartbeat: db.latest('lease', 'worker')?.at,
      gaps: db.history<DecisionGap>('decision-gap', 'all', now - 7 * 24 * HOUR, now).reverse(),
    }),
    { rows: [], heartbeat: undefined, gaps: [] },
  );
  return (
    <>
      <h1>Feed health</h1>
      <p>
        Worker {heartbeat && now - heartbeat < 30_000 ? 'collecting' : 'offline or starting'}
        {heartbeat && <> · Last heartbeat {utc(heartbeat)}</>}
      </p>
      <p>Last completed request for each collector.</p>
      <table>
        <thead>
          <tr>
            <th>Collector</th>
            <th>Status</th>
            <th>Last attempt</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, r }) => (
            <tr key={id}>
              <td>{id}</td>
              <td>{r ? (r.value.ok ? 'OK' : r.value.error) : 'Waiting'}</td>
              <td>{utc(r?.at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Missed decision windows</h2>
      {gaps.length ? (
        <table>
          <thead>
            <tr>
              <th>First missed cutoff</th>
              <th>Last missed cutoff</th>
              <th>Hourly scans missed</th>
            </tr>
          </thead>
          <tbody>
            {gaps.map(({ at, value }) => (
              <tr key={at}>
                <td>{utc(value.firstCutoff)}</td>
                <td>{utc(at)}</td>
                <td>{value.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>No missed hourly scans recorded in the past seven days.</p>
      )}
    </>
  );
}
