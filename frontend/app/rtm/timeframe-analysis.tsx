'use client';

import { useState } from 'react';
import type { TimeframeKey, TimeframeView } from '../../src/features/rtm/timeframes';
import { num, signed, utc, usd } from '../ui/format';

const secondsLabel: Record<TimeframeKey, string> = {
  yearly: 'year',
  monthly: 'month',
  weekly: 'week',
  daily: 'day',
  hourly: 'hour',
};

function utcDay(at?: number) {
  return at === undefined
    ? '—'
    : new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }).format(at);
}

function candleLabel(view: TimeframeView) {
  if (!view.latest) return 'No candles available';
  if (view.latest.currentPeriod) return `Current ${secondsLabel[view.key]} to date`;
  if (view.latest.complete) return `Latest closed ${view.label.toLowerCase()} candle`;
  return `Partial observed ${view.label.toLowerCase()} period`;
}

function gapDescription(view: TimeframeView) {
  const unit = `${secondsLabel[view.key]}${view.key === 'daily' || view.key === 'hourly' ? '' : 'ly'}`;
  return view.gaps
    ? `${view.gaps} missing ${unit} intervals`
    : `no missing ${unit} intervals between observed candles`;
}

function averageDescription(view: TimeframeView) {
  if (view.mean === undefined || view.meanDeltaPct === undefined || view.meanCount === undefined) {
    return 'At least 5 candles are needed for an average comparison.';
  }
  const direction = view.meanDeltaPct > 0 ? 'above' : view.meanDeltaPct < 0 ? 'below' : 'at';
  return `${num(Math.abs(view.meanDeltaPct), 2)}% ${direction} the ${view.meanCount}-${secondsLabel[view.key]} average (${usd(view.mean)}).`;
}

function rangeDescription(view: TimeframeView) {
  if (view.rangeLow === undefined || view.rangeHigh === undefined || view.rangeCount === undefined) {
    return 'Recent high/low range unavailable.';
  }
  const position = view.rangePosition === undefined
    ? ''
    : ` · close is ${num(view.rangePosition, 0)}% from the low toward the high`;
  return `${usd(view.rangeLow)} – ${usd(view.rangeHigh)} over the last ${view.rangeCount} candles${position}.`;
}

function chartPoints(view: TimeframeView, width: number, height: number) {
  const candles = view.candles.filter(({ at, close }) => Number.isFinite(at) && Number.isFinite(close) && close > 0);
  const values = candles.map(({ close }) => close);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const spread = high - low;
  const top = 14;
  const bottom = height - 14;
  const firstAt = candles[0].at;
  const timeSpan = candles.at(-1)!.at - firstAt;
  const points = candles.map((candle) => ({
    x: timeSpan ? (width * (candle.at - firstAt)) / timeSpan : width / 2,
    y: spread ? top + ((high - candle.close) / spread) * (bottom - top) : height / 2,
    periodStart: candle.periodStart,
    periodEnd: candle.periodEnd,
  }));
  const segments: string[] = [];
  let segment: string[] = [];
  points.forEach((point, index) => {
    if (index > 0 && point.periodStart > points[index - 1].periodEnd) {
      segments.push(segment.join(' '));
      segment = [];
    }
    segment.push(`${point.x.toFixed(2)},${point.y.toFixed(2)}`);
  });
  if (segment.length) segments.push(segment.join(' '));
  const last = points.at(-1);
  return {
    low,
    high,
    segments,
    last: last ? [last.x, last.y] as const : [width / 2, height / 2] as const,
  };
}

