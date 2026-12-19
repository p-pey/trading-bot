# Observatory

A local Next.js dashboard with a Go backend that scans up to 100 liquid USD spot cryptocurrencies for hourly signals. It reads public market data, news and sentiment. No account, trading keys or billing setup are required.

## Run locally

Install Node.js 24.18 or later in the 24.x line, Go 1.24 or later, and a C compiler for SQLite. From the repository root run:

```sh
npm ci
go -C backend mod download
npm run build
npm start
```

Open **http://127.0.0.1:3000**. Keep the process running and the computer awake for continuous collection. Ctrl+C stops both processes. For development use `npm run dev`; restart it after Go changes. For a three-coin synthetic demonstration use `npm run demo`. Demo mode uses a separate database and displays a fixture label.

## Read the dashboard

The Markets page ranks eligible Kraken USD assets by rolling 24-hour turnover. Inspect a symbol for component scores, evidence coverage, news links and the hourly closing-price chart. The cutoff is five minutes past each UTC hour. A first installation started after the cutoff waits for the next eligible decision. Quotes and closing prices appear as they are collected. A missed scan appears in Feed health, and the next completed scan supplies new scores. The signal expires at the following hourly decision time.

The strategy combines trend, spot money flow, perpetual open interest, news events and headline tone into a directional score from −100 to +100. Positive scores lean bullish and negative scores lean bearish. A score of +55 or −55 triggers a directional call only when the quote, candle and coverage checks pass. Funding and the Alternative.me index provide context. Check Feed health if markets stay pending. The Outcomes page compares directional calls against baselines on the same samples once four hours of observed quotes exist. These heuristics have no established predictive accuracy.

Coin pages show rolling 24-hour, 7-day and 30-day USD highs and lows through the latest closed hourly candle. Coin and RTM pages show an eligible four-hour price forecast. The estimate shifts the signal midprice by the combined technical and headline score, scaled by the median absolute log move of recent four-hour periods. One typical move on either side of the estimate defines the displayed range in log-price space. Forecast accuracy and range coverage have not been backtested. BTC prices on Markets and coin pages divide the coin's USD midpoint by Bitcoin's USD midpoint. The live feed uses the latest fresh observations, and saved prices use quotes from the same poll. Coin pages also show recent matching headlines, project profiles from CoinPaprika or CoinGecko and links to public discussion on Threads and Reddit.

The market table and coin pages receive Kraken spot quote changes over WebSocket. While the local relay starts or is unavailable, the browser connects directly to Kraken for the tracked USD markets. Saved quotes are available if either connection is unavailable. Price changes flash green or red as they arrive. The local read-only endpoint is `ws://127.0.0.1:3001/quotes` by default. Each message contains the frame time, connection status and current bid and ask per symbol.

The market table shows signed 1-hour and 24-hour price changes from closed hourly candles. The BTC rally screen compares markets over 30 days of four-hour intervals. It highlights coins that typically beat BTC during its rallies and have gained against it over the past day and week. The selloff column shows how the same coin performed relative to BTC when Bitcoin fell.

The worker also runs the [BTC expansion strategy](BTC_EXPANSION_STRATEGY.md) on every completed hourly scan. A confirmed expansion signal requires a BTC breakout and coin outperformance that still holds in paired quotes at cutoff. The BTC rally screen shows setups, confirmed signals and the scan’s expiry. The Outcomes page reports four-hour BTC-relative returns by strategy version.

Open **RTM market bases** to align TOTAL, TOTAL2, and TOTAL3 supply or demand zones with a coin’s next base. The page compares all three index charts with the coin on shared dates using percentage returns, shows 1D/1W/1M/3M comparisons, and explains the rule-based evidence. Exact TradingView index exports can replace the CoinBoss proxy using `RTM_INDEX_DIR`. An optional PyTorch TCN can estimate aligned index arrivals and the coin-base touch only after strict chronological, held-out validation; see the [RTM strategy and local training guide](RTM_MARKET_CONFLUENCE_STRATEGY.md). The repository does not include historical CSVs or trained model weights, so no trained probabilities are available until you run the local workflow. For optional natural-language explanations, configure LM Studio on `127.0.0.1`; scenario data is never sent to a hosted model.

## Operate and maintain

The supervisor binds the web interface and quote socket to loopback. Set PORT, QUOTE_PORT, API_PORT or SCANNER_DB in the launching shell to override defaults. QUOTE_PORT defaults to the web port plus one; API_PORT defaults to the web port plus two. Next.js reads the Go API through server-side loaders and never opens SQLite. Use one worker and a local disk per database. A second worker refuses an active lease. Following a hard kill, allow 30 seconds for the lease to expire. For unattended operation, supervise npm start with your operating system's service manager and a restart delay of at least 30 seconds.

Data defaults to data/live.sqlite. Stop both processes before copying the entire data directory for backup or restore. Quotes and positioning observations are retained for 90 days, candle batches and feed snapshots for seven days, and decision evidence indefinitely. Monitor free disk space. Feed health shows the worker heartbeat, provider errors, and missed hourly scans recorded when the worker resumes decisions. Connectivity and region affect live coverage.

Run `npm test`, `npm run typecheck` and `npm run build` for verification. Read [ARCHITECTURE.md](ARCHITECTURE.md) for boundaries and [CONTRIBUTING.md](CONTRIBUTING.md) for change guidelines. The original implementation plan documents scoring assumptions and provider references.

Use `npm run probe` to check the live providers from the deployment machine. The probe prints the eligible asset count, candle availability, derivative coverage and feed status, and exits nonzero if a check fails. The live feed URLs and exclusion list are maintained in `backend/internal/observatory/providers.go`.

## Development layout

`frontend/app/` contains Next.js routes and UI; `frontend/src/features/` contains feature loaders; `frontend/src/api/` contains the Go HTTP client and contract. The Go executable is in `backend/cmd/observatory`, with scanner logic and adapters in `backend/internal/observatory`. Frontend/reference tests are in `frontend/tests/`; Go tests live beside their packages. `frontend/tests/reference/` preserves the old TypeScript backend solely for migration verification and is never launched.

Read [AGENTS.md](AGENTS.md) for design rules, [docs/API.md](docs/API.md) for the read API, and [docs/OPERATIONS.md](docs/OPERATIONS.md) for exact commands, configuration, and migrating an existing database. Next.js retains request-specific RTM scenario analysis; Go owns persistent backend work.
