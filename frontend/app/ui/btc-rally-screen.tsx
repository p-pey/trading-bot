import Link from 'next/link';
import { qualifiesForRallyScreen, type BtcRallyStats } from '../../src/btc-rallies';
import type { ExpansionRun, ExpansionSignal, ExpansionStatus } from '../../src/btc-expansion';
import { signed, usd, utc } from './format';
import { EmptyState } from './primitives';

const signalLabels: Record<ExpansionSignal['state'], string> = {
  CONFIRMED: 'Confirmed signal',
  SETUP: 'Setup',
  WATCH: 'Watch',
  UNAVAILABLE: 'Unavailable',
};

export type RallyRow = { id: string; turnover: number; stats: BtcRallyStats };

function change(value: number | null, unit: '%' | ' pp') {
  return value == null ? '—' : signed(value) + unit;
}

const scanLabels: Record<ExpansionStatus['state'], string> = {
  ACTIVE: 'Unavailable this scan',
  EXPIRED: 'Scan expired',
  MISSED: 'Scan missed',
  PENDING: 'Scan pending',
};

function ExpansionScanNotice({ status }: { status: Exclude<ExpansionStatus, { state: 'ACTIVE' }> }) {
  return (
    <div className="rally-regime">
      <strong>Expansion scan {status.state.toLowerCase()}</strong>
      {status.state === 'MISSED' && <span>Missed the {utc(status.cutoff)} cutoff.</span>}
      {status.state === 'EXPIRED' && <span>Last scan expired {utc(status.expiredAt)}.</span>}
      <span>
        Scans run five minutes past each hour. <Link href="/health">Check feed health</Link>
      </span>
    </div>
  );
}

