import { loadPerformance } from '../../src/features/performance/load';
import { num, signed } from '../ui/format';
import { EmptyState, PageIntro, Status } from '../ui/primitives';
import { ExpansionOutcomes } from './expansion-outcomes';
export default async function Performance() {
  const now = Date.now();
  const { groups, expansion } = await loadPerformance(now);
  return (
    <>
      <PageIntro label="Performance" title="Signal outcomes">
        Four-hour observed midpoint changes over the past seven days.
      </PageIntro>
      <div className="details-stack">
        <section className="surface data-panel">
          <div className="panel-heading">
            <div>
              <h2>Directional outcomes</h2>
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
        <ExpansionOutcomes summaries={expansion} />
      </div>
    </>
  );
}
