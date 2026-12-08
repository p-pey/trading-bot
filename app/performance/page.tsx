import { HOUR } from '../../src/domain';
import { outcome, type Issued } from '../../src/outcomes';
import { read, num } from '../read';
export default function Performance() {
  const now = Date.now(),
    groups = read((db) => {
      const stats = new Map<string, number[]>();
      const add = (k: string, v: number) => {
        const a = stats.get(k) ?? [];
        a.push(v);
        stats.set(k, a);
      };
      for (const r of db.db
        .prepare("SELECT value FROM observation WHERE kind='signal' AND at>=? ORDER BY at")
        .iterate(now - 7 * 24 * HOUR)) {
        const s = JSON.parse(String(r.value)) as Issued;
        if (!['BULLISH', 'BEARISH'].includes(s.direction)) continue;
        const change = outcome(db, s.id, s, now);
        if (change === null) continue;
        const sign = s.direction === 'BULLISH' ? 1 : -1;
        add(s.direction, sign * change);
        add('Always bullish', change);
        add('Technical direction', Math.sign(s.components.technical ?? 0) * change);
      }
      return [...stats].map(([label, a]) => {
        a.sort((x, y) => x - y);
        return {
          label,
          count: a.length,
          hit: (100 * a.filter((x) => x > 0).length) / a.length,
          median: (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2,
        };
      });
    }, []);
  return (
    <>
      <h1>Signal outcomes</h1>
      <p>
        Past seven days · Four-hour observed midpoint changes · Baselines use the same measured
        calls.
      </p>
      {groups.length ? (
        <table>
          <thead>
            <tr>
              <th>Direction</th>
              <th>Measured</th>
              <th>Direction correct</th>
              <th>Median signed move</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.label}>
                <td>{g.label}</td>
                <td>{g.count}</td>
                <td>{num(g.hit)}%</td>
                <td>{num(g.median)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <aside>
          Awaiting directional signals with fresh quotes at issuance and four hours later.
        </aside>
      )}
    </>
  );
}
