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
import { MarketCompositionChart } from './market-composition-chart';
import { RtmExplanation } from './rtm-explanation';
import { ScenarioRangeChart } from './scenario-range-chart';
import { TimeframeAnalysis } from './timeframe-analysis';

const cap = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 2,
});
const targetKeys = ['total', 'total2', 'total3'] as const;
const indexLabels: Record<IndexId, { name: string; description: string }> = {
  TOTAL: { name: 'Whole crypto market', description: 'Bitcoin, Ethereum and other crypto' },
  TOTAL2: { name: 'Crypto excluding Bitcoin', description: 'Ethereum and other crypto' },
  TOTAL3: { name: 'Crypto excluding BTC and ETH', description: 'Other crypto assets' },
};

function describeConfluence(status: string) {
  switch (status) {
    case 'At least one index moved beyond its zone':
      return {
        tone: 'warning',
        title: 'A selected zone has been invalidated',
        detail: 'At least one index has moved beyond its selected base. Review the target levels before using this scenario.',
      };
    case 'All three indices in their zones':
      return {
        tone: 'aligned',
        title: 'All three indexes are inside their selected zones',
        detail: 'The market-cap views are aligned at these levels. This is a structure reading, not a prediction or trade instruction.',
      };
    case 'Daily reaction observed after all three zones were reached':
      return {
        tone: 'aligned',
        title: 'A daily reaction followed the three zone touches',
        detail: 'The historical order is visible in closed daily data. It does not guarantee the next move.',
      };
    case 'All three zones reached recently':
      return {
        tone: 'aligned',
        title: 'All three zones were reached recently',
        detail: 'The indexes reached their selected zones within the recent replay window. Watch subsequent daily closes for confirmation.',
      };
    default: {
      if (status.endsWith(' of 3 in their zones')) {
        const count = Number(status.charAt(0));
        const remaining = 3 - count;
        return {
          tone: 'watch',
          title: `${count} of 3 indexes are inside their selected zones`,
          detail: `${remaining} ${remaining === 1 ? 'index is' : 'indexes are'} still approaching. Compare the same percentage-distance measure below.`,
        };
      }
      return { tone: 'watch', title: status, detail: 'Review each index position and its relative distance to the selected base.' };
    }
  }
}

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
    asOf, side, rawTargets, manual, badTargets, inputPrice, badCoinPrice, data, caps, unknownCoin, hasXrp, prices,
    coinPrice, demand, supply, weeklyDemand, weeklySupply, coinZone, coinZoneSource, nearest, rankedBase,
    profile, neural, confluence, comparison, comparisonSource, timeframes, timeframeNote, rows, targetZones, path, scenarioBands, fresh,
  } = loaded;
  const status = caps && targetZones
    ? describeConfluence(currentConfluence(caps.daily, caps.current, targetZones, side))
    : undefined;
  const marketRead = !caps
    ? {
      tone: 'missing',
      title: 'Market structure data is unavailable',
      detail: 'Check feed health for the latest market-cap history before comparing RTM zones.',
    }
    : !fresh
      ? {
        tone: 'stale',
        title: 'This market snapshot may be out of date',
        detail: `${caps.source} data is from ${utc(caps.current.at)}. ${status?.title ?? 'A complete set of three comparable zones is not available.'} Check feed health before treating this as current.`,
      }
      : badTargets
        ? {
          tone: 'warning',
          title: 'Check the three scenario targets',
          detail: 'Enter valid market levels in descending order: TOTAL, TOTAL2, then TOTAL3.',
        }
        : status ?? {
          tone: 'watch',
          title: 'A complete three-index comparison is not available',
          detail: 'Automatic detection has not found a comparable base for every index. Choose three valid scenario levels to compare them together.',
        };
  return (
    <div className="rtm-page">
      <PageIntro label="RTM analysis" title="RTM market analysis">
        See how the market is divided, compare like-for-like returns, then inspect the selected coin’s RTM zones.
      </PageIntro>

      {caps && (
        <section aria-label="Market capitalization indexes" className="metrics rtm-metrics">
          {indexIds.map((id) => (
            <Metric
              key={id}
              label={indexLabels[id].name}
              icon="layers"
              value={cap.format(caps.current[id])}
              note={`${id} · ${indexLabels[id].description}`}
            />
          ))}
        </section>
      )}
      <div className={`rtm-overview-grid${caps ? '' : ' rtm-overview-grid-single'}`}>
        {caps && <MarketCompositionChart indexes={caps.current} />}
        <section className="surface rtm-current-read" data-tone={marketRead.tone} aria-labelledby="rtm-current-read-title">
          <div className="rtm-read-kicker">
            <span className="rtm-read-indicator" aria-hidden="true" />
            Current read · {side === 'demand' ? 'Demand scenario' : 'Supply scenario'}
          </div>
          <h2 id="rtm-current-read-title">{marketRead.title}</h2>
          <p>{marketRead.detail}</p>
          {data?.chosen && coinPrice && (
            <div className="rtm-read-coin">
              <span>{data.chosen.id} · last price</span>
              <strong>{usd(coinPrice)}</strong>
              <small>{data.priceSource} · {utc(data.priceAt)}</small>
            </div>
          )}
        </section>
      </div>
      {caps && (
        <div className="rtm-source">
          <span>
            {caps.source} · {caps.daily.length} closed daily observations · {utc(caps.current.at)}
            {!fresh && (
              <> · Stale snapshot · <Link href="/health">Check feed health</Link></>
            )}
          </span>
          {typeof caps.current.total3WithoutStablecoins === 'number' &&
            Number.isFinite(caps.current.total3WithoutStablecoins) && (
              <span>
                Alternate TOTAL3 after excluding major stablecoins · {cap.format(caps.current.total3WithoutStablecoins)}
              </span>
            )}
        </div>
      )}

      <section className="surface data-panel">
        <div className="panel-heading">
          <div>
            <h2>Shared-date performance</h2>
            <p>
              Every series uses the same closed dates and percentage-return scale. Positive means it rose; negative means it fell. Index source: {caps?.source ?? 'unavailable — no market-cap snapshot'}; coin source: {comparisonSource}.
            </p>
          </div>
        </div>
        <MarketComparisonChart
          points={comparison.points}
          changes={comparison.changes}
          coin={data?.chosen?.id ?? 'Coin'}
        />
      </section>

      <TimeframeAnalysis
        coin={data?.chosen?.id}
        views={timeframes}
        note={timeframeNote}
        now={asOf}
        dailyUpdatedAt={data?.history?.dailyCheckedAt || data?.pricesAt}
        hourlyUpdatedAt={data?.hourlyAt}
      />

      <div className="details-stack">
        <section className="surface data-panel">
          <div className="panel-heading">
            <div>
              <h2>Adjust your scenario</h2>
              <p>Leave targets blank to use detected bases. Manual targets are entered in billions of US dollars, from TOTAL down to TOTAL3.</p>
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
                <option value="demand">Demand zone · downside</option>
                <option value="supply">Supply zone · upside</option>
              </select>
            </label>
            {indexIds.map((id, i) => (
              <label key={id}>
                {indexLabels[id].name} target ($B)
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
              Coin reference price (USD)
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
              Update analysis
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
              <h2>Market index structure</h2>
              <p>Each row uses the same measures: current market size, selected base range, position, and percentage move to the zone midpoint.</p>
            </div>
          </div>
          {scenarioBands.length > 0 && (
            <>
              <div className="rtm-subsection-heading">
                <h3>How far is each market from its selected zone?</h3>
                <p>Every band is a percentage move from that index’s current level, so the distances are comparable despite different market sizes.</p>
              </div>
              <ScenarioRangeChart bands={scenarioBands} />
            </>
          )}
          {caps ? (
            <div className="table-scroll rtm-structure-table" role="region" aria-label="Scrollable market index structure table" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Market index</th>
                    <th scope="col">Current size (USD)</th>
                    <th scope="col">Selected base zone (USD)</th>
                    <th scope="col">Current position</th>
                    <th scope="col">Move to zone midpoint</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ id, price, zone, nearest, strongest }) => {
                    const position = zone ? basePosition(zone, price, side) : 'Unavailable';
                    return (
                      <tr key={id}>
                        <th scope="row">
                          <span className="rtm-index-name">{indexLabels[id].name}</span>
                          <small className="rtm-index-symbol">{id}</small>
                        </th>
                        <td className="tabular rtm-structure-value">{cap.format(price)}</td>
                        <td className="rtm-zone-cell">
                          <strong className="tabular">{zoneLabel(zone, cap.format)}</strong>
                          {nearest && (
                            <small>
                              Detected {nearest.pattern} base · {nearest.touches ? `${nearest.touches} touches` : 'fresh'}
                            </small>
                          )}
                          {strongest && strongest !== nearest && (
                            <small>Strongest active zone · {zoneLabel(strongest, cap.format)}</small>
                          )}
                        </td>
                        <td>
                          <span className="rtm-position" data-position={position.toLowerCase().replaceAll(' ', '-')}>{position}</span>
                        </td>
                        <td className="tabular rtm-distance-cell" data-direction={zone ? Math.sign(midpointMove(price, zone)) : 'none'}>
                          {zone ? moveToZone(zone, price) : '—'}
                        </td>
                      </tr>
                    );
                  })}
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
    </div>
  );
}
