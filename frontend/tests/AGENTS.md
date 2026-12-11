# Test guidelines

- Use deterministic timestamps, local fixtures, temporary databases, and local HTTP/WebSocket servers. Normal test runs must not contact public providers.
- TypeScript tests cover frontend/pure analytics and retained migration reference behavior. Go tests beside the backend package validate the production implementation, persistence, cutoff semantics, provider validation, API contracts, cancellation, and relay rules.
- `reference/` contains the previous TypeScript backend implementations solely for migration comparison. Production code must not import them. Do not develop new backend functionality there.
- `../../backend/testdata/parity.json` is checked-in golden evidence produced by `node frontend/tests/backend/generate-parity.ts`. Regenerate only when intentionally reviewing a cross-language rule change; tests must not regenerate their own expected values.
- A passing reference test alone does not validate Go. Run `npm test` for both suites; use `npm run backend:test` for Go with the race detector.
- Keep useful behavior tests; avoid tests that just repeat implementation details. Report skipped checks and external-provider limitations.
