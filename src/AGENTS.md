# Scanner development guidelines

Keep the domain layer deterministic. Pass time and observations explicitly. Validate provider values in adapters before persistence. Add source-specific parsing tests when changing an adapter.

Use the Market and Repository ports for application dependencies. Register implementations with TSyringe in the worker entry point after importing reflect-metadata. Keep the database and dependency container out of scoring functions. Only the worker acquires the writer lease.

Retain both cutoff and issuance time. Historical evaluation must use membership and observations available at the cutoff. Where evidence is incomplete, preserve missing values, reasons and expiry.
