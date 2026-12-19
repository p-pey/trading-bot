import type { ScenarioBand } from '../../src/features/rtm/scenario-band';

const percent = new Intl.NumberFormat('en-US', {
  style: 'percent',
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero',
});
const compactPercent = new Intl.NumberFormat('en-US', {
  style: 'percent',
  notation: 'compact',
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
});

function formatMove(move: number) {
  return (Math.abs(move) >= 1_000 ? compactPercent : percent).format(move / 100);
}

export function ScenarioRangeChart({ bands }: { bands: ScenarioBand[] }) {
  const extent = Math.max(1, ...bands.flatMap(({ low, high }) => [Math.abs(low), Math.abs(high)]));
  const order = 10 ** Math.floor(Math.log10(extent));
  const roundedExtent = Math.ceil(extent / order) * order;
  const limit = Number.isFinite(roundedExtent) ? roundedExtent : extent;
  const position = (move: number) => 50 + (47 * (move / limit));

  return (
    <figure className="rtm-range-chart" aria-label="Percentage moves from reference values">
      <div className="rtm-range-axis" aria-hidden="true">
        <div>
          <span>{formatMove(-limit)}</span>
          <span>0%</span>
          <span>{formatMove(limit)}</span>
        </div>
      </div>
      <ul className="rtm-range-list">
        {bands.map(({ label, kind, low, high, marker }) => (
          <li
            key={label}
            className="rtm-range-row"
            data-kind={kind}
            data-direction={Math.sign(marker)}
          >
            <strong>{label}</strong>
            <div className="rtm-range-track" aria-hidden="true">
              <span
                className="rtm-range-band"
                style={{ left: `${position(low)}%`, width: `${position(high) - position(low)}%` }}
              />
              <span className="rtm-range-point" style={{ left: `${position(marker)}%` }} />
            </div>
            <span className="rtm-range-reading tabular">
              {formatMove(low)} to {formatMove(high)}
              <span className="sr-only">
                {`, ${kind === 'historical' ? 'median' : 'midpoint'} ${formatMove(marker)}`}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <figcaption className="rtm-range-caption">
        Each row uses its current level as 0%. Bands show the move to a selected zone; diamonds mark the zone midpoint or historical median.
      </figcaption>
    </figure>
  );
}