export function TimeframeAnalysis({
  coin,
  views,
  note,
  now,
  dailyUpdatedAt,
  hourlyUpdatedAt,
}: {
  coin?: string;
  views: TimeframeView[];
  note: string;
  now: number;
  dailyUpdatedAt?: number;
  hourlyUpdatedAt?: number;
}) {
  const [selected, setSelected] = useState<TimeframeKey>('daily');
  const active = views.find(({ key }) => key === selected) ?? views[0];
  const coinName = coin ?? 'Coin';
  const width = 900;
  const height = 260;
  const chart = active?.count ? chartPoints(active, width, height) : undefined;
  const activeLatest = active?.latest;
  const dailyFresh = dailyUpdatedAt !== undefined && now - dailyUpdatedAt <= 36 * 60 * 60_000;
  const hourlyFresh = hourlyUpdatedAt !== undefined && now - hourlyUpdatedAt <= 2 * 60 * 60_000;

  return (
    <section className="surface data-panel rtm-timeframes" aria-labelledby="rtm-timeframes-title">
      <div className="panel-heading">
        <div>
          <h2 id="rtm-timeframes-title">Five-timeframe price analysis</h2>
          <p>
            Yearly and monthly views aggregate observed daily OHLC; weekly uses that history when available or a separately labeled provider fallback. Daily and hourly views show closed provider candles. Partial periods are identified; these readings describe past structure, not forecasts.
          </p>
        </div>
      </div>
      <p className="rtm-timeframe-note">{note}</p>
      <div className="rtm-timeframe-freshness">
        <span data-freshness={dailyFresh ? 'recent' : dailyUpdatedAt ? 'stale' : 'missing'}>
          Daily history check · {dailyUpdatedAt ? (dailyFresh ? 'recent' : 'stale') : 'not collected'} · {utc(dailyUpdatedAt)}
        </span>
        <span data-freshness={hourlyFresh ? 'recent' : hourlyUpdatedAt ? 'stale' : 'missing'}>
          Hourly snapshot · {hourlyUpdatedAt ? (hourlyFresh ? 'recent' : 'stale') : 'not collected'} · {utc(hourlyUpdatedAt)}
        </span>
        <span>Selected coin · {coin ? `${coin}/USD` : 'unavailable'}</span>
      </div>

      <div className="rtm-timeframe-tabs" role="group" aria-label="Choose price timeframe">
        {views.map((view) => (
          <button
            key={view.key}
            type="button"
            aria-pressed={selected === view.key}
            className={selected === view.key ? 'is-selected' : ''}
            onClick={() => setSelected(view.key)}
          >
            <strong>{view.label}</strong>
            <small>{view.count.toLocaleString('en-US')} candles</small>
          </button>
        ))}
      </div>

      {active && (
        <div className="rtm-timeframe-active" aria-live="polite">
          <div className="rtm-timeframe-active-heading">
            <div>
              <span>{active.label} · {active.intervalLabel}</span>
              <strong>{activeLatest ? usd(activeLatest.close) : 'No price history'}</strong>
              <small>{activeLatest ? `${candleLabel(active)} · ${utc(activeLatest.at)}` : 'Waiting for source coverage'}</small>
            </div>
            <div className="rtm-timeframe-source">
              <span>History source</span>
              <strong>{active.source}</strong>
            </div>
          </div>

          {active.count > 0 && chart ? (
            <figure className="rtm-timeframe-chart" aria-label={`${coinName} ${active.label.toLowerCase()} price history`}>
              <div className="rtm-timeframe-chart-axis" aria-hidden="true">
                <span>{usd(chart.high)}</span>
                <span>{usd(chart.low)}</span>
              </div>
              <svg
                viewBox={`0 0 ${width} ${height}`}
                role="img"
                aria-label={`${coinName} ${active.label.toLowerCase()} closes from ${utcDay(active.firstAt)} to ${utcDay(active.lastAt)}`}
                preserveAspectRatio="none"
              >
                {[14, height / 2, height - 14].map((y) => (
                  <line key={y} x1="0" x2={width} y1={y} y2={y} className="rtm-timeframe-grid" />
                ))}
                {chart.segments.map((segment, index) => (
                  <polyline key={index} points={segment} className="rtm-timeframe-line" />
                ))}
                <circle cx={chart.last[0]} cy={chart.last[1]} r="4" className="rtm-timeframe-point" />
              </svg>
              <figcaption>
                <span>{utcDay(active.firstAt)}</span>
                <span>{active.count.toLocaleString('en-US')} candles · {gapDescription(active)}</span>
                <span>{utcDay(active.lastAt)}</span>
              </figcaption>
            </figure>
          ) : (
            <div className="rtm-timeframe-empty">
              <strong>{active.label} price history is unavailable.</strong>
              <span>Only observed provider candles are shown. Missing history is not interpolated.</span>
            </div>
          )}
        </div>
      )}

      <div className="rtm-timeframe-table-wrap" role="region" aria-label="Scrollable timeframe analysis table" tabIndex={0}>
        <table className="rtm-timeframe-table">
          <thead>
            <tr>
              <th scope="col">Timeframe</th>
              <th scope="col">Plain-language read</th>
              <th scope="col">Change vs prior candle</th>
              <th scope="col">Recent range</th>
              <th scope="col">Observed history</th>
            </tr>
          </thead>
          <tbody>
            {views.map((view) => (
              <tr key={view.key}>
                <th scope="row">
                  <strong>{view.label}</strong>
                  <small>{view.source}</small>
                </th>
                <td>
                  {view.latest ? (
                    <>
                      <strong>{candleLabel(view)} · {usd(view.latest.close)}</strong>
                      <small>{averageDescription(view)}</small>
                    </>
                  ) : <span>Unavailable — no candles returned.</span>}
                </td>
                <td className="tabular" data-direction={view.changePct === undefined ? 'none' : Math.sign(view.changePct)}>
                  {view.changePct === undefined ? '—' : `${signed(view.changePct)}%`}
                </td>
                <td>
                  <strong>{rangeDescription(view)}</strong>
                </td>
                <td>
                  <strong>{view.count.toLocaleString('en-US')} candles</strong>
                  <small>
                    {view.firstAt && view.lastAt
                      ? `${utcDay(view.firstAt)} – ${utcDay(view.lastAt)}${view.gaps ? ` · ${gapDescription(view)}` : ''}`
                      : 'No coverage yet'}
                  </small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="rtm-timeframe-footnote">
        “Move vs prior candle” compares the latest close with the previous close in that same interval. The reference average and high/low use up to the latest 20 observed candles. The chart uses elapsed UTC time and breaks its line across missing intervals. Missing hourly/daily intervals and skipped weekly/monthly/yearly periods are counted between observations, never filled. Partial current periods and older partial coverage are labelled separately.
      </p>
    </section>
  );
}
