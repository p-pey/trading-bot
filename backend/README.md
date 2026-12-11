# Observatory backend

Go service for collection, SQLite storage, hourly decisions, outcomes, and quote streaming. Requires Go 1.24+ and a C compiler for `go-sqlite3`.

From this folder:

```sh
go mod download
go build -o bin/observatory ./cmd/observatory
go test -race ./...
go vet ./...
gofmt -w cmd internal
SCANNER_DB=../data/live.sqlite ./bin/observatory
```

From the repository root, `npm run worker` builds and runs this service; `npm run dev` starts it with Next.js. The root supervisor keeps database paths relative to the repository root. Direct startup resolves relative paths against the current directory, so set `SCANNER_DB` explicitly when starting from this folder.

For an offline demonstration from this folder:

```sh
SCANNER_DEMO=1 SCANNER_DB=../data/demo.sqlite ./bin/observatory
```

The API defaults to `127.0.0.1:3002`; quotes to `127.0.0.1:3001/quotes`. See [../docs/API.md](../docs/API.md), [../docs/OPERATIONS.md](../docs/OPERATIONS.md), and [AGENTS.md](AGENTS.md). This module is independent of Node.js and does not invoke TypeScript.
