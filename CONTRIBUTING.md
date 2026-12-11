# Contributing

Read [AGENTS.md](AGENTS.md) and [ARCHITECTURE.md](ARCHITECTURE.md) before changing a feature. Preserve unrelated work, reuse the feature's existing abstractions, and keep components declarative. Go owns the persistent backend; Next.js owns frontend integration.

Use the commands and toolchain described in [docs/OPERATIONS.md](docs/OPERATIONS.md). Format Go with `gofmt`, run `go vet`, and test with the race detector. Run TypeScript checks and relevant frontend tests. Add regression coverage for failures and preserve cutoff/issuance semantics. Update API documentation for contract changes.

Keep secrets, generated files, and databases out of commits. Use concise imperative commit subjects. PRs describe the problem, resulting behavior, validation, required configuration or migration, and material limitations. Include screenshots for visible interface changes.
