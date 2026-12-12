import type { PriceForecast } from '../../src/api/contracts';
import { signed, usd, utc } from './format';
import { EmptyState } from './primitives';

const chartWidth = 500;
const chartHeight = 124;
const plotStart = 8;
const plotEnd = chartWidth - 8;

function displayPrice(price: number) {
  return usd(price, price >= 1 ? 2 : 10);
}

export function PriceForecastPanel({ symbol, forecast }: { symbol: string; forecast?: PriceForecast }) {
  const chartMax = forecast && Math.max(forecast.high, forecast.reference);
  const chartMin = forecast && Math.min(forecast.low, forecast.reference);
  const y = (price: number) => chartMax && chartMin && chartMax > chartMin
    ? 12 + ((chartMax - price) / (chartMax - chartMin)) * (chartHeight - 24)
    : chartHeight / 2;

  return (
    <section className="surface data-panel price-forecast-panel" aria-label={`${symbol} price forecast`}>
      <div className="panel-heading">
        <div>
          <h2>{symbol} four-hour price forecast</h2>
          <p>Technical trend and headline evidence from the hourly scan.</p>
        </div>
      </div>
      {forecast ? (
        <figure
          className="forecast-chart"
          data-direction={Math.sign(forecast.technicalPoints + forecast.newsPoints)}
        >
          <div className="forecast-readings">
            <div>
              <span>Projected price</span>
              <strong className="tabular">{displayPrice(forecast.estimate)}</strong>
            </div>
            <div>
              <span>Estimated range</span>
              <strong className="tabular">
                {displayPrice(forecast.low)} to {displayPrice(forecast.high)}
              </strong>
            </div>
          </div>
          <svg
            className="forecast-plot"
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <line x1={0} x2={chartWidth} y1={y(forecast.reference)} y2={y(forecast.reference)} className="forecast-gridline" />
            <polygon
              points={`${plotStart},${y(forecast.reference)} ${plotEnd},${y(forecast.high)} ${plotEnd},${y(forecast.low)}`}
              className="forecast-fan"
            />
            <line x1={plotStart} x2={plotEnd} y1={y(forecast.reference)} y2={y(forecast.estimate)} className="forecast-trajectory" />
            <line x1={plotEnd} x2={plotEnd} y1={y(forecast.low)} y2={y(forecast.high)} className="forecast-end-range" />
            <circle cx={plotStart} cy={y(forecast.reference)} r={4} className="forecast-start" />
            <circle cx={plotEnd} cy={y(forecast.estimate)} r={5} className="forecast-end" />
          </svg>
          <div className="forecast-times">
            <span>Signal price {displayPrice(forecast.reference)} · {utc(forecast.issuedAt)}</span>
            <span>Target {utc(forecast.targetAt)}</span>
          </div>
          <figcaption className="forecast-caption">
            <span>Technical {signed(forecast.technicalPoints)} pts</span>
            <span>News {signed(forecast.newsPoints)} pts · {forecast.headlines} matched</span>
            <span>Range based on {forecast.samples} recent four-hour moves</span>
          </figcaption>
        </figure>
      ) : (
        <EmptyState icon="chart" title="Waiting for a current forecast">
          A fresh hourly signal needs a usable quote, closed candles, and news coverage.
        </EmptyState>
      )}
    </section>
  );
}
