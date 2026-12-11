# Development and operation

## Toolchain and commands

Use Node.js 24.18 or later in the 24.x line, Go 1.24 or later, and a C compiler (`gcc`/`clang`) for the pinned SQLite driver. Install dependencies with `npm ci` and `go -C backend mod download`. Commit both dependency lockfiles and `backend/go.sum` when changing dependencies.

From the repository root:

```sh
npm run dev         # compile Go, start Go and Next.js development server
npm run demo        # explicit offline fixtures, data/demo.sqlite
npm run build       # compile backend/bin/observatory and build Next.js
npm start           # run the compiled Go binary and production Next.js
npm run worker      # compile/run Go alone
npm run probe       # explicit public-provider connectivity check
npm test            # TypeScript reference/frontend tests and Go race tests
npm run typecheck
npm run lint        # go vet and TypeScript checks
npm run backend:fmt # gofmt
```

Restart `npm run dev` after editing Go code; Next.js hot reload handles frontend edits. `npm start` requires a previous build and does not compile Go at startup. `GO_BINARY` optionally selects the compiler used by the build scripts. Direct Go commands use `go` on PATH. `npm run build:web` builds only Next.js.

## Configuration

Copy values from `.env.example` into the launching shell or export them through your process manager. The Node supervisor and Go process do not automatically load `.env` files; Next.js's own dotenv behavior is not shared with Go.

`PORT` defaults to 3000. `QUOTE_PORT` defaults to `PORT + 1`; `API_PORT` defaults to `PORT + 2`. Ports must be distinct and valid. `BACKEND_URL` is a server-side Next.js override for an independently managed Go API. `SCANNER_DB` defaults to `data/live.sqlite`. `RTM_INDEX_DIR` optionally points to TOTAL/TOTAL2/TOTAL3 TradingView daily CSVs. `npm run demo` uses `DEMO_DB` or `data/demo.sqlite`; direct Go demo mode is `SCANNER_DEMO=1`. Never share a database between demo and live service instances.

## Existing installations

1. Stop the old TypeScript worker and Next.js supervisor. Do not run both workers against the same database.
2. Back up the entire `data/` directory while stopped, including any SQLite WAL files.
3. Install Go and a C compiler, run `npm ci`, `go -C backend mod download`, then `npm run build`.
4. Start with the same `SCANNER_DB` path. The observation schema remains version 1; no conversion or reset is required.
5. Check `/health`, the market pages, and the Go `/healthz` endpoint. A missed hourly cutoff remains a gap rather than a fabricated signal.

A second worker refuses an active lease. Following a hard kill, wait at least thirty seconds before restart. Supervise `npm start` with the operating system for unattended collection and use a restart delay of at least thirty seconds. Keep the machine awake and monitor disk usage.

Tests use temporary databases and fixtures. Live providers depend on connectivity and region; run `npm run probe` from the deployment machine when needed. Passing offline tests does not establish live provider availability or trading performance.
