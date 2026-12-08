# Signal scanner architecture

## Runtime boundaries

The local supervisor starts a Next.js web process bound to loopback and a long-running TypeScript worker. The worker owns ingestion, scheduling and SQLite writes. Web requests only read committed records. A browser refresh or a second tab cannot trigger market-data collection.

## Dependency direction

Keep signal rules and immutable market types in src/domain.ts. They accept explicit observations and decision times so historical replay uses the same rules as live decisions. Application services depend on a market-data port and a repository port. Feed adapters own HTTP timeouts, rate limits, payload validation and identifier conversion. SQLite owns migrations, indexes and transaction boundaries.

The worker entry point imports reflect-metadata first. A composition root registers ports with TSyringe and resolves the scanner once. Use explicit tokens because TypeScript interfaces disappear at runtime. Inject a fixture adapter for offline demonstrations and integration tests. Keep container lookups out of scoring, storage and React components.

## Data lifecycle

Store availability timestamps with every observation. An hourly decision reads only information available at its cutoff. Publish all rows of a run in one transaction. Keep historical signals immutable. Record component scores, missing inputs, timestamps and matched headlines beside each decision. Show expiry even when the worker is down. Measure outcomes using later observed quotes.

## Operating boundary

Use public HTTPS GET endpoints and local disk. Support a separate demo database. Surface collector failures individually, retry with bounded backoff and continue independent collectors. Keep account credentials, private exchange endpoints and execution paths outside the application.
