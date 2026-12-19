import type { ExpansionPerformance } from '../../src/api/contracts';
import { num, signed } from '../ui/format';
import { EmptyState } from '../ui/primitives';

export function ExpansionOutcomes({ summaries }: { summaries: ExpansionPerformance[] }) {
  return (
    <section className="surface data-panel">
      <div className="panel-heading">
        <div>
          <h2>BTC expansion outcomes</h2>
          <p>A hit means the coin gained against BTC in the four hours after issuance.</p>
        </div>
      </div>
      {summaries.length ? (
        <div className="table-scroll" tabIndex={0} role="region" aria-label="BTC expansion results by version">
          <table>
            <thead>
              <tr>
                <th scope="col">Strategy version</th>
                <th scope="col">Scans</th>
                <th scope="col">Scans with signals</th>
                <th scope="col">Confirmed signals</th>
                <th scope="col">Measured</th>
                <th scope="col">Pending</th>
                <th scope="col">Missing quotes</th>
                <th scope="col">Hit rate</th>
                <th scope="col">Median vs. BTC</th>
              </tr>
            </thead>
            <tbody>
              {summaries.map((group) => (
                <tr key={group.version}>
                  <th scope="row">{group.version}</th>
                  <td className="tabular">{group.scans}</td>
                  <td className="tabular">{group.confirmingScans}</td>
                  <td className="tabular">{group.confirmed}</td>
                  <td className="tabular">{group.measured}</td>
                  <td className="tabular">{group.pending}</td>
                  <td className="tabular">{group.unavailable}</td>
                  <td className="tabular">{group.hitRate === null ? '—' : `${num(group.hitRate)}%`}</td>
                  <td className="tabular">{group.median === null ? '—' : `${signed(group.median)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState icon="chart" title="BTC expansion history unavailable">
          <p>No expansion scans are available for this seven-day period.</p>
        </EmptyState>
      )}
    </section>
  );
}
