'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './glyph';
import { CoinMark, EmptyState, Status, coinName } from './primitives';
import { num, signed, usd, utc, utcClock } from './format';

export type Filters = { q: string; direction: string; sort: string };

export type MarketRow = {
  id: string;
  rank: number;
  price?: number;
  state: string;
  points?: number;
  coverage?: number;
  spread?: number | null;
  quoteAt?: number;
  stale: boolean;
};

const defaultFilters: Filters = { q: '', direction: '', sort: 'volume' };
const directions = [
  ['BULLISH', 'Bullish'],
  ['BEARISH', 'Bearish'],
  ['WATCH', 'Watch'],
  ['INSUFFICIENT DATA', 'Insufficient data'],
  ['EXPIRED', 'Expired'],
  ['PENDING', 'Pending'],
  ['STALE', 'Stale quote'],
];

export function MarketBoard({
  rows,
  initialFilters,
}: {
  rows: MarketRow[];
  initialFilters: Filters;
}) {
  const { q, direction, sort } = initialFilters;
  const [filters, setFilters] = useState(initialFilters);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setFilters({ q, direction, sort });
  }, [q, direction, sort]);

  useEffect(() => {
    function restoreFilters() {
      const current = new URLSearchParams(window.location.search);
      setFilters({
        q: current.get('q') ?? defaultFilters.q,
        direction: current.get('direction') ?? defaultFilters.direction,
        sort: current.get('sort') ?? defaultFilters.sort,
      });
    }
    function focusSearch(event: KeyboardEvent) {
      if (
        event.key === '/' &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.target instanceof Element &&
        !event.target.closest('input, textarea, select, [contenteditable]')
      ) {
        event.preventDefault();
        search.current?.focus();
      }
    }
    window.addEventListener('popstate', restoreFilters);
    window.addEventListener('keydown', focusSearch);
    return () => {
      window.removeEventListener('popstate', restoreFilters);
      window.removeEventListener('keydown', focusSearch);
    };
  }, []);

  function updateFilters(next: Filters) {
    setFilters(next);
    const params = new URLSearchParams();
    if (next.q) params.set('q', next.q);
    if (next.direction) params.set('direction', next.direction);
    if (next.sort !== defaultFilters.sort) params.set('sort', next.sort);
    window.history.replaceState(null, '', params.size ? '?' + params.toString() : '/');
  }

  const searchTerm = filters.q.trim().toLowerCase();
  const visible = rows.filter(
    ({ id, state, stale }) =>
      (!searchTerm ||
        id.toLowerCase().includes(searchTerm) ||
        coinName(id)?.toLowerCase().includes(searchTerm)) &&
      (!filters.direction ||
        state === filters.direction ||
        (filters.direction === 'STALE' && stale)),
  );
  if (filters.sort === 'score') visible.sort((a, b) => (b.points ?? -101) - (a.points ?? -101));
  const hasFilters = Boolean(filters.q || filters.direction || filters.sort !== 'volume');

  return (
    <section className="glass data-panel market-panel enter" aria-labelledby="market-board-title">
      <div className="panel-heading market-heading">
        <div>
          <div className="panel-title-row">
            <h2 id="market-board-title">Market scanner</h2>
            <span className="count-chip" aria-live="polite">
              {visible.length}
            </span>
          </div>
          <p>Browse USD spot pairs and their latest signal evidence.</p>
        </div>
        <div className="market-controls">
          <div className="search-field">
            <Icon name="search" />
            <input
              ref={search}
              type="search"
              name="q"
              aria-label="Search markets by name or symbol"
              aria-keyshortcuts="/"
              placeholder="Search markets…"
              value={filters.q}
              onChange={(event) => updateFilters({ ...filters, q: event.target.value })}
            />
            {filters.q ? (
              <button
                type="button"
                className="clear-search"
                aria-label="Clear search"
                onClick={() => {
                  updateFilters({ ...filters, q: '' });
                  search.current?.focus();
                }}
              >
                <Icon name="close" />
              </button>
            ) : (
              <kbd aria-hidden="true">/</kbd>
            )}
          </div>
          <div className="select-field">
            <Icon name="filter" />
            <select
              aria-label="Filter by signal"
              value={filters.direction}
              onChange={(event) => updateFilters({ ...filters, direction: event.target.value })}
            >
              <option value="">All signals</option>
              {directions.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <Icon name="chevron" className="select-chevron" />
          </div>
          <div className="select-field sort-field">
            <select
              aria-label="Sort markets"
              value={filters.sort}
              onChange={(event) => updateFilters({ ...filters, sort: event.target.value })}
            >
              <option value="volume">By turnover</option>
              <option value="score">By score</option>
            </select>
            <Icon name="chevron" className="select-chevron" />
          </div>
        </div>
      </div>
      {visible.length ? (
        <div
          className="table-scroll market-scroll"
          tabIndex={0}
          role="region"
          aria-label="Market signals table"
        >
          <table>
            <thead>
              <tr>
                <th scope="col">Market</th>
                <th scope="col">Midprice</th>
                <th scope="col">Signal</th>
                <th scope="col">Score</th>
                <th scope="col">Coverage</th>
                <th scope="col">Decision spread</th>
                <th scope="col">Quote time</th>
                <th scope="col">
                  <span className="sr-only">Details</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map(
                ({ id, rank, price, state, points, coverage, spread, quoteAt, stale }) => {
                  const name = coinName(id);
                  return (
                    <tr className="market-row" key={id}>
                      <th scope="row">
                        <Link
                          href={'/coins/' + encodeURIComponent(id)}
                          className="market-link"
                          aria-label={`View ${id} market details`}
                        >
                          <span className="market-rank">{rank}</span>
                          <CoinMark id={id} />
                          <span className="market-name">
                            <strong>
                              {id}
                              <span> / USD</span>
                            </strong>
                            {name && name !== id && <small>{name}</small>}
                          </span>
                        </Link>
                      </th>
                      <td className="tabular market-price">{usd(price)}</td>
                      <td>
                        <Status state={state} />
                      </td>
                      <td className="tabular">{signed(points)}</td>
                      <td>
                        {coverage === undefined ? (
                          '—'
                        ) : (
                          <div className="coverage-cell">
                            <span className="coverage-track" aria-hidden="true">
                              <span style={{ width: coverage + '%' }} />
                            </span>
                            <span className="tabular">{coverage}%</span>
                          </div>
                        )}
                      </td>
                      <td className="tabular">{spread == null ? '—' : num(spread, 3) + '%'}</td>
                      <td>
                        {quoteAt ? (
                          <div className="quote-time">
                            <time dateTime={new Date(quoteAt).toISOString()} title={utc(quoteAt)}>
                              {utcClock(quoteAt)}
                            </time>
                            {stale && <small>Stale quote</small>}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="row-arrow">
                        <Icon name="arrow" />
                      </td>
                    </tr>
                  );
                },
              )}
            </tbody>
          </table>
        </div>
      ) : rows.length ? (
        <EmptyState icon="search" title="No matching markets">
          <p>Try a different symbol or signal filter.</p>
          {hasFilters && (
            <button
              className="secondary-button"
              type="button"
              onClick={() => updateFilters(defaultFilters)}
            >
              Reset filters
            </button>
          )}
        </EmptyState>
      ) : (
        <EmptyState icon="radar" title="Waiting for market discovery">
          <p>Markets appear when the scanner receives its first universe.</p>
          <Link className="secondary-button" href="/health">
            Check feed health
            <Icon name="arrow" />
          </Link>
        </EmptyState>
      )}
      {visible.length > 0 && visible.length < rows.length && (
        <div className="panel-footer">
          Showing {visible.length} of {rows.length} markets
        </div>
      )}
    </section>
  );
}
