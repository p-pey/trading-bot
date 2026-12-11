# Go backend guidelines

Follow [../AGENTS.md](../AGENTS.md) and [../ARCHITECTURE.md](../ARCHITECTURE.md).

## Responsibilities and dependency direction

- `cmd/observatory` is the composition entry point. Keep flag handling and process exit there.
- `internal/observatory` is the cohesive scanner feature: pure market rules, application orchestration, provider adapters, persistence, and transport are separated into focused files. Split a package when it gains an independent responsibility or consumer, not merely to introduce a layer.
- Domain/scoring functions accept explicit observations and time; they must not access the database, environment, clock, logger, or network.
- Application services use explicit constructors and consumer-owned interfaces. Inject fixtures and storage through those boundaries. Keep concrete adapter selection in the composition/runtime boundary.
- Prefer composition and small behavioral interfaces. Do not add a DI framework, service locator, interface for every struct, or generic CRUD repository.

## Idiomatic Go and operational correctness

- Use `gofmt`, clear exported names, short package names, and standard-library facilities where appropriate. Return errors, wrap useful context with `%w`, and handle errors at the appropriate boundary. Do not panic for expected failures or silently replace malformed data.
- Pass `context.Context` first to blocking operations. Bound network requests, response sizes, retries, and shutdown. Every goroutine needs a cancellation path and an owner that waits for it.
- Protect shared mutable state; never hold a mutex across external network I/O. Use the race detector. Avoid goroutines that outlive the worker or lease.
- Validate all provider payloads before storage. Dynamic JSON is allowed only at provider/transport boundaries and must be converted to typed domain values. Reject invalid prices, ambiguous identifiers, unsafe profile links, and incomplete candles.
- Preserve the SQLite v1 observation schema, WAL, busy timeout, writer lease, immutable rows, atomic publication, retention, and availability timestamps. The Go worker is the sole writer; HTTP handlers are read-only.
- Decisions must not consume evidence after the cutoff, backfill missed decisions as live signals, or substitute unavailable evidence with fabricated values. Keep issuance and cutoff distinct.
- Bind the API and quote relay to loopback. Keep the relay read-only and validate browser origins. Do not add private exchange/account/execution capabilities.
- Explicit demo mode uses a separate database. Never fall back to fixtures on a live-provider failure.

## Validation

Run `go -C backend test -race ./...`, `go -C backend vet ./...`, and `gofmt -l backend` from the repository root. Add focused regression tests for failure paths, concurrency/lifecycle changes, and financial calculation changes. The golden parity fixtures compare migrated rules with the preserved TypeScript behavior; changes require deliberate review, not blind regeneration. Test HTTP with `httptest` and storage with temporary databases. Never use the user's live database for tests.
