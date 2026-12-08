# Observatory

A local Next.js and TypeScript dashboard that scans up to 100 liquid USD spot cryptocurrencies for hourly signals. It reads public market data, news and sentiment. No account, trading keys or billing setup are required.

## Run locally

Install Node.js 24.18 or later in the 24.x line. From the repository root run:

```sh
npm ci
npm run build
npm start
```

Open **http://127.0.0.1:3000**. Keep the process running and the computer awake for continuous collection. Ctrl+C stops both processes. For development use `npm run dev`. For a three-coin synthetic demonstration use `npm run demo`. Demo mode uses a separate database and displays a fixture label.

## Read the dashboard

The Markets page ranks eligible Kraken USD assets by rolling 24-hour turnover. Inspect a symbol for component scores, evidence coverage, news links and the hourly closing-price chart. The cutoff is five minutes past each UTC hour. A first installation started after the cutoff waits for the next eligible decision. The overview keeps showing updated quotes during warmup. The signal expires at the following hourly decision time.

The strategy combines trend, spot money flow, perpetual open interest, news events and headline tone. Funding and the Alternative.me index provide context. A score of +55 or −55 triggers a directional call only when the quote, candle and coverage checks pass. Check Feed health if markets stay pending. The Outcomes page compares directional calls against baselines on the same samples once four hours of observed quotes exist. These heuristics have no established predictive accuracy.

## Operate and maintain

The supervisor binds the web interface to loopback. Set PORT or SCANNER_DB in the launching shell to override defaults. Use one worker and a local disk per database. A second worker refuses an active lease. Following a hard kill, allow 30 seconds for the lease to expire. For unattended operation, supervise npm start with your operating system's service manager and a restart delay of at least 30 seconds.

Data defaults to data/live.sqlite. Stop both processes before copying the entire data directory for backup or restore. Quotes and positioning observations are retained for 90 days, candle batches and feed snapshots for seven days, and decision evidence indefinitely. Monitor free disk space. Feed health shows the worker heartbeat, provider errors, and missed hourly scans recorded when the worker resumes decisions. Connectivity and region affect live coverage.

Run `npm test`, `npm run typecheck` and `npm run build` for verification. Read [ARCHITECT.md](ARCHITECT.md) for boundaries and [CONTRIBUTING.md](CONTRIBUTING.md) for change guidelines. The original implementation plan documents scoring assumptions and provider references.

Use `npm run probe` to check the live providers from the deployment machine. The probe prints the eligible asset count, candle availability, derivative coverage and feed status, and exits nonzero if a check fails. The feed URLs and exclusion list are maintained in src/config.ts.
