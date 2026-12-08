import { HOUR } from '../../src/domain';
import { outcome, type Issued } from '../../src/outcomes';
import { read } from '../read';
import { num, signed } from '../ui/format';
import { EmptyState, PageIntro, Status } from '../ui/primitives';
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
      <PageIntro label="Performance" title="Signal outcomes">
        Four-hour observed midpoint changes over the past seven days.
      </PageIntro>
      <section className="glass data-panel enter">
        <div className="panel-heading">
          <div>
            <h2>Measured outcomes</h2>
            <p>Baselines use the same measured calls.</p>
          </div>
        </div>
        {groups.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Direction or baseline</th>
                  <th scope="col">Measured</th>
                  <th scope="col">Direction correct</th>
                  <th scope="col">Median signed move</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => (
                  <tr key={group.label}>
                    <th scope="row">
                      {group.label === 'BULLISH' || group.label === 'BEARISH' ? (
                        <Status state={group.label} />
                      ) : (
                        group.label
                      )}
                    </th>
                    <td className="tabular">{group.count}</td>
                    <td className="tabular">{num(group.hit)}%</td>
                    <td className="tabular">{signed(group.median)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState icon="chart" title="Awaiting measured outcomes">
            <p>A directional signal needs fresh quotes at issuance and four hours later.</p>
          </EmptyState>
        )}
      </section>
    </>
  );
}
