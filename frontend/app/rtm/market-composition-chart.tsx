import type { IndexLevels } from '../../src/rtm-types';
import { buildMarketComposition, type MarketCompositionId } from '../../src/features/rtm/composition';

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
});
const percent = new Intl.NumberFormat('en-US', {
  style: 'percent',
  maximumFractionDigits: 1,
});
const descriptions: Record<MarketCompositionId, string> = {
  bitcoin: 'Bitcoin share of TOTAL',
  ethereum: 'Ethereum share of TOTAL',
  other: 'TOTAL3: crypto excluding Bitcoin and Ethereum',
};

export function MarketCompositionChart({ indexes }: { indexes: IndexLevels }) {
  const composition = buildMarketComposition(indexes);
  if (!composition) {
    return (
      <section className="surface rtm-composition-panel" aria-label="Market composition">
        <div className="rtm-composition-empty">
          <strong>Market composition is unavailable</strong>
          <span>The three index values do not form a valid nested market snapshot.</span>
        </div>
      </section>
    );
  }

  const summary = composition.slices
    .map(({ name, value, share }) => `${name}: ${money.format(value)}, ${percent.format(share)}`)
    .join('; ');

  return (
    <section className="surface rtm-composition-panel" aria-labelledby="rtm-composition-heading">
      <div className="rtm-composition-heading">
        <div>
          <h2 id="rtm-composition-heading">One market, three parts</h2>
          <p>Nested index values split TOTAL into like-for-like market-cap categories.</p>
        </div>
        <div className="rtm-composition-total">
          <span>Total crypto market</span>
          <strong>{money.format(composition.total)}</strong>
        </div>
      </div>
      <div
        className="rtm-composition-bar"
        role="img"
        aria-label={`Market composition: ${summary}`}
      >
        {composition.slices.map(({ id, name, share }) => (
          <span
            key={id}
            className="rtm-composition-segment"
            data-segment={id}
            style={{ width: `${share * 100}%` }}
            title={`${name}: ${percent.format(share)}`}
          />
        ))}
      </div>
      <ul className="rtm-composition-legend">
        {composition.slices.map(({ id, name, index, value, share }) => (
          <li key={id} data-segment={id}>
            <span className="rtm-composition-swatch" aria-hidden="true" />
            <span className="rtm-composition-name">
              <strong>{name}</strong>
              <small>{descriptions[id]} · {index}</small>
            </span>
            <span className="rtm-composition-value">
              <strong>{money.format(value)}</strong>
              <small>{percent.format(share)} of market</small>
            </span>
          </li>
        ))}
      </ul>
      <p className="rtm-composition-note">
        TOTAL, TOTAL2 and TOTAL3 overlap; this view decomposes the market into separate parts so they are not counted as three independent confirmations.
      </p>
    </section>
  );
}
