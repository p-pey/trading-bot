# Source design guidelines

Follow the root [AGENTS.md](../../AGENTS.md). Backend rules live in [../../backend/AGENTS.md](../../backend/AGENTS.md).

- `features/<feature>/load.ts` owns server-side page orchestration. Keep feature-specific types, constants, transformations, and future client hooks beside their feature.
- `api/backend.ts` owns HTTP access to the Go service; `api/contracts.ts` describes its versioned envelope; `api/read-model.ts` provides a read-only request-local view. Never expose writes or SQL through this layer.
- Keep pure presentation and scenario functions independent of I/O. Browser quote parsing and freshness logic remain shared because they are used by several screens.
- New client hooks consume the data layer; do not fetch providers or endpoints directly from arbitrary hooks. The existing direct Kraken fallback is an explicit market-stream adapter, not a pattern for ordinary business data.
- Use explicit types and represent missing data faithfully. Do not coerce unavailable evidence into zero or display demo data as live.
- Add backend feature work under the root `backend/` directory, not to the preserved TypeScript comparison implementations in `tests/reference/`.
