import Link from 'next/link';
import type { Asset, Quote, Signal } from '../src/domain';
import { read, num, utc } from './read';
export default async function Markets({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; direction?: string; sort?: string }>;
}) {
  const query = await searchParams;
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const filters = { q: first(query.q), direction: first(query.direction), sort: first(query.sort) },
    now = Date.now();
  const data = read(
    (db) => {
      const assets = db.latest<Asset[]>('universe', 'all')?.value ?? [];
      return {
        rows: assets.map((a) => {
          const s = db.latest<Signal>('signal', a.id)?.value,
            q = db.latest<Quote>('quote', a.id);
          const state = s ? (s.expires <= now ? 'EXPIRED' : s.direction) : 'PENDING';
          return { a, s, q, state };
        }),
        run: db.latest('run', 'all')?.at,
        mood: db.latest<string>('mood', 'btc'),
        heartbeat: db.latest('lease', 'worker')?.at,
      };
    },
    { rows: [], run: undefined, mood: undefined, heartbeat: undefined },
  );
  const rows = data.rows.filter(
    (r) =>
      (!filters.q || r.a.id.includes(filters.q.toUpperCase())) &&
      (!filters.direction ||
        r.state === filters.direction ||
        (filters.direction === 'STALE' && (!r.q || now - r.q.at >= 180000))),
  );
  if (filters.sort === 'score') rows.sort((a, b) => (b.s?.points ?? -101) - (a.s?.points ?? -101));
  return (
    <>
      <h1>Market signals</h1>
      <p>
        Four-hour outlook · USD spot pairs · Next scheduled decision{' '}
        {utc((Math.floor((now - 300000) / 3600000) + 1) * 3600000 + 300000)}
      </p>
      <section className="metrics">
        <article>
          Tracked assets<b>{data.rows.length} / 100</b>
        </article>
        <article>
          Last decision<b>{utc(data.run)}</b>
        </article>
        <article>
          Worker
          <b>
            {data.heartbeat && now - data.heartbeat < 30000 ? 'Collecting' : 'Offline or starting'}
          </b>
        </article>
      </section>
      {data.mood && (
        <p>
          Bitcoin sentiment · {data.mood.value} ·{' '}
          <a href="https://alternative.me/crypto/fear-and-greed-index/">Alternative.me</a> ·{' '}
          {utc(data.mood.at)}
        </p>
      )}
      <form>
        <input
          name="q"
          aria-label="Coin symbol"
          placeholder="Search symbol"
          defaultValue={filters.q}
        />
        <select name="direction" aria-label="Signal filter" defaultValue={filters.direction}>
          <option value="">All signals</option>
          {['BULLISH', 'BEARISH', 'WATCH', 'INSUFFICIENT DATA', 'EXPIRED', 'PENDING', 'STALE'].map(
            (d) => (
              <option key={d}>{d}</option>
            ),
          )}
        </select>
        <select name="sort" aria-label="Sort markets" defaultValue={filters.sort}>
          <option value="volume">By turnover</option>
          <option value="score">By score</option>
        </select>
        <button>Apply</button>
      </form>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {[
                'Market',
                'Midprice · USD',
                'Signal',
                'Score',
                'Coverage',
                'Decision spread',
                'Quote UTC',
              ].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ a, s, q, state }) => (
              <tr key={a.id}>
                <td>
                  <Link href={'/coins/' + a.id}>{a.id}</Link>
                </td>
                <td>{num(q && (q.value.bid + q.value.ask) / 2, 8)}</td>
                <td>
                  <span data-state={state}>{state}</span>
                </td>
                <td>{num(s?.points)}</td>
                <td>{s ? s.coverage + '%' : '—'}</td>
                <td>{s?.spread != null ? num(s.spread, 3) + '%' : '—'}</td>
                <td>{utc(q?.at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && (
        <p>
          {data.rows.length
            ? 'No matching markets.'
            : 'Waiting for market discovery. Check feed health for connection details.'}
        </p>
      )}
    </>
  );
}
