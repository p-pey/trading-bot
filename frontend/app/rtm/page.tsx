import Link from 'next/link';
import { buildRtmExplanation } from '../../src/features/rtm/explanation';
import { loadRtm } from '../../src/features/rtm/load';
import { midpointMove } from '../../src/features/rtm/scenario-band';
import {
  basePosition,
  currentConfluence,
  rtmRules,
  type Zone
} from '../../src/rtm';
import {
  indexIds,
  type IndexId
} from '../../src/rtm-types';
import { num, signed, usd, utc } from '../ui/format';
import { PriceForecastPanel } from '../ui/price-forecast-panel';
import { EmptyState, Metric, PageIntro } from '../ui/primitives';
import { MarketComparisonChart } from './market-comparison-chart';
import { RtmExplanation } from './rtm-explanation';
import { ScenarioRangeChart } from './scenario-range-chart';

const cap = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 2,
});
const targetKeys = ['total', 'total2', 'total3'] as const;
const indexLabels: Record<IndexId, string> = {
  TOTAL: 'Whole market',
  TOTAL2: 'Excluding BTC',
  TOTAL3: 'Excluding BTC and ETH',
};

function zoneLabel(zone: Zone | undefined, format: (value: number) => string) {
  if (!zone) return 'Unavailable';
  return format(zone.low) + ' to ' + format(zone.high);
}
function moveToZone(zone: Zone, price: number) {
  return signed(midpointMove(price, zone)) + '%';
}

