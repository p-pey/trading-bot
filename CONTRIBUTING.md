# Contributor workflow

Read AGENTS.md, ARCHITECT.md and IMPLEMENTATION_PLAN.md before changing behavior. Treat provider payloads as untrusted observations. Preserve event and availability times, explicit units and immutable asset identifiers.

Keep strategy changes in the domain layer and version their output. Put provider-specific field names in adapters. Register concrete dependencies in the worker composition root. Extend small ports when a caller needs new behavior. Keep the web process read-only.

Run npm test, npm run typecheck and npm run build before submitting a change. Exercise the offline demo when touching the worker or dashboard. Include a fixture for provider regressions and report any live checks that the environment prevented.
