# Next.js UI guidelines

Follow [../AGENTS.md](../AGENTS.md).

- Keep route components declarative. Await feature loaders from `src/features`, then render explicit props. Use hooks for meaningful client decisions, event callbacks, and React state; do not add hooks to purely presentational components or server components.
- Use one component per new file and dedicated folders for related components. Reuse existing primitives, formatting, theme, favorites, and live-price abstractions before adding another.
- Keep feature orchestration and domain state with the feature. Only genuinely shared UI belongs in `app/ui`.
- Next.js server code is a frontend integration boundary. It may read the Go API and run request-specific RTM scenario calculations. It must not import SQLite, write observations, schedule collectors, or issue persistent signals.
- Preserve server/client boundaries. Only serializable props cross into client components. The backend URL stays server-side; quote-port configuration is intentionally public for the browser socket.
- Preserve loading, empty, expired, missing-data, and backend-unavailable states. Respect accessibility, existing visual design, and the explicit demo banner.
- Do not introduce React Query, a DI container, or a new state library unless a concrete feature warrants it. This application currently uses server loaders and focused client hooks.