export default async function RtmPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const loaded = await loadRtm(query);
  const explanation = buildRtmExplanation(loaded);
  const {
    side, rawTargets, manual, badTargets, inputPrice, badCoinPrice, data, caps, unknownCoin, hasXrp, prices,
    coinPrice, demand, supply, weeklyDemand, weeklySupply, coinZone, coinZoneSource, nearest, rankedBase,
    profile, neural, confluence, comparison, rows, targetZones, path, scenarioBands, fresh,
  } = loaded;
  return (
    <>
      <PageIntro label="Market structure" title="RTM market bases">
        Compare the three market-cap indices with the next supply or demand base on a coin.
      </PageIntro>

      {caps && (
        <>
          <section aria-label="Market capitalizations" className="metrics rtm-metrics">
            {indexIds.map((id) => (
              <Metric
                key={id}
                label={id}
                icon="layers"
                value={cap.format(caps.current[id])}
                note={indexLabels[id]}
              />
            ))}
          </section>
          <div className="rtm-source">
            <span>
              {caps.source} · {caps.daily.length} daily observations · {utc(caps.current.at)}
              {!fresh && (
                <> · Stale snapshot · <Link href="/health">Check feed health</Link></>
              )}
            </span>
            <span>
              BTC dominance {num(100 * (1 - caps.current.TOTAL2 / caps.current.TOTAL), 1)}% · ETH
              dominance{' '}
              {num(100 * ((caps.current.TOTAL2 - caps.current.TOTAL3) / caps.current.TOTAL), 1)}%
              {caps.current.total3WithoutStablecoins && (
                <>
                  {' '}
                  · TOTAL3 excluding major stablecoins{' '}
                  {cap.format(caps.current.total3WithoutStablecoins)}
                </>
              )}
            </span>
          </div>
        </>
      )}

      <div className="details-stack">
        <section className="surface data-panel">
          <div className="panel-heading">
            <div>
              <h2>Scenario</h2>
              <p>Leave the three targets blank to use the next detected base in each index.</p>
            </div>
            <Link
              href={
                '/rtm?side=demand&total=1500&total2=800&total3=500' +
                (hasXrp ? '&coin=XRP&coinBase=0.68' : '')
              }
              className="secondary-button"
            >
              {hasXrp ? 'Load XRP example' : 'Load example totals'}
            </Link>
          </div>
          <form action="/rtm" className="rtm-form" aria-label="RTM scenario inputs">
            <label>
              Coin
              <select name="coin" defaultValue={data?.chosen?.id} disabled={!data?.chosen}>
                {data?.assets.map(({ id }) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
            </label>
            <label>
              Direction
              <select name="side" defaultValue={side}>
                <option value="demand">Demand (downside)</option>
                <option value="supply">Supply (upside)</option>
              </select>
            </label>
            {indexIds.map((id, i) => (
              <label key={id}>
                {id} target ($B)
                <input
                  type="number"
                  step="any"
                  min="0"
                  name={targetKeys[i]}
                  defaultValue={rawTargets[i]}
                  placeholder="Auto"
                />
              </label>
            ))}
            <label>
              Coin base (USD)
              <input
                type="number"
                step="any"
                min="0"
                name="coinBase"
                defaultValue={unknownCoin ? '' : inputPrice}
                placeholder="Auto"
              />
            </label>
            <button type="submit" className="primary-button">
              Analyze scenario
            </button>
          </form>
          {(badTargets || badCoinPrice || unknownCoin) && (
            <p role="alert" className="panel-footer">
              {badTargets
                ? 'Enter all three targets in billions, with TOTAL greater than TOTAL2 and TOTAL2 greater than TOTAL3.'
                : badCoinPrice
                  ? 'Enter a positive coin base price.'
                  : 'The requested coin is outside the tracked universe. Choose a tracked coin.'}
            </p>
          )}
        </section>

        <section className="surface data-panel">
          <div className="panel-heading">
            <div>
              <h2>Cross-chart comparison</h2>
              <p>Compare the coin with TOTAL, TOTAL2 and TOTAL3 on the same closed UTC dates.</p>
            </div>
          </div>
          <MarketComparisonChart
            points={comparison.points}
            changes={comparison.changes}
            coin={data?.chosen?.id ?? 'Coin'}
          />
        </section>

        <section className="surface data-panel">
          <div className="panel-heading">
            <div>
              <h2>Index confluence</h2>
              {caps &&
                (fresh && targetZones ? (
                  <p>{currentConfluence(caps.daily, caps.current, targetZones, side)}</p>
                ) : (
                  <p>
                    {fresh
                      ? 'Waiting for three comparable zones'
                      : 'Showing last recorded market structure'}
                  </p>
                ))}
            </div>
          </div>
          {scenarioBands.length > 0 && <ScenarioRangeChart bands={scenarioBands} />}
          {caps ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Index</th>
                    <th>Scenario zone</th>
                    <th>Position</th>
                    <th>Move to midpoint</th>
                    <th>Next detected base</th>
                    <th>Strongest active base</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ id, price, zone, nearest, strongest }) => (
                    <tr key={id}>
                      <th scope="row">{id}</th>
                      <td className="tabular">{zoneLabel(zone, cap.format)}</td>
                      <td>{zone ? basePosition(zone, price, side) : 'Unavailable'}</td>
                      <td className="tabular">{zone ? moveToZone(zone, price) : '—'}</td>
                      <td>
                        {zoneLabel(nearest, cap.format)}
                        {nearest && (
                          <>
                            {' '}
                            · {nearest.pattern} ·{' '}
                            {nearest.touches ? `${nearest.touches} touches` : 'Fresh'}
                          </>
                        )}
                      </td>
                      <td>{zoneLabel(strongest, cap.format)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              <EmptyState
                icon="layers"
                title={data ? 'Waiting for market-cap history' : 'Scanner data unavailable'}
              />
              <div className="panel-footer">
                <Link href="/health">Check feed health</Link>
              </div>
            </>
          )}
          {manual && !badTargets && (
            <div className="panel-footer">
              Manual zones allow 1% on either side of the entered levels.
            </div>
          )}
        </section>

        {data?.chosen && !unknownCoin && (
          <PriceForecastPanel symbol={data.chosen.id} forecast={data.forecast} />
        )}

        <div className="details-grid">
          <section className="surface data-panel">
            <div className="panel-heading">
              <div>
                <h2>{data?.chosen?.id ?? 'Coin'} bases</h2>
                {coinPrice && (
                  <p>
                    {data?.priceSource} {usd(coinPrice)} · {utc(data?.priceAt)}
                  </p>
                )}
              </div>
            </div>
            {data && (prices.length > 0 || weeklyDemand || weeklySupply || coinZone) ? (
              <dl className="evidence-list">
                <div>
                  <dt>Daily demand</dt>
                  <dd>
                    {zoneLabel(demand, usd)}
                    {demand && ' · ' + demand.pattern}
                  </dd>
                </div>
                <div>
                  <dt>Daily supply</dt>
                  <dd>
                    {zoneLabel(supply, usd)}
                    {supply && ' · ' + supply.pattern}
                  </dd>
                </div>
                <div>
                  <dt>Weekly demand</dt>
                  <dd>
                    {zoneLabel(weeklyDemand, usd)}
                    {weeklyDemand && ' · ' + weeklyDemand.pattern}
                  </dd>
                </div>
                <div>
                  <dt>Weekly supply</dt>
                  <dd>
                    {zoneLabel(weeklySupply, usd)}
                    {weeklySupply && ' · ' + weeklySupply.pattern}
                  </dd>
                </div>
                <div>
                  <dt>Scenario zone</dt>
                  <dd>
                    {zoneLabel(coinZone, usd)}
                    {coinZone && ' · ' + coinZoneSource}
                  </dd>
                </div>
                {rankedBase && coinZone === rankedBase && (
                  <>
                    <div>
                      <dt>Nearest fresh {side} base</dt>
                      <dd>{zoneLabel(nearest, usd)}</dd>
                    </div>
                    <div>
                      <dt>30-day trade volume profile at confirmation</dt>
                      <dd>
                        {profile
                          ? `Point of control ${usd(profile.pointOfControl)} · Value area ${usd(profile.valueLow)} to ${usd(profile.valueHigh)}`
                          : 'Verified trade coverage unavailable'}
                      </dd>
                    </div>
                  </>
                )}
                {coinZone && coinPrice && (
                  <div>
                    <dt>Position vs scenario base</dt>
                    <dd>{basePosition(coinZone, coinPrice, side)}</dd>
                  </div>
                )}
                {coinZone && coinPrice && (
                  <div>
                    <dt>Move to zone midpoint</dt>
                    <dd>{moveToZone(coinZone, coinPrice)}</dd>
                  </div>
                )}
              </dl>
            ) : (
              <EmptyState icon="chart" title="Waiting for closed daily candles" />
            )}
          </section>
          <section className="surface data-panel">
            <div className="panel-heading">
              <div>
                <h2>Historical evidence</h2>
                <p>
                  Seven-day market paths. Joint arrivals must occur within two days of one another.
                </p>
              </div>
            </div>
            {path && path.tested > 0 ? (
              <dl className="evidence-list">
                <div>
                  <dt>Matching index paths</dt>
                  <dd>
                    {path.matched} of {path.tested}
                  </dd>
                </div>
                <div>
                  <dt>Coin touched its equivalent zone</dt>
                  <dd>
                    {path.coinTests ? `${path.hits} of ${path.coinTests}` : 'No aligned coin paths'}
                  </dd>
                </div>
                <div>
                  <dt>Historical coin price range</dt>
                  <dd>
                    {path.projected
                      ? zoneLabel(path.projected, usd)
                      : `Needs ${rtmRules.minimumAnalogues} aligned examples`}
                  </dd>
                </div>
                {path.projected && (
                  <div>
                    <dt>Median projected extreme</dt>
                    <dd>{usd(path.projected.median)}</dd>
                  </div>
                )}
              </dl>
            ) : (
              <EmptyState
                icon="activity"
                title={path ? 'No eligible historical paths for this scenario' : 'Choose three valid market zones'}
              />
            )}
            <div className="panel-footer">
              <h3>Trained three-index model</h3>
              {confluence ? (
                <>
                  <dl className="evidence-list">
                    <div>
                      <dt>Aligned index zones within 7 days</dt>
                      <dd>{num(100 * confluence.prediction.alignment, 1)}%</dd>
                    </div>
                    {confluence.hasCoinBase && (
                      <>
                        <div>
                          <dt>Coin base touch given index alignment</dt>
                          <dd>{num(100 * confluence.prediction.coinTargetGivenAlignment, 1)}%</dd>
                        </div>
                        <div>
                          <dt>Joint aligned-and-touched probability</dt>
                          <dd>{num(100 * confluence.prediction.joint, 1)}%</dd>
                        </div>
                      </>
                    )}
                  </dl>
                  <p>
                    Local neural model · {confluence.testDates} held-out test dates · closed-data cutoff{' '}
                    {utc(confluence.cutoff)}. The coin probability is conditional on aligned index arrivals.
                  </p>
                  <p>
                    Held-out Brier (lower is better): alignment {num(confluence.testMetrics.network.alignment.brier, 3)}
                    {' '}vs base {num(confluence.testMetrics.baseRate.alignment.brier, 3)} / linear{' '}
                    {num(confluence.testMetrics.linear.alignment.brier, 3)}; coin touch{' '}
                    {num(confluence.testMetrics.network.coinTargetGivenAlignment.brier, 3)} vs base{' '}
                    {num(confluence.testMetrics.baseRate.coinTargetGivenAlignment.brier, 3)} / linear{' '}
                    {num(confluence.testMetrics.linear.coinTargetGivenAlignment.brier, 3)}; joint{' '}
                    {num(confluence.testMetrics.network.joint.brier, 3)} vs base{' '}
                    {num(confluence.testMetrics.baseRate.joint.brier, 3)} / linear{' '}
                    {num(confluence.testMetrics.linear.joint.brier, 3)}.
                  </p>
                </>
              ) : (
                <p>
                  No validated three-index model is active. Deterministic RTM zones and replay remain available;
                  unvalidated probability estimates are intentionally withheld.
                </p>
              )}
            </div>
            {rankedBase && coinZone === rankedBase && (
              <div className="panel-footer">
                <h3>First retest outlook</h3>
                {neural ? (
                  <>
                    <dl className="evidence-list">
                      <div><dt>Touch within 7 days</dt><dd>{num(100 * neural.prediction.touch, 1)}%</dd></div>
                      <div><dt>Reaction within 3 days of touch</dt><dd>{num(100 * neural.prediction.reactionGivenTouch, 1)}%</dd></div>
                      <div><dt>Touch followed by reaction</dt><dd>{num(100 * neural.prediction.joint, 1)}%</dd></div>
                    </dl>
                    <p>As of {utc(neural.cutoff)} · Validated on {neural.testDates} held-out dates</p>
                  </>
                ) : <p>A validated retest probability is unavailable for this base.</p>}
              </div>
            )}
          </section>
        </div>
        <RtmExplanation selection={explanation.selection} points={explanation.points} />
      </div>
    </>
  );
}
