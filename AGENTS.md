# Project agent instructions

Follow explicit user instructions and inspect relevant code before changing it. The repository is the source of truth. Read [ARCHITECTURE.md](ARCHITECTURE.md) for the current layout and data flow. These guidelines adapt the owner's ap-shahr-banking design principles to Next.js and Go; do not copy that project's transport or dependency-injection framework.

## Workflow

- Identify the feature and inspect its implementation and shared code. Search for existing components, loaders, hooks, endpoints, constants, types, and utilities before creating another.
- Make the smallest complete change. Preserve unrelated work and public interfaces. Do not reorganize unrelated features.
- Keep feature UI, orchestration, state, constants, types, and utilities with the feature. Put genuinely shared code in shared modules. HTTP endpoint access belongs in `frontend/src/api`.
- Use clear names and explicit types. Avoid unvalidated `any`, unnecessary assertions, speculative abstractions, and comments that repeat code. Explain business constraints and non-obvious workarounds.
- Verify relevant behavior, types, formatting, and tests. Report checks, limitations, and risks. Update architecture and API documentation when contracts or ownership change.
- Never put application code in `.agents`, `.codex`, `.aws`, or `.git`. Never commit credentials, private configuration, databases, binaries, or generated build output.

## Design boundaries

- Keep React components declarative, with explicit props and one component per new file. Move meaningful client orchestration to feature hooks; move server-side orchestration to feature loaders. Presentational components need no hook. Preserve existing shared component exports unless the feature requires changing them.
- Hooks use the established data layer. Server loaders use `frontend/src/api`; components must not open databases or collect provider data. Keep business rules independent of React, HTTP, SQLite, and environment access.
- Go owns ingestion, persistence, scheduled decisions, outcomes, and the quote relay. Next.js owns rendering, UI state, and request-specific RTM scenario analysis. Do not reintroduce a TypeScript worker.
- Apply SOLID through cohesive responsibilities, consumer-owned interfaces, explicit dependencies, substitutable adapters, and composition. Avoid inheritance simulations, generic service/repository frameworks, service locators, and interfaces without a consumer.
- Follow one-way dependencies and existing state management. Add layers only when they solve an actual need.

## Contracts

- The implemented Go read contract is documented in [docs/API.md](docs/API.md). Use typed requests/responses and validate external data at boundaries. Preserve Unix-millisecond timestamps, nullability, cutoff semantics, and schema version compatibility.
- Frontend work can proceed against a clearly identified development fixture when a future endpoint is unavailable. State assumed fields and behavior explicitly. Never present mocks as implemented services or allow automatic fixture fallback in production.
- If a response forces fragile joins, repeated requests, or complicated lookups, identify the missing field and propose a contract change. Keep request-specific presentation transforms in loaders; collection and persistent business operations remain in Go.

## Validation and scope

- Node.js 24.18+ and Go 1.24+ with a C compiler are required. Dependencies are locked in `package-lock.json`, `backend/go.mod`, and `backend/go.sum`.
- Run `npm run typecheck`, `npm test`, `npm run lint`, and `npm run build` for a backend migration. For smaller changes, run the relevant subset.
- Go formatting is `gofmt`; Go static analysis is `go vet`; concurrency verification is `go test -race`. Keep Go tests beside their packages, following Go conventions. Cross-language fixtures and frontend tests belong in `frontend/tests/`.
- Use concise imperative commit subjects. PR descriptions explain changed behavior, purpose, validation, configuration/migration steps, and remaining limitations. Include screenshots for intentional visible UI changes.

## Scoped guidance

- [frontend/app/AGENTS.md](frontend/app/AGENTS.md): routes and React UI.
- [frontend/src/AGENTS.md](frontend/src/AGENTS.md): frontend source and feature ownership.
- [backend/AGENTS.md](backend/AGENTS.md): Go backend design and operations.
- [frontend/tests/AGENTS.md](frontend/tests/AGENTS.md): regression and migration validation.