function RallyTable({ rows, expansion }: { rows: RallyRow[]; expansion: ExpansionStatus }) {
  const run = expansion.state === 'ACTIVE' ? expansion.run : undefined;
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Bitcoin rally comparisons">
      <table>
        <thead>
          <tr>
            <th scope="col">Market</th>
            <th scope="col">Expansion signal</th>
            <th scope="col">Median rally edge</th>
            <th scope="col">Rallies beating BTC</th>
            <th scope="col">24h vs BTC</th>
            <th scope="col">7d vs BTC</th>
            <th scope="col">Median selloff edge</th>
            <th scope="col">24h turnover</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, turnover, stats }) => {
            const signal = run?.signals[id];
            return (
              <tr key={id}>
                <th scope="row">
                  <Link href={'/coins/' + encodeURIComponent(id)}>{id} / BTC</Link>
                </th>
                <td title={signal?.reason}>
                  {signal ? signalLabels[signal.state] : scanLabels[expansion.state]}
                </td>
                <td className="tabular">{change(stats.medianExcess, ' pp')}</td>
                <td className="tabular">
                  {stats.wins} / {stats.trials}
                </td>
                <td className="tabular">{change(stats.relativeDay, '%')}</td>
                <td className="tabular">{change(stats.relativeWeek, '%')}</td>
                <td className="tabular">{change(stats.downsideExcess, ' pp')}</td>
                <td className="tabular">{usd(turnover, 0)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function BtcRallyScreen({
  rows,
  total,
  expansion,
}: {
  rows: RallyRow[];
  total: number;
  expansion: ExpansionStatus;
}) {
  const run = expansion.state === 'ACTIVE' ? expansion.run : undefined;
  const asOf = Math.max(0, ...rows.map(({ stats }) => stats.asOf));
  const current = rows
    .filter(({ stats }) => stats.asOf === asOf)
    .sort((a, b) => b.stats.medianExcess - a.stats.medianExcess);
  const shortlist = current.filter(
    ({ id, stats }) =>
      run?.signals[id]?.state === 'CONFIRMED' || qualifiesForRallyScreen(stats),
  );
  return (
    <section
      className="surface data-panel rally-panel"
      id="btc-rallies"
      tabIndex={-1}
      aria-labelledby="btc-rally-title"
    >
      <div className="panel-heading">
        <div>
          <h2 id="btc-rally-title">BTC rally screen</h2>
          <p>
            Coins that beat Bitcoin in most past rallies and gained against it over both the past
            day and week.
          </p>
        </div>
      </div>
      {expansion.state === 'ACTIVE' ? (
        <ActiveExpansionNotice run={expansion.run} />
      ) : (
        <ExpansionScanNotice status={expansion} />
      )}
      {shortlist.length ? (
        <RallyTable rows={shortlist} expansion={expansion} />
      ) : (
        <EmptyState
          icon="activity"
          title={
            current.length ? 'No markets match the screen' : 'Waiting for aligned BTC rally history'
          }
        />
      )}
      {current.length > 0 && (
        <details className="decision-headlines">
          <summary>
            All screened markets ({current.length} of {total})
          </summary>
          <RallyTable rows={current} expansion={expansion} />
        </details>
      )}
      <div className="panel-footer">
        Over the latest 30 days, a rally is a four-hour BTC gain of 1% or more and a selloff is a
        drop of 1% or more. Edge is the coin’s return minus BTC’s return in percentage points.
        {asOf > 0 && (
          <>
            <br />
            Closed candles through {utc(asOf)}.
          </>
        )}
      </div>
    </section>
  );
}

export function CoinRallyComparison({
  id,
  stats,
  expansion,
}: {
  id: string;
  stats?: BtcRallyStats | null;
  expansion: ExpansionStatus;
}) {
  const signal = expansion.state === 'ACTIVE' ? expansion.run.signals[id] : undefined;
  return (
    <section className="surface data-panel">
      <div className="panel-heading">
        <div>
          <h2>Performance vs BTC</h2>
          <p>How this coin moved when Bitcoin rallied or sold off.</p>
        </div>
        <Link className="secondary-button" href="/#btc-rallies">
          Rally screen
        </Link>
      </div>
      {expansion.state === 'ACTIVE' ? (
        <div className="rally-regime">
          <strong>{signal ? signalLabels[signal.state] : scanLabels.ACTIVE}</strong>
          {signal && <span>{signal.reason}</span>}
        </div>
      ) : (
        <ExpansionScanNotice status={expansion} />
      )}
      {stats ? (
        <dl className="evidence-list">
          <div>
            <dt>Median edge during BTC rallies</dt>
            <dd>{change(stats.medianExcess, ' pp')}</dd>
          </div>
          <div>
            <dt>Rallies beating BTC</dt>
            <dd>
              {stats.wins} of {stats.trials}
            </dd>
          </div>
          <div>
            <dt>Median BTC gain in those rallies</dt>
            <dd>{change(stats.medianBtcRally, '%')}</dd>
          </div>
          <div>
            <dt>Median edge during BTC selloffs</dt>
            <dd>{change(stats.downsideExcess, ' pp')}</dd>
          </div>
          <div>
            <dt>24h change vs BTC</dt>
            <dd>{change(stats.relativeDay, '%')}</dd>
          </div>
          <div>
            <dt>4h change vs BTC</dt>
            <dd>{change(stats.relativeFourHours ?? null, '%')}</dd>
          </div>
          <div>
            <dt>7d change vs BTC</dt>
            <dd>{change(stats.relativeWeek, '%')}</dd>
          </div>
        </dl>
      ) : (
        <EmptyState icon="activity" title="Aligned BTC rally history is unavailable" />
      )}
      {stats && <div className="panel-footer">Closed candles through {utc(stats.asOf)}</div>}
    </section>
  );
}

function ActiveExpansionNotice({ run }: { run: ExpansionRun }) {
  const { bitcoin } = run;
  return (
    <div className="rally-regime">
      <strong>
        {bitcoin?.confirmed
          ? 'BTC expansion confirmed'
          : bitcoin
            ? 'Waiting for BTC expansion'
            : 'BTC candles unavailable at cutoff'}
      </strong>
      {bitcoin && (
        <span>
          BTC four-hour move {change(bitcoin.move, '%')} · Latest close {usd(bitcoin.close)} ·
          Previous 24-hour closing high {usd(bitcoin.priorHigh)}
        </span>
      )}
      {bitcoin && !bitcoin.confirmed && (
        <span>Confirmation requires a four-hour gain of at least 1% and a close above that high.</span>
      )}
      {!bitcoin && (
        <span><Link href="/health">Check feed health</Link></span>
      )}
      <small>Issued {utc(run.issued)} · Expires {utc(run.expires)}</small>
    </div>
  );
}
