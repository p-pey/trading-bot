'use client';

import { useState } from 'react';
import type {
  ComparisonSeriesId,
  ComparisonWindow,
  RtmComparisonChange,
  RtmComparisonPoint,
} from '../../src/features/rtm/comparison';
import { comparisonSeries, comparisonWindows } from '../../src/features/rtm/comparison';
import { num, signed, utcDate } from '../ui/format';

const labels: Record<Exclude<ComparisonSeriesId, 'coin'>, string> = {
  TOTAL: 'TOTAL · whole market',
  TOTAL2: 'TOTAL2 · excluding BTC',
  TOTAL3: 'TOTAL3 · excluding BTC and ETH',
};
const windows: Record<ComparisonWindow, string> = { 30: '30D', 90: '90D', 180: '180D' };
const returnNames: Record<RtmComparisonChange['days'], string> = {
  1: '1 day',
  7: '1 week',
  30: '1 month',
  90: '3 months',
};

function linePath(values: number[], width: number, height: number, min: number, max: number) {
  const left = 54;
  const right = 16;
  const top = 18;
  const bottom = 34;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const span = Math.max(0.001, max - min);
  return values.map((value, index) => {
    const x = left + (values.length <= 1 ? 0 : index / (values.length - 1)) * plotWidth;
    const y = top + ((max - value) / span) * plotHeight;
    return `${index ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
}

export function MarketComparisonChart({
  points,
  changes,
  coin,
}: {
  points: RtmComparisonPoint[];
  changes: RtmComparisonChange[];
  coin: string;
}) {
  const [windowDays, setWindowDays] = useState<ComparisonWindow>(90);
  const latest = points.at(-1);
  const visible = latest
    ? points.filter(({ at }) => at >= latest.at - windowDays * 86_400_000)
    : [];
  const first = visible[0];
  const indexed = first
    ? visible.map((point) => Object.fromEntries(comparisonSeries.map((id) => [
      id,
      (point[id] / first[id] - 1) * 100,
    ])) as Record<ComparisonSeriesId, number>)
    : [];
  const values = indexed.flatMap((point) => comparisonSeries.map((id) => point[id]));
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const padded = Math.max((max - min) * 0.08, 0.5);
  const low = min - padded;
  const high = max + padded;
  const width = 900;
  const height = 320;
  const left = 54;
  const right = 16;
  const top = 18;
  const bottom = 34;
  const plotHeight = height - top - bottom;
  const range = Math.max(0.001, high - low);
  const grid = [0, 1, 2, 3].map((index) => low + range * (index / 3));
  const lineLabels: Record<ComparisonSeriesId, string> = {
    ...labels,
    coin: `${coin} · USD price`,
  };

  if (!latest || points.length < 2) {
    return (
      <figure className="rtm-comparison-chart" aria-label="Coin and total market comparison">
        <div className="rtm-comparison-empty">
          <strong>Waiting for shared daily history</strong>
          <span>At least two matching closed dates for the coin and all three indices are needed.</span>
        </div>
      </figure>
    );
  }

  return (
    <figure className="rtm-comparison-chart" aria-label="Coin and total market comparison">
      <div className="rtm-comparison-toolbar">
        <div>
          <strong>{coin} vs TOTAL markets</strong>
          <span>{visible.length} shared daily closes · as of {utcDate(latest.at)}</span>
        </div>
        <div className="rtm-comparison-range" role="group" aria-label="Chart history range">
          {comparisonWindows.map((days) => (
            <button
              key={days}
              type="button"
              className={windowDays === days ? 'is-selected' : ''}
              aria-pressed={windowDays === days}
              onClick={() => setWindowDays(days)}
            >
              {windows[days]}
            </button>
          ))}
        </div>
      </div>
      <div className="rtm-comparison-plot">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${coin} and TOTAL, TOTAL2, TOTAL3 indexed returns over the last ${windowDays} days`}
        >
          {grid.map((value, index) => {
            const y = top + ((high - value) / range) * plotHeight;
            return (
              <g key={index}>
                <line x1={left} x2={width - right} y1={y} y2={y} className="rtm-comparison-grid" />
                <text x={left - 8} y={y + 4} textAnchor="end" className="rtm-comparison-axis">
                  {signed(value)}%
                </text>
              </g>
            );
          })}
          {comparisonSeries.map((id) => (
            <path
              key={id}
              d={linePath(indexed.map((point) => point[id]), width, height, low, high)}
              className="rtm-comparison-line"
              data-series={id}
            />
          ))}
          <text x={left} y={height - 8} className="rtm-comparison-axis">
            {utcDate(first?.at ?? latest.at)}
          </text>
          <text x={width - right} y={height - 8} textAnchor="end" className="rtm-comparison-axis">
            {utcDate(latest.at)}
          </text>
        </svg>
      </div>
      <ul className="rtm-comparison-legend" aria-label="Chart series">
        {comparisonSeries.map((id) => (
          <li key={id} data-series={id}>
            <span aria-hidden="true" />
            {lineLabels[id]}
          </li>
        ))}
      </ul>
      <div className="table-scroll rtm-comparison-table">
        <table>
          <thead>
            <tr>
              <th scope="col">Window</th>
              <th scope="col">TOTAL</th>
              <th scope="col">TOTAL2</th>
              <th scope="col">TOTAL3</th>
              <th scope="col">{coin}</th>
            </tr>
          </thead>
          <tbody>
            {changes.map(({ days, series }) => (
              <tr key={days}>
                <th scope="row">{returnNames[days]}</th>
                {comparisonSeries.map((id) => (
                  <td key={id} className="tabular">
                    {series[id] === null ? '—' : `${signed(series[id])}%`}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <figcaption>
        Lines start at 100 (shown as 0% change) on the first shared close. The market-cap indices and coin price
        use different units; this chart compares percentage moves, not values or market-cap equivalence.
      </figcaption>
    </figure>
  );
}
