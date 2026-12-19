# Observatory architecture

## Runtime ownership

The supervisor starts two processes: a Next.js web application and a compiled Go backend. Next.js serves the existing dashboard. Go owns market ingestion, SQLite writes, scheduling, signal scoring, BTC expansion publication, measured outcomes, and the live quote relay. A page refresh cannot trigger collection.

Default loopback listeners:

| Service | Address | Responsibility |
| --- | --- | --- |
| Next.js | `http://127.0.0.1:3000` | Rendering, frontend state, server loaders |
| Go quote relay | `ws://127.0.0.1:3001/quotes` | Read-only Kraken quote stream |
| Go read API | `http://127.0.0.1:3002` | Health and atomic page snapshots |

Next.js reads Go over HTTP. It never opens SQLite. Server loaders in `frontend/src/features/<feature>/load.ts` prepare display models through `frontend/src/api`; route components render those models. RTM scenario selection, zone detection, and historical scenario replay remain pure, request-specific Next.js calculations, including the existing WebAssembly kernel. Persistent scoring and collection run in Go. The browser's direct Kraken fallback is retained.

The daily coin RTM retest model and the three-index market-confluence model train offline from operator-supplied historical exports. Next.js runs inference only from promoted artifacts (`RTM_RETEST_MODEL` and `RTM_CONFLUENCE_MODEL`) and closed data beyond each artifact’s held-out test period. The RTM comparison chart and request-specific scenario analysis stay in Next.js. Its optional explanation route sends compact evidence only to a loopback LM Studio server; it has no cloud fallback and cannot modify scores or issue trades. The app needs neither PyTorch nor the exported datasets at runtime.

## Repository map

| Path | Ownership |
| --- | --- |
| `frontend/app/` | Next.js routes and shared React UI |
| `frontend/src/features/` | Feature-specific server loaders and future feature orchestration |
| `frontend/src/api/` | Typed Go contract, HTTP client, request-local read model |
| `frontend/src/app-card-environment.ts`, `frontend/src/app-constants.ts` | Frontend environment checks and shared app constants |
| `frontend/src/*.ts` | Shared frontend types, presentation analytics, quote helpers, RTM scenario rules |
| `backend/cmd/observatory/` | Go executable entry point |
| `backend/internal/observatory/domain.go`, `analytics.go` | Deterministic market rules |
| `backend/internal/observatory/scanner.go` | Application operations and cutoff publication |
| `backend/internal/observatory/providers.go`, `historical_prices.go`, `projects.go`, `market_caps.go` | Public provider adapters, Kraken candle validation, paged Coinbase daily history, and market-cap data |
| `backend/internal/observatory/store.go` | SQLite schema, transactions, lease, retention, outcomes |
| `backend/internal/observatory/http.go`, `quotes.go` | Read API and WebSocket transport |
| `backend/internal/observatory/runtime.go` | Configuration, scheduling, process lifecycle |
| `frontend/tests/` | Frontend tests, migration reference code, golden cross-language fixtures |
| `scripts/` | Build and process supervisors |
| `docs/` | API and operational guidance |

Go package-local `_test.go` files follow Go's discovery conventions. The scanner is one cohesive feature package with separate responsibility-focused files. Introduce another internal package when a feature becomes independent; do not create empty architectural layers.

## Dependency and design rules

Keep domain rules independent of infrastructure. Pass observations and timestamps explicitly. The scanner receives a repository and a market adapter through its constructor. The entry point selects the public or explicit fixture adapter. React components receive props; feature loaders own read orchestration. Frontend endpoint access is centralized. No runtime service locator or container is used.

The read API uses a versioned snapshot contract tailored by view. The frontend performs display transformations, while Go computes quote-based outcomes, strategy-version summaries for BTC expansion, and four-hour price estimates within a consistent database snapshot. Price estimates use only the evidence frozen in the current hourly signal. See [docs/API.md](docs/API.md). Additional persisted business calculations should be added to Go, not duplicated in route components.

## Data lifecycle

The existing SQLite v1 schema is retained without conversion. Each observation stores its availability timestamp. Hourly decisions use only observations available at the cutoff, five minutes after the hour. Decisions issued three or more minutes late are recorded as gaps. Signals, expansion results, and run metadata publish atomically. Decision and event history remains immutable; bounded RTM candle snapshots (`rtm-hourly` and `rtm-history`) are atomically replaced because each row already contains its retained price series.

`rtm-hourly` keeps up to 720 closed Kraken candles per tracked coin for the RTM page. `rtm-history` gradually pages up to 12 years of Coinbase daily candles when the provider has an exact matching USD product; its product catalog is cached, pagination is rate-paced, and unsupported products or missing intervals remain explicit. The frontend aggregates daily candles into UTC weekly/monthly/yearly views, distinguishes current partial periods from older partial coverage, counts skipped intervals without filling them, and reports source and freshness. RTM zone detection still uses Kraken daily/weekly series; the extended Coinbase history is for visible multi-timeframe context and shared-date performance comparisons.

Only one worker may hold the database lease. Heartbeats renew every ten seconds; a crashed lease expires after thirty seconds. Shutdown cancels collection and sockets before releasing the lease and closing storage. Quotes and positioning are retained for ninety days; large feed/candle snapshots for seven days; decision evidence is retained indefinitely.

Provider requests have timeouts, response limits, host spacing, and bounded retries. Collector errors appear in Feed health without preventing independent collectors. Keep all account credentials, private exchange endpoints, and order execution outside this public-data application.

## Migration reference

The previous TypeScript worker is no longer launched. Its tested adapters and scanner were moved to `frontend/tests/reference` for regression comparison; they are not production dependencies. Shared TypeScript analytics remain where the frontend uses them. Go parity tests compare scoring, ranges, BTC rallies, and expansion calculations against checked-in TypeScript results. See [docs/OPERATIONS.md](docs/OPERATIONS.md) for deployment and migration.
