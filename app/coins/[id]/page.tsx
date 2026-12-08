import { notFound } from 'next/navigation';
import { read, utc, num } from '../../read';
import type { Asset } from '../../../src/domain';
import { HOUR } from '../../../src/domain';
import { outcome, type Issued } from '../../../src/outcomes';
export default async function Coin({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params,
    now = Date.now();
  const data = read((db) => {
    const history = db.history<Issued>('signal', id, now - 7 * 24 * HOUR, now).reverse();
    return {
      exists:
        history.length > 0 || db.latest<Asset[]>('universe', 'all')?.value.some((a) => a.id === id),
      s: history[0]?.value,
      history: history.slice(0, 24).map(({ value: s }) => ({ s, change: outcome(db, id, s, now) })),
    };
  }, null);
  if (!data?.exists) notFound();
  const s = data.s;
  if (!s)
    return (
      <>
        <h1>{id} / USD</h1>
        <p>Waiting for the first hourly decision.</p>
      </>
    );
  return (
    <>
      <h1>{id} / USD</h1>
      <p>
        <span data-state={s.direction}>{s.direction}</span> · {utc(s.cutoff)} ·{' '}
        {now >= s.expires ? 'Expired' : 'Expires'} {utc(s.expires)}
      </p>
      <section className="metrics">
        <article>
          Signal score<b>{num(s.points)}</b>
        </article>
        <article>
          Evidence coverage<b>{s.coverage}%</b>
        </article>
        <article>
          Average true range · USD<b>{num(s.atr, 6)}</b>
        </article>
      </section>
      {s.reasons.map((r) => (
        <aside key={r}>{r}</aside>
      ))}
      <h2>Hourly closing prices</h2>
      {s.closes.length > 1 && (
        <svg viewBox="0 0 600 90" role="img" aria-label="Hourly closing price history">
          <polyline
            fill="none"
            stroke="#61ddbb"
            strokeWidth="2"
            points={s.closes
              .map((c, i) =>
                [
                  (600 * i) / (s.closes.length - 1),
                  85 -
                    (80 * (c - Math.min(...s.closes))) /
                      (Math.max(...s.closes) - Math.min(...s.closes) || 1),
                ].join(','),
              )
              .join(' ')}
          />
        </svg>
      )}
      <h2>Decision evidence</h2>
      <table>
        <tbody>
          {Object.entries(s.components).map(([k, v]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>{v === null ? 'Unavailable' : num(v) + ' points'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Perpetual contract · {s.position?.contract ?? 'Unavailable'} · Open interest{' '}
        {num(s.position?.oi)} · Funding (provider units) {num(s.position?.funding, 8)}
      </p>
      <h2>Matched headlines</h2>
      {s.headlines.length ? (
        s.headlines.map((h) => (
          <p key={h.url}>
            <a href={h.url}>{h.title}</a> · {h.source} · {utc(h.published)}
          </p>
        ))
      ) : (
        <p>No matched headlines in the available evidence.</p>
      )}
      <h2>Recent decisions</h2>
      <table>
        <thead>
          <tr>
            <th>Decision UTC</th>
            <th>Signal</th>
            <th>Four-hour change</th>
          </tr>
        </thead>
        <tbody>
          {data.history.map(({ s, change }) => (
            <tr key={s.cutoff}>
              <td>{utc(s.cutoff)}</td>
              <td>{s.direction}</td>
              <td>{change === null ? '—' : num(change) + '%'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
