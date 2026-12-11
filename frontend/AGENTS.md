# Frontend agent instructions

Follow the root [AGENTS.md](../AGENTS.md) and [ARCHITECTURE.md](../ARCHITECTURE.md).

This folder is the Next.js application and an npm workspace. Keep feature orchestration in `src/features`, endpoint access in `src/api`, routes in `app`, and reusable presentational UI in `app/ui`. Keep components declarative, use explicit props, and separate meaningful client behavior into hooks. Server components use feature loaders rather than React hooks. Do not introduce a state or query library without a concrete need.

Use the implemented Go contract. Backend unavailability must produce a clear empty/offline state, never a hidden fixture fallback. Go owns collection, storage, scheduled decisions, and outcomes; the frontend retains request-specific RTM scenario analysis and browser quote presentation.

From the repository root run `npm run test:web`, `npm run typecheck`, and `npm run build:web`. Within this folder use `npm test`, `npm run typecheck`, and `npm run build`. `npm run dev` here starts only Next.js; the root command starts both services.

Read [app/AGENTS.md](app/AGENTS.md), [src/AGENTS.md](src/AGENTS.md), and [tests/AGENTS.md](tests/AGENTS.md) for scoped rules. Production code must not import `tests/reference`.
