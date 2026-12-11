'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { Quote, Timed } from '../../src/domain';
import type { PriceChanges } from '../../src/coin-details';
import { marketQuote } from '../../src/live-quotes';
import { FavoriteButton, toggleFavorite, useFavorites } from './favorites';
import { Icon } from './glyph';
import { CoinMark, EmptyState, PriceChange, Status, coinName } from './primitives';
import { btc, num, signed, usd, utc, utcClock } from './format';
import { FlashPrice, LivePriceStatus, useQuoteFrame } from './live-prices';

export type Filters = { q: string; direction: string; sort: string; favorites: boolean };

export type MarketRow = {
  id: string;
  rank: number;
  quote?: Timed<Quote>;
  changes?: PriceChanges;
  logo?: string | null;
  state: string;
  reason?: string;
  points?: number;
  coverage?: number;
};

const defaultFilters: Filters = { q: '', direction: '', sort: 'volume', favorites: false };
const directions = [
  ['BULLISH', 'Bullish'],
  ['BEARISH', 'Bearish'],
  ['WATCH', 'Watch'],
  ['INSUFFICIENT DATA', 'Insufficient data'],
  ['MISSED', 'Missed scan'],
  ['EXPIRED', 'Expired'],
  ['PENDING', 'Pending'],
  ['STALE', 'Stale quote'],
];

