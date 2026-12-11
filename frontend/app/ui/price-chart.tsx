'use client';

import { useState } from 'react';
import { usd } from './format';

const width = 800;
const height = 200;

export function PriceChart({ closes }: { closes: number[] }) {
  const [selected, setSelected] = useState<number>();
  const low = Math.min(...closes);
  const high = Math.max(...closes);
  const spread = high - low;
  const points = closes.map((close, index) => [
    (width * index) / (closes.length - 1),
    spread ? 12 + ((high - close) / spread) * (height - 24) : height / 2,
  ]);
  const line = points.map((point) => point.join(',')).join(' ');
  const index = Math.min(selected ?? closes.length - 1, closes.length - 1);
  const [x, y] = points[index];

  return (
    <div className="price-chart">
      <div className="chart-reading">
        <strong>{usd(closes[index])}</strong>
        <span>
          {index === closes.length - 1 ? 'Latest close' : `Close ${index + 1} of ${closes.length}`}
        </span>
      </div>
      <div className="chart-body">
        <div className="chart-axis" aria-hidden="true">
          <span>{usd(high)}</span>
          {spread > 0 && (
            <>
              <span>{usd((high + low) / 2)}</span>
              <span>{usd(low)}</span>
            </>
          )}
        </div>
        <div
          className="chart-interaction"
          tabIndex={0}
          role="group"
          aria-label="Hourly closes. Use the left and right arrow keys to explore values."
          onBlur={() => setSelected(undefined)}
          onPointerLeave={() => setSelected(undefined)}
          onPointerMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
            setSelected(Math.round(fraction * (closes.length - 1)));
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            setSelected(
              Math.max(
                0,
                Math.min(closes.length - 1, index + (event.key === 'ArrowLeft' ? -1 : 1)),
              ),
            );
          }}
        >
          <span
            className="sr-only"
            aria-live="polite"
          >{`Close ${index + 1} of ${closes.length}, ${usd(closes[index])}`}</span>
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="chart-fill" x2="0" y2="1">
                <stop stopColor="var(--accent-secondary)" stopOpacity=".27" />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity=".03" />
              </linearGradient>
            </defs>
            {[12, height / 2, height - 12].map((lineY) => (
              <line
                key={lineY}
                x1="0"
                y1={lineY}
                x2={width}
                y2={lineY}
                className="chart-gridline"
              />
            ))}
            <polygon points={`0,${height} ${line} ${width},${height}`} fill="url(#chart-fill)" />
            <polyline points={line} className="chart-line" pathLength="1" />
            <line x1={x} y1={y} x2={x} y2={height} className="chart-guide" />
          </svg>
          <span
            className="chart-point"
            style={{ left: (100 * x) / width + '%', top: (100 * y) / height + '%' }}
          />
        </div>
      </div>
      <div className="chart-caption">
        <span>Oldest close</span>
        <span>{closes.length} observations</span>
        <span>Latest close</span>
      </div>
    </div>
  );
}
