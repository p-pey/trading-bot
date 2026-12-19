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
  TOTAL: 'Whole crypto market',
  TOTAL2: 'Crypto excluding Bitcoin',
  TOTAL3: 'Crypto excluding Bitcoin and Ethereum',
};
const windows: Record<ComparisonWindow, string> = {
  30: '30D',
  90: '90D',
  180: '180D',
  365: '1Y',
  730: '2Y',
  1825: '5Y',
  3650: '10Y',
};
const returnNames: Record<RtmComparisonChange['days'], string> = {
  1: '1 day',
  7: '1 week',
  30: '1 month',
  90: '3 months',
  180: '6 months',
  365: '1 year',
  730: '2 years',
  1825: '5 years',
  3650: '10 years',
};

function linePath(values: number[], width: number, height: number, min: number, max: number) {
  const left = 70;
  const right = 18;
  const top = 20;
  const bottom = 42;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const span = Math.max(0.001, max - min);
  return values.map((value, index) => {
    const x = left + (values.length <= 1 ? 0 : index / (values.length - 1)) * plotWidth;
    const y = top + ((max - value) / span) * plotHeight;
    return `${index ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
}

function returnLabel(value: number | null) {
  return value === null ? '—' : `${signed(value)}%`;
}

function coinLead(changes: RtmComparisonChange[], days: 30 | 90) {
  const row = changes.find((change) => change.days === days);
  const coin = row?.series.coin;
  const total = row?.series.TOTAL;
  return coin === null || coin === undefined || total === null || total === undefined
    ? null
    : coin - total;
}

function leadDescription(edge: number | null, coin: string) {
  if (edge === null) return 'Not enough matching daily closes for this period.';
  if (edge > 0) return `${coin} outperformed the whole market by ${num(edge, 1)} percentage points.`;
  if (edge < 0) return `${coin} underperformed the whole market by ${num(Math.abs(edge), 1)} percentage points.`;
  return `${coin} moved in line with the whole market.`;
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
  const height = 360;
  const left = 70;
  const right = 18;
  const top = 20;
  const bottom = 42;
  const plotHeight = height - top - bottom;
  const range = Math.max(0.001, high - low);
  const grid = [0, 1, 2, 3].map((index) => low + range * (index / 3));
  const zeroY = top + (high / range) * plotHeight;
  const lineLabels: Record<ComparisonSeriesId, string> = {
    ...labels,
    coin: `${coin} price`,
  };
  const leads = [
    { days: 30 as const, label: '1 month' },
    { days: 90 as const, label: '3 months' },
  ].map(({ days, label }) => ({
    days,
    label,
    edge: coinLead(changes, days),
  }));

  if (!latest || visible.length < 2) {
    return (
      <figure className="rtm-comparison-chart" aria-label="Coin and total market comparison">
        <div className="rtm-comparison-empty">
          <strong>Waiting for shared daily history</strong>
          <span>At least two matching closed dates for the coin and all three indexes are needed within this range.</span>
        </div>
      </figure>
    );
  }

  return (
    <figure className="rtm-comparison-chart" aria-label="Coin and total market comparison">
      <div className="rtm-comparison-toolbar">
        <div>
          <strong>{coin} versus the market</strong>
          <span>{visible.length} shared daily closes · latest {utcDate(latest.at)}</span>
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
      <div className="rtm-comparison-leads" aria-label="Coin return compared with whole market">
        {leads.map(({ days, label, edge }) => (
          <article key={days} data-direction={edge === null ? 'none' : Math.sign(edge)}>
            <span>Coin vs whole market · {label}</span>
            <strong>{edge === null ? '—' : `${signed(edge)} pp`}</strong>
            <small>{leadDescription(edge, coin)}</small>
          </article>
        ))}
      </div>
      <div className="rtm-comparison-plot">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${coin} and three market indexes' percentage returns over the last ${windowDays} days, measured from the same starting date`}
        >
          {grid.map((value, index) => {
            const y = top + ((high - value) / range) * plotHeight;
            return (
              <g key={index}>
                <line x1={left} x2={width - right} y1={y} y2={y} className="rtm-comparison-grid" />
                <text x={left - 10} y={y + 5} textAnchor="end" className="rtm-comparison-axis">
                  {signed(value)}%
                </text>
              </g>
            );
          })}
          <line x1={left} x2={width - right} y1={zeroY} y2={zeroY} className="rtm-comparison-zero" />
          {comparisonSeries.map((id) => (
            <path
              key={id}
              d={linePath(indexed.map((point) => point[id]), width, height, low, high)}
              className="rtm-comparison-line"
              data-series={id}
            />
          ))}
          <text x={left} y={height - 10} className="rtm-comparison-axis">
            {utcDate(first?.at ?? latest.at)}
          </text>
          <text x={width - right} y={height - 10} textAnchor="end" className="rtm-comparison-axis">
            {utcDate(latest.at)}
          </text>
        </svg>
      </div>
      <ul className="rtm-comparison-legend" aria-label="Chart series">
        {comparisonSeries.map((id) => (
          <li key={id} data-series={id}>
            <span aria-hidden="true" />
            <span>{lineLabels[id]}</span>
          </li>
        ))}
      </ul>
      <div className="table-scroll rtm-comparison-table" role="region" aria-label="Scrollable return comparison table" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col" rowSpan={2}>Period</th>
              <th scope="colgroup" colSpan={3}>Market-cap index return</th>
              <th scope="col" rowSpan={2}>{coin} price return</th>
              <th scope="col" rowSpan={2}>Coin edge vs whole market</th>
            </tr>
            <tr>
              <th scope="col">Whole market <small>TOTAL</small></th>
              <th scope="col">Excluding Bitcoin <small>TOTAL2</small></th>
              <th scope="col">Excluding BTC and ETH <small>TOTAL3</small></th>
            </tr>
          </thead>
          <tbody>
            {changes.map(({ days, series }) => {
              const edge = series.coin === null || series.TOTAL === null
                ? null
                : series.coin - series.TOTAL;
              return (
                <tr key={days}>
                  <th scope="row">{returnNames[days]}</th>
                  {comparisonSeries.slice(0, 3).map((id) => {
                    const value = series[id];
                    return (
                      <td
                        key={id}
                        className="tabular rtm-return-cell"
                        data-direction={value === null ? 'none' : Math.sign(value)}
                      >
                        {returnLabel(value)}
                      </td>
                    );
                  })}
                  <td
                    className="tabular rtm-return-cell"
                    data-direction={series.coin === null ? 'none' : Math.sign(series.coin)}
                  >
                    {returnLabel(series.coin)}
                  </td>
                  <td
                    className="tabular rtm-edge-cell"
                    data-direction={edge === null ? 'none' : Math.sign(edge)}
                  >
                    {edge === null ? '—' : `${signed(edge)} pp`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <figcaption>
        Each line starts at 0% on the first shared UTC close. Percent returns compare like-for-like movement; they do not equate coin price with market capitalization. “pp” means percentage points: coin return minus whole-market return.
      </figcaption>
    </figure>
  );
}