export function MarketBoard({
  rows,
  bitcoin,
  now,
  initialFilters,
}: {
  rows: MarketRow[];
  bitcoin?: Timed<Quote>;
  now: number;
  initialFilters: Filters;
}) {
  const { q, direction, sort, favorites: initialFavoritesOnly } = initialFilters;
  const [filters, setFilters] = useState(initialFilters);
  const { favorites, favoritesReady } = useFavorites();
  const frame = useQuoteFrame();
  const search = useRef<HTMLInputElement>(null);
  const favoritesFilter = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setFilters({ q, direction, sort, favorites: initialFavoritesOnly });
  }, [q, direction, sort, initialFavoritesOnly]);

  useEffect(() => {
    function restoreFilters() {
      const current = new URLSearchParams(window.location.search);
      setFilters({
        q: current.get('q') ?? defaultFilters.q,
        direction: current.get('direction') ?? defaultFilters.direction,
        sort: current.get('sort') ?? defaultFilters.sort,
        favorites: current.get('favorites') === '1',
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
    if (next.favorites) params.set('favorites', '1');
    window.history.replaceState(null, '', params.size ? '?' + params.toString() : '/');
  }

  const searchTerm = filters.q.trim().toLowerCase();
  const visible = rows
    .map((row) => ({ ...row, ...marketQuote(row.id, row.quote, bitcoin, frame, now) }))
    .filter(
      ({ id, state, stale }) =>
        (!searchTerm ||
          id.toLowerCase().includes(searchTerm) ||
          coinName(id)?.toLowerCase().includes(searchTerm)) &&
        (!filters.direction ||
          state === filters.direction ||
          (filters.direction === 'STALE' && stale)) &&
        (!filters.favorites || favorites.has(id)),
    );
  if (filters.sort === 'score') visible.sort((a, b) => (b.points ?? -101) - (a.points ?? -101));
  if (filters.sort === 'change1h' || filters.sort === 'change24h') {
    const period = filters.sort;
    visible.sort((a, b) => (b.changes?.[period] ?? -101) - (a.changes?.[period] ?? -101));
  }
  const hasFilters = Boolean(
    filters.q || filters.direction || filters.sort !== defaultFilters.sort || filters.favorites,
  );

  return (
    <section
      className="surface data-panel market-panel"
      id="market-board"
      tabIndex={-1}
      aria-labelledby="market-board-title"
    >
      <div className="panel-heading market-heading">
        <div>
          <div className="panel-title-row">
            <h2 id="market-board-title">Market scanner</h2>
            <span className="count-chip" aria-live="polite">
              {visible.length}
            </span>
            <LivePriceStatus />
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
              <option value="score">By directional score</option>
              <option value="change1h">By 1h change</option>
              <option value="change24h">By 24h change</option>
            </select>
            <Icon name="chevron" className="select-chevron" />
          </div>
          <button
            ref={favoritesFilter}
            type="button"
            className="secondary-button favorite-button favorites-filter"
            aria-pressed={filters.favorites}
            onClick={() => updateFilters({ ...filters, favorites: !filters.favorites })}
          >
            <Icon name="star" />
            Favorites
          </button>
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
                <th scope="col">Midprice USD</th>
                <th
                  scope="col"
                  title="Derived from the latest USD midprices for the market and Bitcoin"
                >
                  Price in BTC
                </th>
                <th scope="col" title="Close-to-close change from Kraken hourly candles">
                  1h change
                </th>
                <th scope="col" title="Close-to-close change from Kraken hourly candles">
                  24h change
                </th>
                <th scope="col">Signal</th>
                <th
                  scope="col"
                  title="Weighted evidence from −100 to +100. Positive leans bullish and negative leans bearish."
                >
                  Directional score
                </th>
                <th scope="col">Coverage</th>
                <th scope="col">Quote spread</th>
                <th scope="col">Quote time</th>
                <th scope="col">
                  <span className="sr-only">Details</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map(
                ({
                  id,
                  rank,
                  logo,
                  changes,
                  price,
                  priceInBtc,
                  state,
                  reason,
                  points,
                  coverage,
                  spread,
                  quoteAt,
                  stale,
                }) => {
                  const name = coinName(id);
                  return (
                    <tr className="market-row" key={id}>
                      <th scope="row">
                        <div className="market-cell">
                          <FavoriteButton
                            id={id}
                            selected={favorites.has(id)}
                            iconOnly
                            onToggle={() => {
                              if (filters.favorites) favoritesFilter.current?.focus();
                              toggleFavorite(id);
                            }}
                          />
                          <Link
                            href={'/coins/' + encodeURIComponent(id)}
                            className="market-link"
                            aria-label={`View ${id} market details`}
                          >
                            <span className="market-rank">{rank}</span>
                            <CoinMark id={id} logo={logo} />
                            <span className="market-name">
                              <strong>
                                {id}
                                <span> / USD</span>
                              </strong>
                              {name && name !== id && <small>{name}</small>}
                            </span>
                          </Link>
                        </div>
                      </th>
                      <td className="tabular market-price">
                        <FlashPrice value={price} live={frame?.status === 'live'}>
                          {usd(price)}
                        </FlashPrice>
                      </td>
                      <td className="tabular market-btc">
                        <FlashPrice value={priceInBtc} live={frame?.status === 'live'}>
                          {btc(priceInBtc)}
                        </FlashPrice>
                      </td>
                      <td>
                        <PriceChange value={changes?.change1h} asOf={changes?.asOf} />
                      </td>
                      <td>
                        <PriceChange value={changes?.change24h} asOf={changes?.asOf} />
                      </td>
                      <td>
                        <Status state={state} />
                        {reason && <small className="market-signal-reason">{reason}</small>}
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
                            <time
                              dateTime={new Date(quoteAt).toISOString()}
                              title={utc(quoteAt, true)}
                            >
                              {utcClock(quoteAt, true)}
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
      ) : rows.length && filters.favorites && !favoritesReady ? (
        <EmptyState icon="star" title="Loading favorites…" />
      ) : rows.length && filters.favorites && favorites.size === 0 ? (
        <EmptyState icon="star" title="No favorites yet">
          <p>Star a market to see it here.</p>
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              favoritesFilter.current?.focus();
              updateFilters(defaultFilters);
            }}
          >
            Show all markets
          </button>
        </EmptyState>
      ) : rows.length ? (
        <EmptyState icon="search" title="No matching markets">
          <p>Try a different search or reset your filters.</p>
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
